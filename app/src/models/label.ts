import { Tag } from "./tag";
import type { TagRecord } from "../types";

export const LABEL_SCORE_LEVELS = Object.freeze([
  "Unrelated: this link does not meaningfully concern the tag; assigning it would mislead a reader.",
  "Adjacent: the tag is mentioned or loosely related, but it is not a useful way to find this link.",
  "Useful: the link substantially covers the tag and would help someone filtering by it.",
  "Central: the tag is a primary subject or format of the link.",
]);

const BATCH_SIZE = 20;
const CONCURRENCY = 4;
const DECISIONS_API_PATH = "/api/decisions";

type JsonRecord = Record<string, unknown>;
type ScoreQuestion = { type: "score"; instructions: string; criteria: string[] };
export type DecisionsRequest = {
  state: { link: JsonRecord };
  questions: Record<string, ScoreQuestion>;
};
export type TagScore = {
  key: string;
  label: string;
  score: number;
  confidence: number | null;
  probabilities: Record<"0" | "1" | "2" | "3", number>;
  current: boolean;
};
export type LabelResult = { model: string | null; scale: readonly string[]; tags: TagScore[] };
type Decide = (request: DecisionsRequest) => Promise<unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Accept a complete JSON Link without discarding fields that Jev may use. */
export function parseLinkJson(text: string): JsonRecord {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error("Link must be valid JSON.");
  }
  if (!isRecord(value)) throw new Error("Link must be a JSON object.");
  if (typeof value.url !== "string" || !value.url.trim()) {
    throw new Error("Link requires a non-empty url.");
  }
  if (!(typeof value.name === "string" && value.name.trim()) &&
      !(typeof value.title === "string" && value.title.trim())) {
    throw new Error("Link requires a non-empty name or title.");
  }
  return value;
}

function currentTagKeys(link: JsonRecord): Set<string> {
  const values = Array.isArray(link.keywords)
    ? link.keywords
    : Array.isArray(link.tags) ? link.tags : [];
  return new Set(values.map((value: unknown) => {
    if (typeof value === "string") return Tag.fromLabel(value)?.key;
    if (isRecord(value)) {
      return typeof value.key === "string"
        ? Tag.fromSlug(value.key)?.key
        : Tag.fromLabel(value.label)?.key;
    }
    return undefined;
  }).filter((key): key is string => Boolean(key)));
}

function selectTags(tags: readonly TagRecord[], tagKeys?: readonly string[]): TagRecord[] {
  if (tags.length === 0 || new Set(tags.map(({ key }) => key)).size !== tags.length) {
    throw new Error("Canonical tag catalog is unavailable or invalid.");
  }
  if (tagKeys === undefined) return [...tags];
  if (tagKeys.length === 0) throw new Error("Select at least one tag.");
  const byKey = new Map(tags.map((tag) => [tag.key, tag]));
  const seen = new Set<string>();
  return tagKeys.map((key) => {
    const tag = byKey.get(key);
    if (!tag) throw new Error(`Unknown tag: ${key}`);
    if (seen.has(key)) throw new Error(`Duplicate tag: ${key}`);
    seen.add(key);
    return tag;
  });
}

function makeQuestions(tags: readonly TagRecord[]): DecisionsRequest["questions"] {
  return Object.fromEntries(tags.map(({ label }, index) => [
    `tag_${index}`,
    {
      type: "score" as const,
      instructions: `How strongly does the content of \`link\` warrant assigning the tag "${label}"? ` +
        "Judge the title, description, URL, type, and other content. Existing keywords are context, not proof.",
      criteria: [...LABEL_SCORE_LEVELS],
    },
  ]));
}

function readScore(answer: unknown, tag: TagRecord, current: boolean): TagScore {
  if (!isRecord(answer) || answer.type !== "score" ||
      typeof answer.score !== "number" || !Number.isFinite(answer.score) ||
      answer.score < 0 || answer.score > 3 || !isRecord(answer.probabilities) ||
      !["0", "1", "2", "3"].every((level) => {
        const probability = (answer.probabilities as JsonRecord)[level];
        return typeof probability === "number" && Number.isFinite(probability) &&
          probability >= 0 && probability <= 1;
      }) ||
      (answer.confidence !== undefined &&
        (typeof answer.confidence !== "number" || !Number.isFinite(answer.confidence) ||
          answer.confidence < 0 || answer.confidence > 1))) {
    throw new Error(`Jev returned an invalid score for ${tag.label}.`);
  }
  const probabilities = answer.probabilities as Record<"0" | "1" | "2" | "3", number>;
  return {
    key: tag.key,
    label: tag.label,
    score: answer.score,
    confidence: typeof answer.confidence === "number" ? answer.confidence : null,
    probabilities: {
      "0": probabilities["0"], "1": probabilities["1"],
      "2": probabilities["2"], "3": probabilities["3"],
    },
    current,
  };
}

/** The monolith owns this generic Jev-compatible endpoint and provider key. */
export async function requestDecisions(
  request: DecisionsRequest,
  fetcher: typeof fetch = fetch,
): Promise<unknown> {
  const response = await fetcher(DECISIONS_API_PATH, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error("Decisions returned invalid JSON.");
  }
  if (!response.ok) {
    const message = isRecord(payload) && typeof payload.error === "string"
      ? payload.error : `Decisions request failed (${response.status}).`;
    throw new Error(message);
  }
  return payload;
}

/** Score canonical tags for a Link without changing the Link or its tags. */
export async function scoreLink(
  { link, tags, tagKeys }: { link: JsonRecord; tags: readonly TagRecord[]; tagKeys?: readonly string[] },
  { decide = requestDecisions }: { decide?: Decide } = {},
): Promise<LabelResult> {
  const selected = selectTags(tags, tagKeys);
  const current = currentTagKeys(link);
  const batches: TagRecord[][] = [];
  for (let index = 0; index < selected.length; index += BATCH_SIZE) {
    batches.push(selected.slice(index, index + BATCH_SIZE));
  }

  const results: Array<{ model: string | null; tags: TagScore[] }> = [];
  for (let index = 0; index < batches.length; index += CONCURRENCY) {
    const wave = batches.slice(index, index + CONCURRENCY);
    results.push(...await Promise.all(wave.map(async (batch) => {
      const payload = await decide({ state: { link }, questions: makeQuestions(batch) });
      if (!isRecord(payload) || !isRecord(payload.answers)) {
        throw new Error("Decisions returned no answers.");
      }
      const answerMap = payload.answers;
      return {
        model: typeof payload.model === "string" ? payload.model : null,
        tags: batch.map((tag, tagIndex) =>
          readScore(answerMap[`tag_${tagIndex}`], tag, current.has(tag.key))),
      };
    })));
  }
  return {
    model: results.find(({ model }) => model !== null)?.model ?? null,
    scale: LABEL_SCORE_LEVELS,
    tags: results.flatMap(({ tags: scores }) => scores),
  };
}
