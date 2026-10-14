import "server-only";
import { hashInviteToken } from "@/lib/auth/invite-token";
import { notifyMessageLimit } from "@/lib/billing/limit-notice";
import { isPlanId, PLANS } from "@/lib/billing/plans";
import { decryptSecret } from "@/lib/crypto/secret";
import { embedTexts } from "@/lib/openai/embeddings";
import { completeAnswer } from "@/lib/rag/complete";
import { ragConfig } from "@/lib/rag/config";
import { DEFAULT_FALLBACK, type HistoryMessage } from "@/lib/rag/prompt";
import {
  citationsFrom,
  roundSimilarity,
  selectMatches,
  toVectorLiteral,
  type ChunkMatch,
  type Citation,
} from "@/lib/rag/retrieve";
import { captureException } from "@/lib/observability/errors";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Json } from "@/lib/supabase/database.types";
import { sendWhatsappText } from "@/lib/whatsapp/cloud";
import type { InboundWhatsapp } from "@/lib/whatsapp/payload";

type Admin = ReturnType<typeof createAdminClient>;

const TAKEOVER_NOTICE = "A teammate has this chat.";
const PAUSED_NOTICE = "This assistant is paused.";
const PLAN_NOTICE = "WhatsApp replies are on the Pro plan.";

function asJson(value: Citation[]): Json {
  return JSON.parse(JSON.stringify(value)) as Json;
}

async function bumpConversation(admin: Admin, conversationId: string) {
  const counted = await admin
    .from("messages")
    .select("id", { count: "exact", head: true })
    .eq("conversation_id", conversationId);
  if (counted.error) throw new Error(counted.error.message);
  const updated = await admin
    .from("conversations")
    .update({
      message_count: counted.count ?? 0,
      last_message_at: new Date().toISOString(),
    })
    .eq("id", conversationId);
  if (updated.error) throw new Error(updated.error.message);
}

async function recordMessage(
  admin: Admin,
  input: {
    conversationId: string;
    workspaceId: string;
    botId: string;
    role: "user" | "assistant";
    content: string;
    citations?: Citation[];
    confidence?: number | null;
    model?: string | null;
    promptTokens?: number | null;
    completionTokens?: number | null;
  },
) {
  const inserted = await admin.from("messages").insert({
    conversation_id: input.conversationId,
    workspace_id: input.workspaceId,
    bot_id: input.botId,
    role: input.role,
    content: input.content,
    citations: asJson(input.citations ?? []),
    confidence: input.confidence ?? null,
    model: input.model ?? null,
    prompt_tokens: input.promptTokens ?? null,
    completion_tokens: input.completionTokens ?? null,
  });
  if (inserted.error) throw new Error(inserted.error.message);
  await bumpConversation(admin, input.conversationId);
}

type Replay = { kind: "fresh" } | { kind: "continue" } | { kind: "resend"; text: string };

/** A Meta retry should send the answer again instead of starting a second turn. */
async function replayRecent(admin: Admin, conversationId: string, text: string): Promise<Replay> {
  const since = new Date(Date.now() - 5 * 60_000).toISOString();
  const recent = await admin
    .from("messages")
    .select("role, content")
    .eq("conversation_id", conversationId)
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(6);
  if (recent.error) throw new Error(recent.error.message);
  const rows = recent.data ?? [];
  const userIndex = rows.findIndex((row) => row.role === "user" && row.content === text);
  if (userIndex === -1) return { kind: "fresh" };
  const newer = rows.slice(0, userIndex).find((row) => row.role === "assistant");
  if (newer) return { kind: "resend", text: newer.content };
  return { kind: "continue" };
}

async function loadHistory(admin: Admin, conversationId: string) {
  const prior = await admin
    .from("messages")
    .select("role, content")
    .eq("conversation_id", conversationId)
    .in("role", ["user", "assistant"])
    .order("created_at", { ascending: false })
    .limit(10);
  if (prior.error) throw new Error(prior.error.message);
  return (prior.data ?? []).reverse().flatMap((message): HistoryMessage[] => {
    if (message.role !== "user" && message.role !== "assistant") return [];
    return [{ role: message.role, content: message.content }];
  });
}

