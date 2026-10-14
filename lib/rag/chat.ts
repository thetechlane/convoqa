import "server-only";
import OpenAI from "openai";
import { hashInviteToken } from "@/lib/auth/invite-token";
import { notifyMessageLimit } from "@/lib/billing/limit-notice";
import { getCurrentUser } from "@/lib/auth/session";
import { clientIp } from "@/lib/http/client-ip";
import { decideLeadTrigger, type LeadTrigger } from "@/lib/leads/trigger";
import { embedTexts, logLlmCall } from "@/lib/openai/embeddings";
import { chatConfig, chatCostUsd, ragConfig } from "@/lib/rag/config";
import type { ChatEvent } from "@/lib/rag/events";
import { guardAnswer } from "@/lib/rag/guard";
import { takePlaygroundSlot, takePublicChatSlot } from "@/lib/rag/limits";
import {
  buildChatMessages,
  buildSystemPrompt,
  DEFAULT_FALLBACK,
  type HistoryMessage,
} from "@/lib/rag/prompt";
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
import {
  isSchemaMissing,
  SCHEMA_MISSING_MESSAGE,
} from "@/lib/supabase/errors";
import { createClient } from "@/lib/supabase/server";
import { botIdSchema, chatMessageSchema, conversationIdSchema } from "@/lib/validators/bot";
import { bearerToken, readVisitorToken } from "@/lib/widget/visitor";
import { verifyWidgetToken } from "@/lib/widget/token";
import { getActiveMembership, getMemberships } from "@/lib/workspace/queries";

const PLAY_COLUMNS = "id, workspace_id, status, persona, tone, fallback_message";
const PUBLIC_COLUMNS =
  "id, workspace_id, status, is_demo, persona, tone, fallback_message, lead_capture_enabled, lead_after_messages, lead_intent_keywords";
const MAX_ANSWER = 8000;

type Admin = ReturnType<typeof createAdminClient>;
type ConversationRef = { id: string; leadPrompted: boolean; humanTakeover: boolean };
type LeadPolicy = {
  enabled: boolean;
  afterMessages: number;
  keywords: readonly string[];
} | null;

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status });
}

function publicError(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  if (message.startsWith("Set ")) return message;
  if (message === SCHEMA_MISSING_MESSAGE || message === "Could not load workspaces.") {
    return message;
  }
  if (isSchemaMissing({ message })) return SCHEMA_MISSING_MESSAGE;
  return "The chat could not be completed.";
}

function asJson(value: Citation[]): Json {
  return JSON.parse(JSON.stringify(value)) as Json;
}

function conversationRef(row: {
  id: string;
  lead_prompted: boolean;
  human_takeover?: boolean;
}): ConversationRef {
  return {
    id: row.id,
    leadPrompted: row.lead_prompted,
    humanTakeover: row.human_takeover === true,
  };
}

