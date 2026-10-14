import "server-only";
import { sendEmail } from "@/lib/email/send";
import { captureException } from "@/lib/observability/errors";
import { createAdminClient } from "@/lib/supabase/admin";
import { readWebhookUrl } from "@/lib/widget/appearance";
import type { LeadTrigger } from "@/lib/leads/trigger";

/**
 * Tells active owners about a lead. Limit-mode leads are saved without this
 * email. The once-a-month cap email belongs to billing. Failures stay here.
 */
export async function notifyLead(input: {
  workspaceId: string;
  botId: string;
  botName: string;
  webhookUrl: string | null;
  lead: {
    conversationId: string | null;
    trigger: LeadTrigger | "manual";
    name: string | null;
    email: string | null;
    phone: string | null;
    custom: Record<string, string>;
    createdAt: string;
  };
}) {
  if (input.lead.trigger === "limit") return;
  try {
    const admin = createAdminClient();
    const owners = await admin
      .from("workspace_members")
      .select("email")
      .eq("workspace_id", input.workspaceId)
      .eq("role", "owner")
      .eq("status", "active");
    if (owners.error) throw new Error(owners.error.message);

    const lines = [
      `A visitor shared contact details for ${input.botName}.`,
      "",
      `Trigger: ${input.lead.trigger}`,
      `Name: ${input.lead.name ?? ""}`,
      `Email: ${input.lead.email ?? ""}`,
      `Phone: ${input.lead.phone ?? ""}`,
      ...Object.entries(input.lead.custom).map(([key, value]) => `${key}: ${value}`),
    ];
    const text = lines.join("\n").slice(0, 4000);
    for (const owner of owners.data ?? []) {
      if (!owner.email) continue;
      try {
        await sendEmail({
          to: owner.email,
          subject: `New lead for ${input.botName}`.slice(0, 140),
          text,
        });
      } catch (error) {
        captureException(error, { action: "lead-email", botId: input.botId });
      }
    }

    const webhook = input.webhookUrl ? readWebhookUrl(input.webhookUrl) : null;
    if (!webhook) return;
    const response = await fetch(webhook, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(5_000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        event: "lead.created",
        botId: input.botId,
        conversationId: input.lead.conversationId,
        trigger: input.lead.trigger,
        name: input.lead.name,
        email: input.lead.email,
        phone: input.lead.phone,
        customFields: input.lead.custom,
        createdAt: input.lead.createdAt,
      }),
    });
    if (response.status >= 300) {
      captureException(new Error(`Lead webhook returned ${response.status}`), {
        action: "lead-webhook",
        botId: input.botId,
      });
    }
  } catch (error) {
    captureException(error, { action: "lead-notify", botId: input.botId });
  }
}
