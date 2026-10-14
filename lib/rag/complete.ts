import "server-only";
import OpenAI from "openai";
import { logLlmCall } from "@/lib/openai/embeddings";
import { chatConfig, chatCostUsd } from "@/lib/rag/config";
import { guardAnswer } from "@/lib/rag/guard";
import { buildChatMessages, buildSystemPrompt, type HistoryMessage, type PromptChunk } from "@/lib/rag/prompt";
import { captureException } from "@/lib/observability/errors";

const MAX_ANSWER = 4000;

export async function completeAnswer(input: {
  workspaceId: string | null;
  botId: string;
  persona: string;
  tone: string;
  fallback: string;
  question: string;
  history: HistoryMessage[];
  chunks: PromptChunk[];
}) {
  const chat = chatConfig();
  const started = Date.now();
  const client = new OpenAI({ apiKey: chat.apiKey, timeout: 60_000 });
  const messages = buildChatMessages({
    system: buildSystemPrompt({
      persona: input.persona,
      tone: input.tone,
      chunks: input.chunks,
    }),
    history: input.history,
    question: input.question,
  });
  try {
    const response = await client.chat.completions.create({
      model: chat.model,
      messages,
      temperature: 0.2,
      max_completion_tokens: 700,
    });
    const text = response.choices[0]?.message?.content ?? "";
    const promptTokens = response.usage?.prompt_tokens ?? 0;
    const completionTokens = response.usage?.completion_tokens ?? 0;
    const model = response.model || chat.model;
    await logLlmCall({
      workspaceId: input.workspaceId,
      botId: input.botId,
      purpose: "chat",
      model,
      promptTokens,
      completionTokens,
      costUsd: chatCostUsd(promptTokens, completionTokens, chat),
      latencyMs: Math.max(0, Date.now() - started),
      status: "ok",
    });
    const guarded = guardAnswer(text, input.fallback);
    return {
      text: guarded.text.slice(0, MAX_ANSWER),
      leaked: guarded.leaked,
      failed: false,
      model,
      promptTokens,
      completionTokens,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "The model failed.";
    await logLlmCall({
      workspaceId: input.workspaceId,
      botId: input.botId,
      purpose: "chat",
      model: chat.model,
      promptTokens: 0,
      completionTokens: 0,
      costUsd: 0,
      latencyMs: Math.max(0, Date.now() - started),
      status: "error",
      error: message.slice(0, 500),
    });
    captureException(error, { action: "channel-completion", botId: input.botId });
    return {
      text: input.fallback,
      leaked: true,
      failed: true,
      model: chat.model,
      promptTokens: 0,
      completionTokens: 0,
    };
  }
}
