import { describe, expect, it } from "vitest";
import { decode, encode } from "gpt-tokenizer/encoding/cl100k_base";
import { chunkText, trainingText } from "@/lib/crawl/chunk";
import { CHUNK_OVERLAP, CHUNK_TOKENS } from "@/lib/crawl/constants";

describe("chunkText", () => {
  it("returns no chunks for blank text", () => {
    expect(chunkText("")).toEqual([]);
    expect(chunkText("   \n\t  ")).toEqual([]);
  });

  it("keeps a short passage in one chunk", () => {
    const chunks = chunkText("Shipping takes three business days.");
    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.content).toBe("Shipping takes three business days.");
    expect(chunks[0]?.tokenCount).toBeGreaterThan(0);
    expect(chunks[0]?.tokenCount).toBeLessThanOrEqual(CHUNK_TOKENS);
  });

  it("splits long text into 800-token windows with 100 tokens of overlap", () => {
    const text = Array.from({ length: 3000 }, () => "alpha").join(" ");
    const chunks = chunkText(text);
    expect(chunks.length).toBeGreaterThan(1);

    for (const chunk of chunks) {
      expect(encode(chunk.content).length).toBeLessThanOrEqual(CHUNK_TOKENS);
      expect(chunk.tokenCount).toBe(encode(chunk.content).length);
    }

    const first = encode(chunks[0]?.content ?? "");
    const second = encode(chunks[1]?.content ?? "");
    expect(first.slice(-CHUNK_OVERLAP)).toEqual(second.slice(0, CHUNK_OVERLAP));
    expect(decode(second.slice(0, CHUNK_OVERLAP)).length).toBeGreaterThan(0);
  });

  it("rejects an overlap that is not smaller than the chunk", () => {
    expect(() => chunkText("hello world", 4, 4)).toThrow(/overlap/i);
  });
});

describe("trainingText", () => {
  it("prefixes a manual answer with its question", () => {
    expect(trainingText("qa", "Where are you?", "Austin.")).toBe(
      "Question: Where are you?\nAustin.",
    );
    expect(trainingText("url", "Home", "Welcome.")).toBe("Welcome.");
  });
});
