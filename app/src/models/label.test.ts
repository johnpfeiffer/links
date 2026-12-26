import { describe, expect, it, vi } from "vitest";
import { parseLinkJson, requestDecisions, scoreLink } from "./label";
import type { TagRecord } from "../types";

const tags: TagRecord[] = [
  { key: "ai", label: "AI" },
  { key: "podcast", label: "Podcast" },
  { key: "leadership", label: "Leadership" },
];
const link = {
  name: "AI leadership interview",
  url: "https://example.com/interview",
  description: "How a team adopted AI",
  keywords: ["AI", "Podcast"],
  datePublished: "2026-09-20",
};

function answers(questions: Record<string, unknown>) {
  return Object.fromEntries(Object.keys(questions).map((id) => [id, {
    type: "score",
    score: 2.5,
    confidence: 0.8,
    probabilities: { "0": 0, "1": 0.1, "2": 0.3, "3": 0.6 },
    legend: { "0": "Unrelated", "1": "Adjacent", "2": "Useful", "3": "Central" },
  }]));
}

describe("Labeller model", () => {
  it("scores canonical tags using the full JSON Link and current keywords", async () => {
    const decide = vi.fn(async ({ questions }) => ({
      model: "typesafe/jev-1.13",
      answers: answers(questions),
    }));
    const result = await scoreLink({ link, tags, tagKeys: ["ai", "leadership"] }, { decide });

    expect(decide).toHaveBeenCalledOnce();
    const request = decide.mock.calls[0]?.[0];
    expect(request?.state.link).toEqual(link);
    expect(Object.values(request?.questions ?? {}).map((question) => question.type))
      .toEqual(["score", "score"]);
    expect(result.tags.map(({ key, current, score }) => [key, current, score]))
      .toEqual([["ai", true, 2.5], ["leadership", false, 2.5]]);
  });

  it("uses the generic Decisions endpoint with no label-specific API", async () => {
    const fetcher = vi.fn(async () => Response.json({ model: "jev", answers: {} }));
    const request = { state: { link }, questions: { ai: { type: "score", instructions: "AI", criteria: ["No", "Yes"] } } };
    await expect(requestDecisions(request, fetcher)).resolves.toEqual({ model: "jev", answers: {} });
    expect(fetcher).toHaveBeenCalledWith("/api/decisions", expect.objectContaining({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
    }));
  });

  it("batches a full tag catalog while preserving score order", async () => {
    const catalog = Array.from({ length: 43 }, (_, index) => ({
      key: `tag-${index}`, label: `Tag ${index}`,
    }));
    const batchSizes: number[] = [];
    const result = await scoreLink({ link, tags: catalog }, {
      decide: async ({ questions }) => {
        batchSizes.push(Object.keys(questions).length);
        return { answers: answers(questions) };
      },
    });
    expect(batchSizes).toEqual([20, 20, 3]);
    expect(result.tags).toHaveLength(43);
    expect(result.tags[42]?.key).toBe("tag-42");
  });

  it("rejects invalid JSON, unknown tag slugs, and malformed scores", async () => {
    expect(() => parseLinkJson("not JSON")).toThrow(/valid JSON/);
    expect(() => parseLinkJson("[]")).toThrow(/JSON object/);
    expect(() => parseLinkJson('{"name":"Missing URL"}')).toThrow(/url/);
    const decide = vi.fn(async () => ({ answers: {} }));
    await expect(scoreLink({ link, tags, tagKeys: ["unknown"] }, { decide })).rejects.toThrow(/unknown tag/i);
    await expect(scoreLink({ link, tags, tagKeys: ["ai"] }, { decide })).rejects.toThrow(/invalid score/);
  });
});