async function ensurePlayground(
  admin: Admin,
  input: { workspaceId: string; botId: string; userId: string; conversationId: string | null },
): Promise<ConversationRef> {
  if (input.conversationId) {
    const existing = await admin
      .from("conversations")
      .select("id, lead_prompted, human_takeover")
      .eq("id", input.conversationId)
      .eq("bot_id", input.botId)
      .eq("workspace_id", input.workspaceId)
      .eq("channel", "playground")
      .eq("visitor_id", input.userId)
      .eq("status", "open")
      .maybeSingle();
    if (existing.error) throw new Error(existing.error.message);
    if (existing.data) return conversationRef(existing.data);
  }

  const latest = await admin
    .from("conversations")
    .select("id, lead_prompted, human_takeover")
    .eq("bot_id", input.botId)
    .eq("workspace_id", input.workspaceId)
    .eq("channel", "playground")
    .eq("visitor_id", input.userId)
    .eq("status", "open")
    .order("last_message_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (latest.error) throw new Error(latest.error.message);
  if (latest.data) return conversationRef(latest.data);

  const created = await admin
    .from("conversations")
    .insert({
      workspace_id: input.workspaceId,
      bot_id: input.botId,
      channel: "playground",
      visitor_id: input.userId,
      status: "open",
    })
    .select("id, lead_prompted, human_takeover")
    .single();
  if (created.error || !created.data) {
    throw new Error(created.error?.message ?? "The conversation could not be saved.");
  }
  return conversationRef(created.data);
}

async function ensureWeb(
  admin: Admin,
  input: { workspaceId: string; botId: string; visitorHash: string; conversationId: string | null },
): Promise<ConversationRef> {
  if (input.conversationId) {
    const existing = await admin
      .from("conversations")
      .select("id, lead_prompted, human_takeover")
      .eq("id", input.conversationId)
      .eq("bot_id", input.botId)
      .eq("workspace_id", input.workspaceId)
      .eq("channel", "web")
      .eq("visitor_token_hash", input.visitorHash)
      .eq("status", "open")
      .maybeSingle();
    if (existing.error) throw new Error(existing.error.message);
    if (existing.data) return conversationRef(existing.data);
  }

  const latest = await admin
    .from("conversations")
    .select("id, lead_prompted, human_takeover")
    .eq("bot_id", input.botId)
    .eq("workspace_id", input.workspaceId)
    .eq("channel", "web")
    .eq("visitor_token_hash", input.visitorHash)
    .eq("status", "open")
    .order("last_message_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (latest.error) throw new Error(latest.error.message);
  if (latest.data) return conversationRef(latest.data);

  const created = await admin
    .from("conversations")
    .insert({
      workspace_id: input.workspaceId,
      bot_id: input.botId,
      channel: "web",
      visitor_id: null,
      visitor_token_hash: input.visitorHash,
      status: "open",
    })
    .select("id, lead_prompted, human_takeover")
    .single();
  if (created.error || !created.data) {
    throw new Error(created.error?.message ?? "The conversation could not be saved.");
  }
  return conversationRef(created.data);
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

async function bumpConversation(admin: Admin, conversationId: string) {
  const counted = await admin
    .from("messages")
    .select("id", { count: "exact", head: true })
    .eq("conversation_id", conversationId);
  if (counted.error) {
    captureException(new Error(counted.error.message), { action: "conversation-count" });
    return;
  }
  const updated = await admin
    .from("conversations")
    .update({
      message_count: counted.count ?? 0,
      last_message_at: new Date().toISOString(),
    })
    .eq("id", conversationId);
  if (updated.error) {
    captureException(new Error(updated.error.message), { action: "conversation-count" });
  }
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

async function recordUnanswered(
  admin: Admin,
  input: { workspaceId: string; botId: string; conversationId: string; question: string },
) {
  const saved = await admin.from("unanswered_questions").insert({
    workspace_id: input.workspaceId,
    bot_id: input.botId,
    conversation_id: input.conversationId,
    question: input.question.slice(0, 4000),
    status: "open",
  });
  if (saved.error) {
    captureException(new Error(saved.error.message), { action: "unanswered" });
  }
}

async function retrieveMatches(
  admin: Admin,
  input: {
    botId: string;
    workspaceId: string;
    question: string;
    topK: number;
    minSimilarity: number;
  },
) {
  const [vector] = await embedTexts({
    texts: [input.question],
    workspaceId: input.workspaceId,
    botId: input.botId,
  });
  if (!vector) throw new Error("The question embedding had the wrong size.");
  const matched = await admin.rpc("match_chunks", {
    p_bot_id: input.botId,
    p_query: toVectorLiteral(vector),
    p_match_count: input.topK,
    p_min_similarity: input.minSimilarity,
  });
  if (matched.error) throw new Error(matched.error.message);
  const rows: ChunkMatch[] = (matched.data ?? []).map((row) => ({
    id: row.id,
    content: row.content,
    sourceUrl: row.source_url,
    title: row.title,
    similarity: row.similarity,
  }));
  return selectMatches(rows, input.minSimilarity, input.topK);
}

async function modelAllowed(admin: Admin, workspaceId: string) {
  const consumed = await admin.rpc("consume_message", { p_workspace_id: workspaceId });
  if (consumed.error) throw new Error(consumed.error.message);
  return consumed.data?.[0]?.allowed === true;
}

async function streamModel(input: {
  apiKey: string;
  model: string;
  inputPerMillion: number;
  outputPerMillion: number;
  workspaceId: string;
  botId: string;
  messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[];
  send: (event: ChatEvent) => void;
}) {
  const started = Date.now();
  const client = new OpenAI({ apiKey: input.apiKey, timeout: 60_000 });
  let text = "";
  let promptTokens = 0;
  let completionTokens = 0;
  let model = input.model;
  const prices = {
    inputPerMillion: input.inputPerMillion,
    outputPerMillion: input.outputPerMillion,
  };
  try {
    const stream = await client.chat.completions.create({
      model: input.model,
      messages: input.messages,
      temperature: 0.2,
      max_completion_tokens: 700,
      stream: true,
      stream_options: { include_usage: true },
    });
    for await (const part of stream) {
      const delta = part.choices[0]?.delta?.content ?? "";
      if (delta) {
        text += delta;
        input.send({ type: "token", text: delta });
      }
      if (part.model) model = part.model;
      if (part.usage) {
        promptTokens = part.usage.prompt_tokens;
        completionTokens = part.usage.completion_tokens;
      }
    }
    await logLlmCall({
      workspaceId: input.workspaceId,
      botId: input.botId,
      purpose: "chat",
      model,
      promptTokens,
      completionTokens,
      costUsd: chatCostUsd(promptTokens, completionTokens, prices),
      latencyMs: Math.max(0, Date.now() - started),
      status: "ok",
    });
    return { text, promptTokens, completionTokens, model, streamed: text.length > 0 };
  } catch (error) {
    const message = error instanceof Error ? error.message : "The model failed.";
    await logLlmCall({
      workspaceId: input.workspaceId,
      botId: input.botId,
      purpose: "chat",
      model,
      promptTokens,
      completionTokens,
      costUsd: chatCostUsd(promptTokens, completionTokens, prices),
      latencyMs: Math.max(0, Date.now() - started),
      status: "error",
      error: message.slice(0, 500),
    });
    captureException(error, { action: "chat-completion", botId: input.botId });
    return {
      text: "",
      promptTokens,
      completionTokens,
      model,
      streamed: text.length > 0,
      failed: true as const,
    };
  }
}

function publishAnswer(
  send: (event: ChatEvent) => void,
  text: string,
  streamed: boolean,
) {
  if (streamed) send({ type: "replace", text });
  else send({ type: "token", text });
}

function sendDone(
  send: (event: ChatEvent) => void,
  input: {
    policy: LeadPolicy;
    reason: LeadTrigger | null;
    phaseLead: boolean;
    limited: boolean;
    confidence: number;
    citations: Citation[];
  },
) {
  if (!input.policy) {
    send({
      type: "done",
      citations: input.citations,
      lead: input.phaseLead,
      limited: input.limited,
      confidence: input.confidence,
    });
    return;
  }
  send({
    type: "done",
    citations: input.citations,
    lead: input.reason !== null,
    limited: input.limited,
    confidence: input.confidence,
    leadReason: input.reason,
  });
}

async function leadReasonFor(
  admin: Admin,
  input: {
    policy: LeadPolicy;
    conversationId: string;
    leadPrompted: boolean;
    limited: boolean;
    fallback: boolean;
    question: string;
  },
) {
  if (!input.policy) return null;
  const existing = await admin
    .from("leads")
    .select("id")
    .eq("conversation_id", input.conversationId)
    .limit(1)
    .maybeSingle();
  if (existing.error) throw new Error(existing.error.message);
  const counted = await admin
    .from("messages")
    .select("id", { count: "exact", head: true })
    .eq("conversation_id", input.conversationId)
    .eq("role", "user");
  if (counted.error) throw new Error(counted.error.message);
  const reason = decideLeadTrigger({
    leadCaptureEnabled: input.policy.enabled,
    alreadyCaptured: Boolean(existing.data),
    limited: input.limited,
    fallback: input.fallback,
    prompted: input.leadPrompted,
    userMessageCount: counted.count ?? 0,
    leadAfterMessages: input.policy.afterMessages,
    message: input.question,
    keywords: input.policy.keywords,
  });
  if (reason === "after_n") {
    const marked = await admin
      .from("conversations")
      .update({ lead_prompted: true })
      .eq("id", input.conversationId);
    if (marked.error) captureException(new Error(marked.error.message), { action: "lead-prompted" });
  }
  return reason;
}

function sseResponse(stream: ReadableStream) {
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}

function openChatStream(input: {
  admin: Admin;
  workspaceId: string;
  bot: { id: string; persona: string; tone: string; fallback_message: string };
  question: string;
  conversationId: string | null;
  channel: "playground" | "web";
  userId: string | null;
  visitorHash: string | null;
  policy: LeadPolicy;
  chat: ReturnType<typeof chatConfig>;
  rag: ReturnType<typeof ragConfig>;
}) {
  const fallback = input.bot.fallback_message.trim() || DEFAULT_FALLBACK;
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let open = true;
      const send = (event: ChatEvent) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          open = false;
        }
      };
      try {
        const conversation =
          input.channel === "web"
            ? await ensureWeb(input.admin, {
                workspaceId: input.workspaceId,
                botId: input.bot.id,
                visitorHash: input.visitorHash ?? "",
                conversationId: input.conversationId,
              })
            : await ensurePlayground(input.admin, {
                workspaceId: input.workspaceId,
                botId: input.bot.id,
                userId: input.userId ?? "",
                conversationId: input.conversationId,
              });
        send({ type: "meta", conversationId: conversation.id });
        const base = {
          conversationId: conversation.id,
          workspaceId: input.workspaceId,
          botId: input.bot.id,
        };
        let confidence = 0;
        const finish = async (turn: { phaseLead: boolean; limited: boolean; fallback: boolean; citations: Citation[] }) => {
          const reason = await leadReasonFor(input.admin, {
            policy: input.policy,
            conversationId: conversation.id,
            leadPrompted: conversation.leadPrompted,
            limited: turn.limited,
            fallback: turn.fallback,
            question: input.question,
          });
          sendDone(send, {
            policy: input.policy,
            reason,
            phaseLead: turn.phaseLead,
            limited: turn.limited,
            confidence,
            citations: turn.citations,
          });
        };

        if (conversation.humanTakeover) {
          const notice = "A teammate has this chat.";
          await recordMessage(input.admin, { ...base, role: "user", content: input.question });
          await recordMessage(input.admin, { ...base, role: "assistant", content: notice, confidence });
          publishAnswer(send, notice, false);
          await finish({ phaseLead: false, limited: false, fallback: false, citations: [] });
          return;
        }

        const history = await loadHistory(input.admin, conversation.id);
        const selected = await retrieveMatches(input.admin, {
          botId: input.bot.id,
          workspaceId: input.workspaceId,
          question: input.question,
          topK: input.rag.topK,
          minSimilarity: input.rag.minSimilarity,
        });
        confidence = roundSimilarity(selected[0]?.similarity ?? 0);
        await recordMessage(input.admin, { ...base, role: "user", content: input.question });

        if (selected.length === 0) {
          await recordMessage(input.admin, { ...base, role: "assistant", content: fallback, confidence });
          await recordUnanswered(input.admin, { ...base, question: input.question });
          publishAnswer(send, fallback, false);
          await finish({ phaseLead: true, limited: false, fallback: true, citations: [] });
          return;
        }

        // Count the message only when the model will be called. A denial does not increment.
        if (!(await modelAllowed(input.admin, input.workspaceId))) {
          await recordMessage(input.admin, { ...base, role: "assistant", content: fallback, confidence });
          publishAnswer(send, fallback, false);
          await notifyMessageLimit(input.admin, input.workspaceId);
          await finish({ phaseLead: false, limited: true, fallback: true, citations: [] });
          return;
        }

        const result = await streamModel({
          apiKey: input.chat.apiKey,
          model: input.chat.model,
          inputPerMillion: input.chat.inputPerMillion,
          outputPerMillion: input.chat.outputPerMillion,
          workspaceId: input.workspaceId,
          botId: input.bot.id,
          messages: buildChatMessages({
            system: buildSystemPrompt({
              persona: input.bot.persona,
              tone: input.bot.tone,
              chunks: selected.map((match) => ({
                title: match.title ?? "Source",
                url: match.sourceUrl,
                content: match.content,
              })),
            }),
            history,
            question: input.question,
          }),
          send,
        });

        if ("failed" in result) {
          await recordMessage(input.admin, { ...base, role: "assistant", content: fallback, confidence });
          await recordUnanswered(input.admin, { ...base, question: input.question });
          publishAnswer(send, fallback, result.streamed);
          await finish({ phaseLead: true, limited: false, fallback: true, citations: [] });
          return;
        }

        const guarded = guardAnswer(result.text, fallback);
        const finalText = guarded.text.slice(0, MAX_ANSWER);
        const citations = guarded.leaked ? [] : citationsFrom(selected);
        if (guarded.leaked || finalText !== result.text) {
          send({ type: "replace", text: finalText });
        }
        await recordMessage(input.admin, {
          ...base,
          role: "assistant",
          content: finalText,
          citations,
          confidence,
          model: result.model,
          promptTokens: result.promptTokens,
          completionTokens: result.completionTokens,
        });
        if (guarded.leaked) await recordUnanswered(input.admin, { ...base, question: input.question });
        await finish({
          phaseLead: guarded.leaked,
          limited: false,
          fallback: guarded.leaked,
          citations,
        });
      } catch (error) {
        captureException(error, { action: "chat-turn", botId: input.bot.id, channel: input.channel });
        send({ type: "error", message: publicError(error) });
      } finally {
        if (!open) return;
        open = false;
        try {
          controller.close();
        } catch {
          // The client already disconnected.
        }
      }
    },
  });
  return sseResponse(stream);
}