async function ensureConversation(
  admin: Admin,
  input: { workspaceId: string; botId: string; phone: string },
) {
  const hash = hashInviteToken(input.phone);
  const existing = await admin
    .from("conversations")
    .select("id, human_takeover")
    .eq("bot_id", input.botId)
    .eq("workspace_id", input.workspaceId)
    .eq("channel", "whatsapp")
    .eq("external_id", input.phone)
    .eq("status", "open")
    .order("last_message_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existing.error) throw new Error(existing.error.message);
  if (existing.data) return existing.data;

  const created = await admin
    .from("conversations")
    .insert({
      workspace_id: input.workspaceId,
      bot_id: input.botId,
      channel: "whatsapp",
      visitor_token_hash: hash,
      external_id: input.phone,
      status: "open",
    })
    .select("id, human_takeover")
    .single();
  if (created.error || !created.data) {
    throw new Error(created.error?.message ?? "The conversation could not be saved.");
  }
  return created.data;
}

async function deliver(input: {
  phoneNumberId: string;
  ciphertext: string;
  iv: string;
  to: string;
  body: string;
}) {
  const accessToken = decryptSecret(input.ciphertext, input.iv);
  await sendWhatsappText({
    phoneNumberId: input.phoneNumberId,
    accessToken,
    to: input.to,
    body: input.body,
  });
}

async function saveLimitLead(
  admin: Admin,
  input: { workspaceId: string; botId: string; conversationId: string; phone: string },
) {
  const existing = await admin
    .from("leads")
    .select("id")
    .eq("conversation_id", input.conversationId)
    .limit(1)
    .maybeSingle();
  if (existing.error) throw new Error(existing.error.message);
  if (existing.data) return;
  const saved = await admin.from("leads").insert({
    workspace_id: input.workspaceId,
    bot_id: input.botId,
    conversation_id: input.conversationId,
    channel: "whatsapp",
    phone: input.phone,
    trigger: "limit",
  });
  if (saved.error) captureException(new Error(saved.error.message), { action: "whatsapp-limit-lead" });
}

/** Answers one inbound text. Throws when the reply could not be stored or sent. */
export async function answerWhatsappMessage(message: InboundWhatsapp) {
  const admin = createAdminClient();
  const connections = await admin
    .from("whatsapp_connections")
    .select("workspace_id, bot_id, phone_number_id, access_token_ciphertext, access_token_iv, status")
    .eq("phone_number_id", message.phoneNumberId)
    .eq("status", "connected")
    .limit(1);
  if (connections.error) throw new Error(connections.error.message);
  const connection = connections.data?.[0];
  if (!connection) return;

  const bot = await admin
    .from("bots")
    .select("id, workspace_id, status, is_demo, persona, tone, fallback_message")
    .eq("id", connection.bot_id)
    .maybeSingle();
  if (bot.error) throw new Error(bot.error.message);
  if (!bot.data?.workspace_id || bot.data.is_demo) return;

  const workspace = await admin.from("workspaces").select("plan").eq("id", bot.data.workspace_id).maybeSingle();
  if (workspace.error) throw new Error(workspace.error.message);
  const planId = workspace.data && isPlanId(workspace.data.plan) ? workspace.data.plan : "free";
  const fallback = bot.data.fallback_message.trim() || DEFAULT_FALLBACK;
  const conversation = await ensureConversation(admin, {
    workspaceId: bot.data.workspace_id,
    botId: bot.data.id,
    phone: message.from,
  });
  const replay = await replayRecent(admin, conversation.id, message.text);
  const base = {
    conversationId: conversation.id,
    workspaceId: bot.data.workspace_id,
    botId: bot.data.id,
  };
  const send = (body: string) =>
    deliver({
      phoneNumberId: connection.phone_number_id,
      ciphertext: connection.access_token_ciphertext,
      iv: connection.access_token_iv,
      to: message.from,
      body,
    });

  if (replay.kind === "resend") {
    await send(replay.text);
    return;
  }
  if (replay.kind === "fresh") {
    await recordMessage(admin, { ...base, role: "user", content: message.text });
  }

  if (!PLANS[planId].whatsapp) {
    await recordMessage(admin, { ...base, role: "assistant", content: PLAN_NOTICE });
    await send(PLAN_NOTICE);
    return;
  }
  if (bot.data.status === "paused") {
    await recordMessage(admin, { ...base, role: "assistant", content: PAUSED_NOTICE });
    await send(PAUSED_NOTICE);
    return;
  }
  if (conversation.human_takeover) {
    await recordMessage(admin, { ...base, role: "assistant", content: TAKEOVER_NOTICE });
    await send(TAKEOVER_NOTICE);
    return;
  }

  const rag = ragConfig();
  const [vector] = await embedTexts({
    texts: [message.text],
    workspaceId: bot.data.workspace_id,
    botId: bot.data.id,
  });
  if (!vector) throw new Error("The question embedding had the wrong size.");
  const matched = await admin.rpc("match_chunks", {
    p_bot_id: bot.data.id,
    p_query: toVectorLiteral(vector),
    p_match_count: rag.topK,
    p_min_similarity: rag.minSimilarity,
  });
  if (matched.error) throw new Error(matched.error.message);
  const rows: ChunkMatch[] = (matched.data ?? []).map((row) => ({
    id: row.id,
    content: row.content,
    sourceUrl: row.source_url,
    title: row.title,
    similarity: row.similarity,
  }));
  const selected = selectMatches(rows, rag.minSimilarity, rag.topK);
  const confidence = roundSimilarity(selected[0]?.similarity ?? 0);

  if (selected.length === 0) {
    await recordMessage(admin, { ...base, role: "assistant", content: fallback, confidence });
    const unanswered = await admin.from("unanswered_questions").insert({
      workspace_id: bot.data.workspace_id,
      bot_id: bot.data.id,
      conversation_id: conversation.id,
      question: message.text.slice(0, 4000),
      status: "open",
    });
    if (unanswered.error) captureException(new Error(unanswered.error.message), { action: "whatsapp-unanswered" });
    await send(fallback);
    return;
  }

  const consumed = await admin.rpc("consume_message", { p_workspace_id: bot.data.workspace_id });
  if (consumed.error) throw new Error(consumed.error.message);
  if (consumed.data?.[0]?.allowed !== true) {
    await recordMessage(admin, { ...base, role: "assistant", content: fallback, confidence });
    await saveLimitLead(admin, { ...base, phone: message.from });
    await notifyMessageLimit(admin, bot.data.workspace_id);
    await send(fallback);
    return;
  }

  const history = await loadHistory(admin, conversation.id);
  const prior = history.slice(0, -1);
  const result = await completeAnswer({
    workspaceId: bot.data.workspace_id,
    botId: bot.data.id,
    persona: bot.data.persona,
    tone: bot.data.tone,
    fallback,
    question: message.text,
    history: prior,
    chunks: selected.map((match) => ({
      title: match.title ?? "Source",
      url: match.sourceUrl,
      content: match.content,
    })),
  });
  const citations = result.leaked ? [] : citationsFrom(selected);
  await recordMessage(admin, {
    ...base,
    role: "assistant",
    content: result.text,
    citations,
    confidence,
    model: result.model,
    promptTokens: result.promptTokens,
    completionTokens: result.completionTokens,
  });
  if (result.leaked) {
    const unanswered = await admin.from("unanswered_questions").insert({
      workspace_id: bot.data.workspace_id,
      bot_id: bot.data.id,
      conversation_id: conversation.id,
      question: message.text.slice(0, 4000),
      status: "open",
    });
    if (unanswered.error) captureException(new Error(unanswered.error.message), { action: "whatsapp-unanswered" });
  }
  await send(result.text);
}
