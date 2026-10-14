import Link from "next/link";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { PLANS } from "@/lib/billing/plans";
import { requireBot } from "@/lib/bots/queries";
import { captureException } from "@/lib/observability/errors";
import { createClient } from "@/lib/supabase/server";
import { isSchemaMissing, SCHEMA_MISSING_MESSAGE } from "@/lib/supabase/errors";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { bot } = await requireBot(id);
  return { title: `Leads · ${bot.name}` };
}

export default async function LeadsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { active, bot } = await requireBot(id);
  const plan = PLANS[active.workspace.plan];
  const supabase = await createClient();
  const leads = await supabase
    .from("leads")
    .select("id, created_at, trigger, channel, name, email, phone")
    .eq("bot_id", bot.id)
    .order("created_at", { ascending: false })
    .limit(100);
  if (leads.error) {
    captureException(leads.error, { action: "list-leads" });
    throw new Error(isSchemaMissing(leads.error) ? SCHEMA_MISSING_MESSAGE : "Could not load workspaces.");
  }
  const rows = leads.data ?? [];

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm text-muted-foreground">
            <Link href={`/bots/${bot.id}`} className="hover:underline">
              {bot.name}
            </Link>
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">Leads</h1>
          <p className="text-sm text-muted-foreground">Newest 100 leads for this bot.</p>
        </div>
        {plan.leads ? (
          <Button asChild variant="outline">
            <a href={`/api/bots/${bot.id}/leads/export`}>Download CSV</a>
          </Button>
        ) : null}
      </div>
      {plan.leads ? null : (
        <Alert>
          <AlertDescription>
            CSV export starts on Starter. The list still shows leads, including ones saved when the message cap is reached.
          </AlertDescription>
        </Alert>
      )}
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No leads yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full min-w-[40rem] text-left text-sm">
            <thead className="border-b text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">When</th>
                <th className="px-3 py-2 font-medium">Name</th>
                <th className="px-3 py-2 font-medium">Email</th>
                <th className="px-3 py-2 font-medium">Phone</th>
                <th className="px-3 py-2 font-medium">Trigger</th>
                <th className="px-3 py-2 font-medium">Channel</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((lead) => (
                <tr key={lead.id} className="border-b last:border-0">
                  <td className="px-3 py-2 whitespace-nowrap">{new Date(lead.created_at).toLocaleString()}</td>
                  <td className="px-3 py-2">{lead.name || "—"}</td>
                  <td className="px-3 py-2">{lead.email || "—"}</td>
                  <td className="px-3 py-2">{lead.phone || "—"}</td>
                  <td className="px-3 py-2">{lead.trigger}</td>
                  <td className="px-3 py-2">{lead.channel}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