export async function playgroundResponse(request: Request, botId: string) {
  try {
    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      return jsonError("Enter a message.", 400);
    }
    const record =
      payload && typeof payload === "object" ? (payload as { message?: unknown; conversationId?: unknown }) : {};
    const message = chatMessageSchema.safeParse(record.message);
    if (!message.success) {
      return jsonError(message.error.issues[0]?.message ?? "Enter a message.", 400);
    }
    let conversationId: string | null = null;
    if (record.conversationId != null) {
      const parsedId = conversationIdSchema.safeParse(record.conversationId);
      if (!parsedId.success) return jsonError("That conversation was not found.", 400);
      conversationId = parsedId.data;
    }

    const parsedBot = botIdSchema.safeParse(botId);
    if (!parsedBot.success) return jsonError("That bot was not found.", 404);
    const user = await getCurrentUser();
    if (!user) return jsonError("Sign in and try again.", 401);
    const active = await getActiveMembership(await getMemberships());
    if (!active) return jsonError("Create a workspace before testing a bot.", 403);

    const supabase = await createClient();
    const loaded = await supabase
      .from("bots")
      .select(PLAY_COLUMNS)
      .eq("id", parsedBot.data)
      .eq("workspace_id", active.workspaceId)
      .maybeSingle();
    if (loaded.error) {
      captureException(loaded.error, { action: "playground-bot" });
      return jsonError(
        isSchemaMissing(loaded.error) ? SCHEMA_MISSING_MESSAGE : "Could not load workspaces.",
        500,
      );
    }
    const bot = loaded.data;
    if (!bot?.workspace_id) return jsonError("That bot was not found.", 404);
    if (bot.status === "paused") return jsonError("This bot is paused.", 409);

    const chat = chatConfig();
    const rag = ragConfig();
    const admin = createAdminClient();
    if (!(await takePlaygroundSlot(user.id))) {
      return jsonError("Too many messages. Wait a minute and try again.", 429);
    }

    return openChatStream({
      admin,
      workspaceId: bot.workspace_id,
      bot,
      question: message.data,
      conversationId,
      channel: "playground",
      userId: user.id,
      visitorHash: null,
      policy: null,
      chat,
      rag,
    });
  } catch (error) {
    captureException(error, { action: "playground" });
    return jsonError(publicError(error), 500);
  }
}

