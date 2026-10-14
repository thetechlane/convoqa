import "server-only";
import OpenAI from "openai";
import { createAdminClient } from "@/lib/supabase/admin";
import { captureException } from "@/lib/observability/errors";

const EMBEDDING_DIMENSIONS = 1536;
const BATCH_SIZE = 64;

export function embedConfig() {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("Set OPENAI_API_KEY.");
  const model = process.env.OPENAI_EMBED_MODEL || "text-embedding-3-small";
  const pricePerMillion = Number(process.env.EMBED_COST_PER_MILLION || "0.02");
  if (!Number.isFinite(pricePerMillion) || pricePerMillion < 0) {
    throw new Error("EMBED_COST_PER_MILLION must be a non-negative number.");
  }
  return { apiKey, model, pricePerMillion };
}

export async function logLlmCall(input: {
  workspaceId: string | null;
  botId: string;
  purpose: "embed" | "chat";
  model: string;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  latencyMs: number;
  status: "ok" | "error";
  error?: string;
}) {
  try {
    const admin = createAdminClient();
    const { error } = await admin.from("llm_calls").insert({
      workspace_id: input.workspaceId,
      bot_id: input.botId,
      purpose: input.purpose,
      model: input.model,
      prompt_tokens: input.promptTokens,
      completion_tokens: input.completionTokens,
      cost_usd: input.costUsd,
      latency_ms: input.latencyMs,
      status: input.status,
      error: input.error ?? null,
    });
    if (error) throw new Error(error.message);
  } catch (error) {
    captureException(error, { action: "log-llm", purpose: input.purpose });
  }
}

/** Embed a batch and write one llm_calls row per request, including failures. */
export async function embedTexts(input: {
  texts: string[];
  workspaceId: string;
  botId: string;
}) {
  if (input.texts.length === 0) return [];
  if (input.texts.some((text) => text.trim().length === 0)) {
    throw new Error("Cannot embed empty text.");
  }

  const { apiKey, model, pricePerMillion } = embedConfig();
  const client = new OpenAI({ apiKey });
  const vectors: number[][] = [];

  for (let index = 0; index < input.texts.length; index += BATCH_SIZE) {
    const batch = input.texts.slice(index, index + BATCH_SIZE);
    const started = Date.now();
    try {
      const response = await client.embeddings.create({
        model,
        input: batch,
        dimensions: EMBEDDING_DIMENSIONS,
      });
      const ordered = [...response.data].sort((left, right) => left.index - right.index);
      if (
        ordered.length !== batch.length ||
        ordered.some((item) => item.embedding.length !== EMBEDDING_DIMENSIONS)
      ) {
        throw new Error("The embedding response did not match the input.");
      }
      const promptTokens = response.usage.prompt_tokens;
      await logLlmCall({
        workspaceId: input.workspaceId,
        botId: input.botId,
        purpose: "embed",
        model: response.model || model,
        promptTokens,
        completionTokens: 0,
        costUsd: (promptTokens / 1_000_000) * pricePerMillion,
        latencyMs: Date.now() - started,
        status: "ok",
      });
      vectors.push(...ordered.map((item) => item.embedding));
    } catch (error) {
      const message = error instanceof Error ? error.message : "Embedding failed.";
      await logLlmCall({
        workspaceId: input.workspaceId,
        botId: input.botId,
        purpose: "embed",
        model,
        promptTokens: 0,
        completionTokens: 0,
        costUsd: 0,
        latencyMs: Date.now() - started,
        status: "error",
        error: message.slice(0, 500),
      });
      throw error;
    }
  }

  return vectors;
}
