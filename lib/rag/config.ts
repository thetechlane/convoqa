export function readRagConfig(source: { topK: string; minSimilarity: string }) {
  const topK = Number(source.topK);
  const minSimilarity = Number(source.minSimilarity);
  if (!Number.isInteger(topK) || topK < 1 || topK > 20) {
    throw new Error("RAG_TOP_K must be an integer from 1 to 20.");
  }
  if (!Number.isFinite(minSimilarity) || minSimilarity < 0 || minSimilarity > 1) {
    throw new Error("RAG_MIN_SIMILARITY must be a number from 0 to 1.");
  }
  return { topK, minSimilarity };
}

export function ragConfig() {
  return readRagConfig({
    topK: process.env.RAG_TOP_K || "5",
    minSimilarity: process.env.RAG_MIN_SIMILARITY || "0.45",
  });
}

export function readChatPrice(source: { input: string; output: string }) {
  const inputPerMillion = Number(source.input);
  const outputPerMillion = Number(source.output);
  if (!Number.isFinite(inputPerMillion) || inputPerMillion < 0) {
    throw new Error("CHAT_INPUT_COST_PER_MILLION must be a non-negative number.");
  }
  if (!Number.isFinite(outputPerMillion) || outputPerMillion < 0) {
    throw new Error("CHAT_OUTPUT_COST_PER_MILLION must be a non-negative number.");
  }
  return { inputPerMillion, outputPerMillion };
}

export function chatConfig() {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("Set OPENAI_API_KEY.");
  const model = process.env.OPENAI_CHAT_MODEL || "gpt-4o-mini";
  return {
    apiKey,
    model,
    ...readChatPrice({
      input: process.env.CHAT_INPUT_COST_PER_MILLION || "0.15",
      output: process.env.CHAT_OUTPUT_COST_PER_MILLION || "0.60",
    }),
  };
}

export function chatCostUsd(
  promptTokens: number,
  completionTokens: number,
  prices: { inputPerMillion: number; outputPerMillion: number },
) {
  const prompt = Number.isFinite(promptTokens) ? Math.max(0, promptTokens) : 0;
  const completion = Number.isFinite(completionTokens) ? Math.max(0, completionTokens) : 0;
  const cost =
    (prompt / 1_000_000) * prices.inputPerMillion +
    (completion / 1_000_000) * prices.outputPerMillion;
  return Number(cost.toFixed(6));
}
