import { decode, encode } from "gpt-tokenizer/encoding/cl100k_base";
import { CHUNK_OVERLAP, CHUNK_TOKENS } from "@/lib/crawl/constants";

export type TextChunk = {
  content: string;
  tokenCount: number;
};

/**
 * Split training text into about 800 tokens with 100 tokens of overlap.
 * The encoding is cl100k, matching text-embedding-3-small.
 */
export function chunkText(
  text: string,
  size = CHUNK_TOKENS,
  overlap = CHUNK_OVERLAP,
): TextChunk[] {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return [];
  if (!Number.isInteger(size) || !Number.isInteger(overlap) || size < 1) {
    throw new Error("Invalid chunk size.");
  }
  if (overlap < 0 || overlap >= size) {
    throw new Error("Chunk overlap must be smaller than the chunk size.");
  }

  const tokens = encode(normalized);
  const chunks: TextChunk[] = [];
  let start = 0;

  while (start < tokens.length) {
    const end = Math.min(start + size, tokens.length);
    const content = decode(tokens.slice(start, end));
    if (content.trim()) {
      const encoded = encode(content);
      chunks.push({ content, tokenCount: encoded.length });
    }
    if (end >= tokens.length) break;
    const next = end - overlap;
    if (next <= start) break;
    start = next;
  }

  return chunks;
}

/** Question text is part of a Q&A embedding so the question itself can be retrieved. */
export function trainingText(kind: string, title: string, body: string) {
  if (kind === "qa") return `Question: ${title}\n${body}`;
  return body;
}