export async function publicChatResponse(request: Request, botId: string) {
  try {
    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      return jsonError("Enter a message.", 400);
    }
    const record =
      payload && typeof payload === "object" ? (payload as { message?: unknown; conversationId?: unknown }) : {};
    const message = chatMessageSchema.safeParse(record.message);
    if (!message.success) {
      return jsonError(message.error.issues[0]?.message ?? "Enter a message.", 400);
    }
    let conversationId: string | null = null;
    if (record.conversationId != null) {
      const parsedId = conversationIdSchema.safeParse(record.conversationId);
      if (!parsedId.success) return jsonError("That conversation was not found.", 400);
      conversationId = parsedId.data;
    }

    const parsedBot = botIdSchema.safeParse(botId);
    if (!parsedBot.success) return jsonError("That bot was not found.", 404);
    const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!secret) return jsonError("Set SUPABASE_SERVICE_ROLE_KEY.", 500);
    const verified = verifyWidgetToken(bearerToken(request.headers.get("authorization")) ?? "", secret);
    if (!verified || verified.botId !== parsedBot.data) {
      return jsonError("Open the chat from the site widget.", 401);
    }
    const visitor = readVisitorToken(request.headers.get("x-convoqa-visitor"));
    if (!visitor) return jsonError("Open the chat from the site widget.", 400);

    const admin = createAdminClient();
    const loaded = await admin.from("bots").select(PUBLIC_COLUMNS).eq("id", parsedBot.data).maybeSingle();
    if (loaded.error) {
      captureException(loaded.error, { action: "public-bot" });
      return jsonError(
        isSchemaMissing(loaded.error) ? SCHEMA_MISSING_MESSAGE : "The chat could not be completed.",
        500,
      );
    }
    const bot = loaded.data;
    if (!bot?.workspace_id || bot.is_demo) return jsonError("That bot was not found.", 404);
    if (bot.status === "paused") return jsonError("This bot is paused.", 409);

    const chat = chatConfig();
    const rag = ragConfig();
    if (!(await takePublicChatSlot(bot.id, clientIp(request)))) {
      return jsonError("Too many messages. Wait a minute and try again.", 429);
    }

    const after = Number.isFinite(bot.lead_after_messages) ? bot.lead_after_messages : 3;
    return openChatStream({
      admin,
      workspaceId: bot.workspace_id,
      bot,
      question: message.data,
      conversationId,
      channel: "web",
      userId: null,
      visitorHash: hashInviteToken(visitor),
      policy: {
        enabled: bot.lead_capture_enabled,
        afterMessages: Math.min(50, Math.max(1, after)),
        keywords: bot.lead_intent_keywords ?? [],
      },
      chat,
      rag,
    });
  } catch (error) {
    captureException(error, { action: "public-chat" });
    return jsonError(publicError(error), 500);
  }
}
