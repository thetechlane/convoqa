import "server-only";
import { cache } from "react";
import { notFound } from "next/navigation";
import { botIdSchema } from "@/lib/validators/bot";
import { createClient } from "@/lib/supabase/server";
import {
  isSchemaMissing,
  SCHEMA_MISSING_MESSAGE,
} from "@/lib/supabase/errors";
import { captureException } from "@/lib/observability/errors";
import { parseCitations, type StoredMessage } from "@/lib/rag/retrieve";
import { requireWorkspace } from "@/lib/workspace/queries";

const BOT_LIST_COLUMNS = "id, name, website_url, status, created_at, updated_at";
const BOT_COLUMNS =
  "id, name, website_url, status, persona, tone, welcome_message, fallback_message, suggested_questions, primary_color, position, avatar_url, launcher_text, show_branding, allowed_domains, lead_capture_enabled, lead_after_messages, lead_intent_keywords, lead_fields, lead_webhook_url, created_at, updated_at";
const SOURCE_COLUMNS =
  "id, kind, url, title, status, error, last_synced_at, created_at";

export async function listBots() {
  const { active } = await requireWorkspace();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("bots")
    .select(BOT_LIST_COLUMNS)
    .eq("workspace_id", active.workspaceId)
    .order("created_at", { ascending: false });

  if (error) {
    captureException(error, { action: "list-bots" });
    throw new Error(
      isSchemaMissing(error) ? SCHEMA_MISSING_MESSAGE : "Could not load workspaces.",
    );
  }

  return { active, bots: data ?? [] };
}

export const requireBot = cache(async function requireBot(botId: string) {
  const parsed = botIdSchema.safeParse(botId);
  if (!parsed.success) notFound();
  const { user, active } = await requireWorkspace();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("bots")
    .select(BOT_COLUMNS)
    .eq("id", parsed.data)
    .eq("workspace_id", active.workspaceId)
    .maybeSingle();

  if (error) {
    captureException(error, { action: "load-bot" });
    throw new Error(
      isSchemaMissing(error) ? SCHEMA_MISSING_MESSAGE : "Could not load workspaces.",
    );
  }
  if (!data) notFound();

  const sources = await supabase
    .from("sources")
    .select(SOURCE_COLUMNS)
    .eq("bot_id", data.id)
    .order("created_at", { ascending: true });
  if (sources.error) {
    captureException(sources.error, { action: "list-sources" });
    throw new Error(
      isSchemaMissing(sources.error)
        ? SCHEMA_MISSING_MESSAGE
        : "Could not load workspaces.",
    );
  }

  return { user, active, bot: data, sources: sources.data ?? [] };
});

export async function loadPlaygroundThread(botId: string, userId: string) {
  const supabase = await createClient();
  const conversation = await supabase
    .from("conversations")
    .select("id")
    .eq("bot_id", botId)
    .eq("channel", "playground")
    .eq("visitor_id", userId)
    .eq("status", "open")
    .order("last_message_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (conversation.error) {
    captureException(conversation.error, { action: "load-playground" });
    throw new Error(
      isSchemaMissing(conversation.error)
        ? SCHEMA_MISSING_MESSAGE
        : "Could not load workspaces.",
    );
  }
  if (!conversation.data) {
    return { conversationId: null as string | null, messages: [] as StoredMessage[] };
  }

  const messages = await supabase
    .from("messages")
    .select("id, role, content, citations")
    .eq("conversation_id", conversation.data.id)
    .order("created_at", { ascending: false })
    .limit(100);
  if (messages.error) {
    captureException(messages.error, { action: "load-playground-messages" });
    throw new Error(
      isSchemaMissing(messages.error)
        ? SCHEMA_MISSING_MESSAGE
        : "Could not load workspaces.",
    );
  }

  const thread = (messages.data ?? []).slice().reverse().flatMap((message) => {
    if (message.role !== "user" && message.role !== "assistant") return [];
    return [
      {
        id: message.id,
        role: message.role,
        content: message.content,
        citations: parseCitations(message.citations),
      },
    ];
  });

  return { conversationId: conversation.data.id, messages: thread };
}
