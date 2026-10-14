"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { PLANS, isPlanId } from "@/lib/billing/plans";
import { encryptSecret } from "@/lib/crypto/secret";
import { captureException } from "@/lib/observability/errors";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSchemaMissing, SCHEMA_MISSING_MESSAGE } from "@/lib/supabase/errors";
import { createClient } from "@/lib/supabase/server";
import { botIdSchema } from "@/lib/validators/bot";
import { requireWorkspace } from "@/lib/workspace/queries";

export type WhatsappState = { error?: string; message?: string };

const connectSchema = z.object({
  phoneNumberId: z.string().trim().regex(/^\d{5,32}$/, "Enter the phone number id from Meta."),
  wabaId: z.string().trim().regex(/^\d{5,32}$/, "Enter the WhatsApp business account id."),
  displayPhone: z.string().trim().min(3, "Enter the display phone.").max(40, "Use at most 40 characters."),
  accessToken: z.string().trim().min(20, "Paste the access token.").max(4096, "That token is too long."),
});

async function ownedBot(botId: string) {
  const parsed = botIdSchema.safeParse(botId);
  if (!parsed.success) return null;
  const { active } = await requireWorkspace();
  const supabase = await createClient();
  const bot = await supabase
    .from("bots")
    .select("id")
    .eq("id", parsed.data)
    .eq("workspace_id", active.workspaceId)
    .maybeSingle();
  if (bot.error || !bot.data) return null;
  const plan = isPlanId(active.workspace.plan) ? active.workspace.plan : "free";
  return { active, botId: bot.data.id, plan };
}

export async function connectWhatsapp(_state: WhatsappState, formData: FormData): Promise<WhatsappState> {
  const owned = await ownedBot(String(formData.get("botId") ?? ""));
  if (!owned) return { error: "That bot is not in this workspace." };
  if (!PLANS[owned.plan].whatsapp) return { error: "WhatsApp starts on Pro." };
  const parsed = connectSchema.safeParse({
    phoneNumberId: formData.get("phoneNumberId"),
    wabaId: formData.get("wabaId"),
    displayPhone: formData.get("displayPhone"),
    accessToken: formData.get("accessToken"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the WhatsApp fields." };

  try {
    const admin = createAdminClient();
    const taken = await admin
      .from("whatsapp_connections")
      .select("bot_id")
      .eq("phone_number_id", parsed.data.phoneNumberId)
      .neq("bot_id", owned.botId)
      .limit(1);
    if (taken.error) {
      if (isSchemaMissing(taken.error)) return { error: SCHEMA_MISSING_MESSAGE };
      throw new Error(taken.error.message);
    }
    if ((taken.data ?? []).length > 0) {
      return { error: "That phone number id is already connected to another bot." };
    }

    const secret = encryptSecret(parsed.data.accessToken);
    const existing = await admin
      .from("whatsapp_connections")
      .select("id")
      .eq("bot_id", owned.botId)
      .maybeSingle();
    if (existing.error) throw new Error(existing.error.message);
    const fields = {
      phone_number_id: parsed.data.phoneNumberId,
      waba_id: parsed.data.wabaId,
      display_phone: parsed.data.displayPhone,
      access_token_ciphertext: secret.ciphertext,
      access_token_iv: secret.iv,
      status: "connected" as const,
    };
    const saved = existing.data
      ? await admin.from("whatsapp_connections").update(fields).eq("id", existing.data.id)
      : await admin.from("whatsapp_connections").insert({
          ...fields,
          workspace_id: owned.active.workspaceId,
          bot_id: owned.botId,
        });
    if (saved.error) throw new Error(saved.error.message);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.startsWith("Set ") || message.startsWith("TOKEN_ENCRYPTION_KEY")) return { error: message };
    captureException(error, { action: "whatsapp-connect" });
    return { error: "WhatsApp could not be connected." };
  }

  revalidatePath(`/bots/${owned.botId}/whatsapp`);
  return { message: "WhatsApp is connected. The token is stored encrypted." };
}

export async function disconnectWhatsapp(_state: WhatsappState, formData: FormData): Promise<WhatsappState> {
  const owned = await ownedBot(String(formData.get("botId") ?? ""));
  if (!owned) return { error: "That bot is not in this workspace." };
  try {
    const admin = createAdminClient();
    const removed = await admin.from("whatsapp_connections").delete().eq("bot_id", owned.botId);
    if (removed.error) throw new Error(removed.error.message);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.startsWith("Set ")) return { error: message };
    captureException(error, { action: "whatsapp-disconnect" });
    return { error: "WhatsApp could not be disconnected." };
  }
  revalidatePath(`/bots/${owned.botId}/whatsapp`);
  return { message: "WhatsApp was disconnected. The token was removed." };
}
