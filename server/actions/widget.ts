"use server";

import { revalidatePath } from "next/cache";
import { PLANS } from "@/lib/billing/plans";
import { readLeadFieldDraft, type LeadField } from "@/lib/leads/fields";
import { parseKeywords } from "@/lib/leads/trigger";
import { captureException } from "@/lib/observability/errors";
import { createClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/database.types";
import {
  friendlyDatabaseError,
  isGenericDatabaseError,
  isSchemaMissing,
  SCHEMA_MISSING_MESSAGE,
} from "@/lib/supabase/errors";
import { botIdSchema } from "@/lib/validators/bot";
import { parseDomainList } from "@/lib/widget/allowlist";
import { readAvatar, readColor, readLauncher, readPosition, readWebhookUrl } from "@/lib/widget/appearance";
import { requireWorkspace } from "@/lib/workspace/queries";

export type WidgetFormState = {
  error?: string;
  message?: string;
  fieldErrors?: {
    color?: string[];
    launcher?: string[];
    avatar?: string[];
    domains?: string[];
    position?: string[];
    webhook?: string[];
    keywords?: string[];
    fields?: string[];
    leadAfter?: string[];
  };
};

function reportDatabaseError(error: { message: string; code?: string }, action: string) {
  if (isSchemaMissing(error)) return SCHEMA_MISSING_MESSAGE;
  if (isGenericDatabaseError(error)) {
    captureException(new Error(error.message), { action, code: error.code });
  }
  return friendlyDatabaseError(error);
}

async function ownedBot(botId: string) {
  const parsed = botIdSchema.safeParse(botId);
  if (!parsed.success) return null;
  const { active } = await requireWorkspace();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("bots")
    .select("id")
    .eq("id", parsed.data)
    .eq("workspace_id", active.workspaceId)
    .maybeSingle();
  if (error || !data) return null;
  return { active, bot: data, supabase, plan: PLANS[active.workspace.plan] };
}

function asJson(value: LeadField[]): Json {
  return JSON.parse(JSON.stringify(value)) as Json;
}

export async function updateWidget(_state: WidgetFormState, formData: FormData): Promise<WidgetFormState> {
  const owned = await ownedBot(String(formData.get("botId") ?? ""));
  if (!owned) return { error: "That bot is not in this workspace." };

  const colorRaw = String(formData.get("color") ?? "");
  if (!/^#[0-9a-fA-F]{6}$/.test(colorRaw)) {
    return { fieldErrors: { color: ["Use a color like #115e59."] } };
  }
  const positionRaw = String(formData.get("position") ?? "");
  if (positionRaw !== "left" && positionRaw !== "right") {
    return { fieldErrors: { position: ["Choose left or right."] } };
  }
  const launcherRaw = String(formData.get("launcher") ?? "").trim();
  if (!launcherRaw || launcherRaw.length > 24) {
    return { fieldErrors: { launcher: ["Use 1 to 24 characters."] } };
  }
  const avatarRaw = String(formData.get("avatar") ?? "").trim();
  const avatar = avatarRaw ? readAvatar(avatarRaw) : null;
  if (avatarRaw && !avatar) {
    return { fieldErrors: { avatar: ["Use a public https address."] } };
  }
  const domains = parseDomainList(String(formData.get("domains") ?? ""));
  if ("error" in domains) return { fieldErrors: { domains: [domains.error] } };

  const wantedBranding = owned.plan.brandingRequired || formData.get("showBranding") === "on";
  const saved = await owned.supabase
    .from("bots")
    .update({
      primary_color: readColor(colorRaw),
      position: readPosition(positionRaw),
      launcher_text: readLauncher(launcherRaw),
      avatar_url: avatar,
      show_branding: wantedBranding,
      allowed_domains: domains.domains,
    })
    .eq("id", owned.bot.id)
    .select("show_branding, allowed_domains")
    .single();
  if (saved.error || !saved.data) {
    return { error: reportDatabaseError(saved.error ?? { message: "update failed" }, "update-widget") };
  }

  const notes = ["Widget settings saved."];
  if (saved.data.allowed_domains.length === 0) {
    notes.push("Any website can load this bot until you add a domain.");
  }
  if (!wantedBranding && saved.data.show_branding) {
    notes.push("The badge stays on for the Free plan.");
  }
  revalidatePath(`/bots/${owned.bot.id}`);
  revalidatePath(`/bots/${owned.bot.id}/preview`);
  return { message: notes.join(" ") };
}

export async function updateLeadSettings(_state: WidgetFormState, formData: FormData): Promise<WidgetFormState> {
  const owned = await ownedBot(String(formData.get("botId") ?? ""));
  if (!owned) return { error: "That bot is not in this workspace." };

  const after = Number(formData.get("leadAfter"));
  if (!Number.isInteger(after) || after < 1 || after > 50) {
    return { fieldErrors: { leadAfter: ["Choose a number from 1 to 50."] } };
  }
  const keywords = parseKeywords(String(formData.get("keywords") ?? ""));
  if ("error" in keywords) return { fieldErrors: { keywords: [keywords.error] } };

  const rows = [];
  for (let index = 0; index < 8; index += 1) {
    rows.push({
      key: String(formData.get(`fieldKey${index}`) ?? ""),
      label: String(formData.get(`fieldLabel${index}`) ?? ""),
      type: String(formData.get(`fieldType${index}`) ?? "text"),
      required: formData.get(`fieldRequired${index}`) === "on",
    });
  }
  const drafted = readLeadFieldDraft(rows);
  if ("error" in drafted) return { fieldErrors: { fields: [drafted.error] } };

  const webhookRaw = String(formData.get("webhook") ?? "").trim();
  let webhook: string | null = null;
  if (owned.plan.webhooks && webhookRaw) {
    webhook = readWebhookUrl(webhookRaw);
    if (!webhook) return { fieldErrors: { webhook: ["Use a public https address."] } };
  }

  const wantedEnabled = owned.plan.leads && formData.get("leadEnabled") === "on";
  const update: {
    lead_capture_enabled: boolean;
    lead_after_messages: number;
    lead_intent_keywords: string[];
    lead_fields: Json;
    lead_webhook_url?: string | null;
  } = {
    lead_capture_enabled: wantedEnabled,
    lead_after_messages: after,
    lead_intent_keywords: keywords.keywords,
    lead_fields: asJson(drafted.fields),
  };
  if (owned.plan.webhooks) update.lead_webhook_url = webhook;

  const saved = await owned.supabase
    .from("bots")
    .update(update)
    .eq("id", owned.bot.id)
    .select("lead_capture_enabled, lead_webhook_url")
    .single();
  if (saved.error || !saved.data) {
    return { error: reportDatabaseError(saved.error ?? { message: "update failed" }, "update-leads") };
  }

  const notes = ["Lead settings saved."];
  if (formData.get("leadEnabled") === "on" && !saved.data.lead_capture_enabled) {
    notes.push("Lead capture starts on Starter.");
  }
  if (owned.plan.webhooks && webhook && !saved.data.lead_webhook_url) {
    notes.push("The webhook address was not kept.");
  }
  revalidatePath(`/bots/${owned.bot.id}`);
  revalidatePath(`/bots/${owned.bot.id}/leads`);
  return { message: notes.join(" ") };
}
