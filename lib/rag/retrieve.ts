export const EMBEDDING_DIMENSIONS = 1536;

export type Citation = {
  title: string;
  url: string | null;
};

export type StoredMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations: Citation[];
};

export type ChunkMatch = {
  id: string;
  content: string;
  sourceUrl: string | null;
  title: string | null;
  similarity: number;
};

export function toVectorLiteral(vector: readonly number[]) {
  if (
    vector.length !== EMBEDDING_DIMENSIONS ||
    vector.some((value) => !Number.isFinite(value))
  ) {
    throw new Error("The question embedding had the wrong size.");
  }
  return `[${vector.join(",")}]`;
}

export function selectMatches(
  matches: readonly ChunkMatch[],
  minSimilarity: number,
  topK: number,
) {
  const limit = Math.min(20, Math.max(1, Math.floor(Number.isFinite(topK) ? topK : 1)));
  return matches
    .filter((match) => Number.isFinite(match.similarity) && match.similarity >= minSimilarity)
    .sort(
      (left, right) => right.similarity - left.similarity || left.id.localeCompare(right.id),
    )
    .slice(0, limit);
}

export function citationsFrom(matches: readonly ChunkMatch[]): Citation[] {
  const seen = new Set<string>();
  const citations: Citation[] = [];
  for (const match of matches) {
    const title = match.title?.trim() || "Source";
    const url = match.sourceUrl?.trim() ? match.sourceUrl.trim() : null;
    const key = `${title}\n${url ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    citations.push({ title, url });
  }
  return citations;
}

export function parseCitations(value: unknown): Citation[] {
  if (!Array.isArray(value)) return [];
  const citations: Citation[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const record = item as { title?: unknown; url?: unknown };
    const title = typeof record.title === "string" ? record.title.trim() : "";
    const url = typeof record.url === "string" && record.url.trim() ? record.url.trim() : null;
    if (!title && !url) continue;
    citations.push({ title: title || "Source", url });
  }
  return citations;
}

export function roundSimilarity(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Number(Math.min(1, Math.max(0, value)).toFixed(6));
}
