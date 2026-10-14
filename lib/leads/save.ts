import "server-only";
import { hashInviteToken } from "@/lib/auth/invite-token";
import {
  DEFAULT_LEAD_FIELDS,
  parseLeadSubmission,
  readLeadFields,
} from "@/lib/leads/fields";
import { notifyLead } from "@/lib/leads/notify";
import { acceptLeadTrigger, isLeadTrigger } from "@/lib/leads/trigger";
import { workspaceAtMessageCap } from "@/lib/leads/usage";
import { DEFAULT_FALLBACK } from "@/lib/rag/prompt";
import { captureException } from "@/lib/observability/errors";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Json } from "@/lib/supabase/database.types";
import { isSchemaMissing, SCHEMA_MISSING_MESSAGE } from "@/lib/supabase/errors";

const BOT_COLUMNS =
  "id, workspace_id, name, status, is_demo, fallback_message, lead_capture_enabled, lead_after_messages, lead_intent_keywords, lead_fields, lead_webhook_url";

export type LeadSaveResult = { ok: true } | { ok: false; status: number; error: string };

function asJson(value: Record<string, string>): Json {
  return JSON.parse(JSON.stringify(value)) as Json;
}

export async function savePublicLead(input: {
  botId: string;
  conversationId: string;
  visitorToken: string;
  trigger: string;
  values: unknown;
}): Promise<LeadSaveResult> {
  const admin = createAdminClient();
  const loaded = await admin.from("bots").select(BOT_COLUMNS).eq("id", input.botId).maybeSingle();
  if (loaded.error) {
    captureException(loaded.error, { action: "lead-bot" });
    return {
      ok: false,
      status: 500,
      error: isSchemaMissing(loaded.error) ? SCHEMA_MISSING_MESSAGE : "The lead could not be saved.",
    };
  }
  const bot = loaded.data;
  if (!bot?.workspace_id || bot.is_demo) return { ok: false, status: 404, error: "That bot was not found." };
  if (bot.status === "paused") return { ok: false, status: 409, error: "This bot is paused." };

  const conversation = await admin
    .from("conversations")
    .select("id")
    .eq("id", input.conversationId)
    .eq("bot_id", bot.id)
    .eq("workspace_id", bot.workspace_id)
    .eq("channel", "web")
    .eq("visitor_token_hash", hashInviteToken(input.visitorToken))
    .maybeSingle();
  if (conversation.error) throw new Error(conversation.error.message);
  if (!conversation.data) return { ok: false, status: 404, error: "That conversation was not found." };

  const existing = await admin
    .from("leads")
    .select("id")
    .eq("conversation_id", conversation.data.id)
    .limit(1)
    .maybeSingle();
  if (existing.error) throw new Error(existing.error.message);
  if (existing.data) return { ok: false, status: 409, error: "You already sent your details." };

  const counted = await admin
    .from("messages")
    .select("id", { count: "exact", head: true })
    .eq("conversation_id", conversation.data.id)
    .eq("role", "user");
  if (counted.error) throw new Error(counted.error.message);
  const latestUser = await admin
    .from("messages")
    .select("content")
    .eq("conversation_id", conversation.data.id)
    .eq("role", "user")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (latestUser.error) throw new Error(latestUser.error.message);
  const latestAssistant = await admin
    .from("messages")
    .select("content")
    .eq("conversation_id", conversation.data.id)
    .eq("role", "assistant")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (latestAssistant.error) throw new Error(latestAssistant.error.message);

  const atCap = await workspaceAtMessageCap(admin, bot.workspace_id);
  const accepted = acceptLeadTrigger({
    claimed: input.trigger,
    leadCaptureEnabled: bot.lead_capture_enabled,
    atCap,
    userMessageCount: counted.count ?? 0,
    leadAfterMessages: bot.lead_after_messages,
    latestUser: latestUser.data?.content ?? "",
    latestAssistant: latestAssistant.data?.content ?? "",
    fallback: bot.fallback_message.trim() || DEFAULT_FALLBACK,
    keywords: bot.lead_intent_keywords ?? [],
  });
  if (accepted !== true) return { ok: false, status: 400, error: accepted.error };
  if (!isLeadTrigger(input.trigger)) return { ok: false, status: 400, error: "That contact form is not available." };

  const fields = input.trigger === "limit" ? DEFAULT_LEAD_FIELDS : readLeadFields(bot.lead_fields);
  const parsed = parseLeadSubmission(fields, input.values);
  if ("error" in parsed) return { ok: false, status: 400, error: parsed.error };

  const inserted = await admin
    .from("leads")
    .insert({
      workspace_id: bot.workspace_id,
      bot_id: bot.id,
      conversation_id: conversation.data.id,
      channel: "web",
      name: parsed.name,
      email: parsed.email,
      phone: parsed.phone,
      custom_fields: asJson(parsed.custom),
      trigger: input.trigger,
    })
    .select("created_at")
    .single();
  if (inserted.error || !inserted.data) {
    captureException(inserted.error ?? new Error("lead insert failed"), { action: "lead-insert" });
    return {
      ok: false,
      status: 500,
      error: inserted.error && isSchemaMissing(inserted.error) ? SCHEMA_MISSING_MESSAGE : "The lead could not be saved.",
    };
  }

  await notifyLead({
    workspaceId: bot.workspace_id,
    botId: bot.id,
    botName: bot.name,
    webhookUrl: bot.lead_webhook_url,
    lead: {
      conversationId: conversation.data.id,
      trigger: input.trigger,
      name: parsed.name,
      email: parsed.email,
      phone: parsed.phone,
      custom: parsed.custom,
      createdAt: inserted.data.created_at,
    },
  });
  return { ok: true };
}
