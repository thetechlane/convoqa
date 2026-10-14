import Link from "next/link";
import { WhatsappForm } from "@/components/dashboard/whatsapp-form";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { isPlanId, PLANS } from "@/lib/billing/plans";
import { requireBot } from "@/lib/bots/queries";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "WhatsApp" };

export default async function WhatsappPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { active, bot } = await requireBot(id);
  const plan = PLANS[isPlanId(active.workspace.plan) ? active.workspace.plan : "free"];
  const supabase = await createClient();
  const connection = await supabase
    .from("whatsapp_connections")
    .select("phone_number_id, waba_id, display_phone, status")
    .eq("bot_id", bot.id)
    .maybeSingle();
  if (connection.error) throw new Error("Could not load the WhatsApp connection.");
  const row = connection.data;

  return (
    <div className="grid gap-6">
      <div>
        <p className="text-sm text-muted-foreground">
          <Link href={`/bots/${bot.id}`} className="hover:underline">
            {bot.name}
          </Link>
        </p>
        <h1 className="text-2xl font-semibold tracking-tight">WhatsApp</h1>
        <p className="text-sm text-muted-foreground">
          Connect a Meta Cloud API number. Inbound texts use the same answers as the site widget.
        </p>
      </div>
      {!plan.whatsapp ? (
        <Alert>
          <AlertDescription>WhatsApp starts on Pro. You can review this page, and an owner can change the plan.</AlertDescription>
        </Alert>
      ) : null}
      {row ? (
        <p className="text-sm text-muted-foreground">
          {row.display_phone} · number id {row.phone_number_id} · status {row.status}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">No number is connected.</p>
      )}
      <WhatsappForm botId={bot.id} connected={Boolean(row)} allowed={plan.whatsapp} />
      <p className="text-sm text-muted-foreground">
        Point the Meta webhook at /api/webhooks/whatsapp. Use the verify token and app secret from the environment.
      </p>
    </div>
  );
}
