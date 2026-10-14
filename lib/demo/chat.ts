import "server-only";
import { hashInviteToken } from "@/lib/auth/invite-token";
import { completeAnswer } from "@/lib/rag/complete";
import { DEFAULT_FALLBACK, type HistoryMessage } from "@/lib/rag/prompt";
import type { Citation } from "@/lib/rag/retrieve";
import { captureException } from "@/lib/observability/errors";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Json } from "@/lib/supabase/database.types";

type Admin = ReturnType<typeof createAdminClient>;

function asJson(value: Citation[]): Json {
  return JSON.parse(JSON.stringify(value)) as Json;
}

async function bump(admin: Admin, conversationId: string) {
  const counted = await admin
    .from("messages")
    .select("id", { count: "exact", head: true })
    .eq("conversation_id", conversationId);
  if (counted.error) throw new Error(counted.error.message);
  const updated = await admin
    .from("conversations")
    .update({ message_count: counted.count ?? 0, last_message_at: new Date().toISOString() })
    .eq("id", conversationId);
  if (updated.error) throw new Error(updated.error.message);
}

async function record(
  admin: Admin,
  input: {
    conversationId: string;
    botId: string;
    role: "user" | "assistant";
    content: string;
  },
) {
  const inserted = await admin.from("messages").insert({
    conversation_id: input.conversationId,
    workspace_id: null,
    bot_id: input.botId,
    role: input.role,
    content: input.content,
    citations: asJson([]),
  });
  if (inserted.error) throw new Error(inserted.error.message);
  await bump(admin, input.conversationId);
}

export async function answerDemo(input: {
  botId: string;
  visitorToken: string;
  message: string;
  conversationId: string | null;
}) {
  const admin = createAdminClient();
  const now = new Date().toISOString();
  const bot = await admin
    .from("bots")
    .select("id, status, is_demo, demo_expires_at, persona, tone, fallback_message")
    .eq("id", input.botId)
    .maybeSingle();
  if (bot.error) throw new Error(bot.error.message);
  if (!bot.data?.is_demo) return { ok: false as const, status: 404, error: "That demo was not found." };
  if (bot.data.demo_expires_at && bot.data.demo_expires_at <= now) {
    return { ok: false as const, status: 404, error: "That demo has expired." };
  }
  if (bot.data.status === "paused") {
    return { ok: false as const, status: 409, error: "This bot is paused." };
  }

  const visitorHash = hashInviteToken(input.visitorToken);
  let conversationId = input.conversationId;
  if (conversationId) {
    const existing = await admin
      .from("conversations")
      .select("id")
      .eq("id", conversationId)
      .eq("bot_id", bot.data.id)
      .eq("channel", "demo")
      .eq("visitor_token_hash", visitorHash)
      .maybeSingle();
    if (existing.error) throw new Error(existing.error.message);
    if (!existing.data) return { ok: false as const, status: 404, error: "That conversation was not found." };
  } else {
    const created = await admin
      .from("conversations")
      .insert({
        workspace_id: null,
        bot_id: bot.data.id,
        channel: "demo",
        visitor_token_hash: visitorHash,
        status: "open",
      })
      .select("id")
      .single();
    if (created.error || !created.data) {
      throw new Error(created.error?.message ?? "The conversation could not be saved.");
    }
    conversationId = created.data.id;
  }

  const sources = await admin
    .from("sources")
    .select("title, body")
    .eq("bot_id", bot.data.id)
    .eq("status", "ready");
  if (sources.error) throw new Error(sources.error.message);
  const chunks = (sources.data ?? []).flatMap((source) => {
    const body = source.body?.trim();
    if (!body) return [];
    return [{ title: source.title || "Notes", url: null, content: body.slice(0, 12_000) }];
  });

  const fallback = bot.data.fallback_message.trim() || DEFAULT_FALLBACK;
  await record(admin, {
    conversationId,
    botId: bot.data.id,
    role: "user",
    content: input.message,
  });

  if (chunks.length === 0) {
    await record(admin, { conversationId, botId: bot.data.id, role: "assistant", content: fallback });
    return { ok: true as const, conversationId, answer: fallback };
  }

  const prior = await admin
    .from("messages")
    .select("role, content")
    .eq("conversation_id", conversationId)
    .in("role", ["user", "assistant"])
    .order("created_at", { ascending: false })
    .limit(10);
  if (prior.error) throw new Error(prior.error.message);
  const history = (prior.data ?? []).reverse().flatMap((message): HistoryMessage[] => {
    if (message.role !== "user" && message.role !== "assistant") return [];
    return [{ role: message.role, content: message.content }];
  });

  let result;
  try {
    result = await completeAnswer({
      workspaceId: null,
      botId: bot.data.id,
      persona: bot.data.persona,
      tone: bot.data.tone,
      fallback,
      question: input.message,
      history: history.slice(0, -1),
      chunks,
    });
  } catch (error) {
    captureException(error, { action: "demo-chat", botId: bot.data.id });
    result = {
      text: fallback,
      leaked: true,
      failed: true,
      model: null,
      promptTokens: 0,
      completionTokens: 0,
    };
  }

  await record(admin, { conversationId, botId: bot.data.id, role: "assistant", content: result.text });
  return { ok: true as const, conversationId, answer: result.text };
}
