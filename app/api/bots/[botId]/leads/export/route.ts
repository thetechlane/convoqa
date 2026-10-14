import { getCurrentUser } from "@/lib/auth/session";
import { PLANS } from "@/lib/billing/plans";
import { leadExportName, toCsv } from "@/lib/leads/csv";
import { captureException } from "@/lib/observability/errors";
import { createClient } from "@/lib/supabase/server";
import { isSchemaMissing, SCHEMA_MISSING_MESSAGE } from "@/lib/supabase/errors";
import { botIdSchema } from "@/lib/validators/bot";
import { getActiveMembership, getMemberships } from "@/lib/workspace/queries";

function text(status: number, message: string) {
  return new Response(message, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store" },
  });
}

export async function GET(_request: Request, context: { params: Promise<{ botId: string }> }) {
  try {
    const { botId } = await context.params;
    const parsed = botIdSchema.safeParse(botId);
    if (!parsed.success) return text(404, "That bot was not found.");
    const user = await getCurrentUser();
    if (!user) return text(401, "Sign in and try again.");
    const active = await getActiveMembership(await getMemberships());
    if (!active) return text(403, "Create a workspace before exporting leads.");
    if (!PLANS[active.workspace.plan].leads) return text(403, "Lead export starts on Starter.");

    const supabase = await createClient();
    const bot = await supabase
      .from("bots")
      .select("id, name")
      .eq("id", parsed.data)
      .eq("workspace_id", active.workspaceId)
      .maybeSingle();
    if (bot.error) {
      captureException(bot.error, { action: "export-leads-bot" });
      return text(500, isSchemaMissing(bot.error) ? SCHEMA_MISSING_MESSAGE : "Could not load workspaces.");
    }
    if (!bot.data) return text(404, "That bot was not found.");

    const leads = await supabase
      .from("leads")
      .select("created_at, trigger, channel, name, email, phone, custom_fields")
      .eq("bot_id", bot.data.id)
      .order("created_at", { ascending: false })
      .limit(5000);
    if (leads.error) {
      captureException(leads.error, { action: "export-leads" });
      return text(500, isSchemaMissing(leads.error) ? SCHEMA_MISSING_MESSAGE : "Could not load workspaces.");
    }

    const rows = (leads.data ?? []).map((lead) => [
      lead.created_at,
      lead.trigger,
      lead.channel,
      lead.name ?? "",
      lead.email ?? "",
      lead.phone ?? "",
      JSON.stringify(lead.custom_fields ?? {}),
    ]);
    const csv = toCsv(
      ["created_at", "trigger", "channel", "name", "email", "phone", "custom_fields"],
      rows,
    );
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${leadExportName(bot.data.name)}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    captureException(error, { action: "export-leads" });
    const message = error instanceof Error ? error.message : "";
    if (message.startsWith("Set ")) return text(500, message);
    return text(500, "Could not load workspaces.");
  }
}
