"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { captureException } from "@/lib/observability/errors";
import { createClient } from "@/lib/supabase/server";
import { botIdSchema, chatMessageSchema } from "@/lib/validators/bot";
import { deliverAgentReply } from "@/lib/whatsapp/reply";
import { requireWorkspace } from "@/lib/workspace/queries";

export type InboxState = { error?: string; message?: string };

async function ownedConversation(botId: string, conversationId: string) {
  const parsedBot = botIdSchema.safeParse(botId);
  const parsedConversation = z.uuid().safeParse(conversationId);
  if (!parsedBot.success || !parsedConversation.success) return null;
  const { user, active } = await requireWorkspace();
  const supabase = await createClient();
  const conversation = await supabase
    .from("conversations")
    .select("id, channel, external_id, human_takeover")
    .eq("id", parsedConversation.data)
    .eq("bot_id", parsedBot.data)
    .eq("workspace_id", active.workspaceId)
    .maybeSingle();
  if (conversation.error || !conversation.data) return null;
  return { user, active, supabase, botId: parsedBot.data, conversation: conversation.data };
}

function visibleError(error: unknown, fallback: string) {
  const message = error instanceof Error ? error.message : "";
  if (
    message.startsWith("Set ") ||
    message.startsWith("WhatsApp ") ||
    message.startsWith("TOKEN_ENCRYPTION_KEY") ||
    message === "WhatsApp is not connected for this bot."
  ) {
    return message;
  }
  captureException(error, { action: "inbox" });
  return fallback;
}

export async function takeOver(_state: InboxState, formData: FormData): Promise<InboxState> {
  const owned = await ownedConversation(String(formData.get("botId") ?? ""), String(formData.get("conversationId") ?? ""));
  if (!owned) return { error: "That conversation is not in this workspace." };
  const saved = await owned.supabase
    .from("conversations")
    .update({ human_takeover: true, taken_over_by: owned.user.id, status: "open" })
    .eq("id", owned.conversation.id);
  if (saved.error) return { error: "The takeover could not be saved." };
  revalidatePath(`/bots/${owned.botId}/inbox`);
  return { message: "You have this chat. The bot will stay quiet until you hand it back." };
}

export async function releaseTakeover(_state: InboxState, formData: FormData): Promise<InboxState> {
  const owned = await ownedConversation(String(formData.get("botId") ?? ""), String(formData.get("conversationId") ?? ""));
  if (!owned) return { error: "That conversation is not in this workspace." };
  const saved = await owned.supabase
    .from("conversations")
    .update({ human_takeover: false, taken_over_by: null })
    .eq("id", owned.conversation.id);
  if (saved.error) return { error: "The bot could not be resumed." };
  revalidatePath(`/bots/${owned.botId}/inbox`);
  return { message: "The bot will answer the next message." };
}

export async function sendAgentReply(_state: InboxState, formData: FormData): Promise<InboxState> {
  const owned = await ownedConversation(String(formData.get("botId") ?? ""), String(formData.get("conversationId") ?? ""));
  if (!owned) return { error: "That conversation is not in this workspace." };
  const message = chatMessageSchema.safeParse(formData.get("message"));
  if (!message.success) return { error: message.error.issues[0]?.message ?? "Enter a message." };

  const claimed = await owned.supabase
    .from("conversations")
    .update({ human_takeover: true, taken_over_by: owned.user.id, status: "open" })
    .eq("id", owned.conversation.id);
  if (claimed.error) return { error: "The reply could not be saved." };

  const inserted = await owned.supabase.from("messages").insert({
    conversation_id: owned.conversation.id,
    workspace_id: owned.active.workspaceId,
    bot_id: owned.botId,
    role: "agent",
    content: message.data,
    citations: [],
  });
  if (inserted.error) return { error: "The reply could not be saved." };

  const counted = await owned.supabase
    .from("messages")
    .select("id", { count: "exact", head: true })
    .eq("conversation_id", owned.conversation.id);
  if (!counted.error) {
    await owned.supabase
      .from("conversations")
      .update({ message_count: counted.count ?? 0, last_message_at: new Date().toISOString() })
      .eq("id", owned.conversation.id);
  }

  if (owned.conversation.channel === "whatsapp") {
    const to = owned.conversation.external_id?.trim() ?? "";
    if (!/^[0-9]{8,15}$/.test(to)) {
      revalidatePath(`/bots/${owned.botId}/inbox`);
      return { error: "The reply was saved, but this chat has no WhatsApp number." };
    }
    try {
      await deliverAgentReply({ botId: owned.botId, to, body: message.data });
    } catch (error) {
      revalidatePath(`/bots/${owned.botId}/inbox`);
      return { error: visibleError(error, "The reply was saved, but WhatsApp did not accept it.") };
    }
  }

  revalidatePath(`/bots/${owned.botId}/inbox`);
  return { message: owned.conversation.channel === "whatsapp" ? "Sent on WhatsApp." : "Reply saved. The visitor sees it in the widget." };
}
