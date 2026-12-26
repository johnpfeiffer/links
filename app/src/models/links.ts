
import type { LinkRecord, TagRecord } from "../types";

export type DateSortOrder = "asc" | "desc";

function publishedTimestamp(link: LinkRecord): number | null {
  if (!link.datePublished) return null;
  const timestamp = Date.parse(link.datePublished);
  return Number.isNaN(timestamp) ? null : timestamp;
}

export function sortLinksByDate(
  links: readonly LinkRecord[],
  order: DateSortOrder
): LinkRecord[] {
  return links
    .map((link, index) => ({ link, index, timestamp: publishedTimestamp(link) }))
    .sort((left, right) => {
      if (left.timestamp === null && right.timestamp === null) return left.index - right.index;
      if (left.timestamp === null) return 1;
      if (right.timestamp === null) return -1;
      const difference = left.timestamp - right.timestamp;
      return (order === "asc" ? difference : -difference) || left.index - right.index;
    })
    .map(({ link }) => link);
}

export function filterLinksByTags(
  links: readonly LinkRecord[],
  tags: readonly TagRecord[] | null | undefined
): LinkRecord[] {
  if (!tags || tags.length === 0) return [...links];
  const normalizedTags = tags.map((tag) => tag?.key).filter(Boolean);
  if (normalizedTags.length === 0) return [...links];

  return links.filter((link) => {
    const tagSet = new Set(link.keywords.map((tag) => tag.key));
    return normalizedTags.every((tagKey) => tagSet.has(tagKey));
  });
}

export function collectTags(links: readonly LinkRecord[]): TagRecord[] {
  const tagMap = new Map<string, TagRecord>();
  links.forEach((link) => {
    link.keywords.forEach((tag) => {
      const key = tag?.key;
      if (!key) return;
      if (!tagMap.has(key)) {
        tagMap.set(key, tag);
      }
    });
  });

  return Array.from(tagMap.entries())
    .sort(([, left], [, right]) => left.label.localeCompare(right.label))
    .map(([, value]) => value);
}
