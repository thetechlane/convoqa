import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireBot } from "@/lib/bots/queries";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Analytics" };

async function countBotRows(
  supabase: Awaited<ReturnType<typeof createClient>>,
  table: "conversations" | "messages" | "leads",
  botId: string,
) {
  const result = await supabase.from(table).select("id", { count: "exact", head: true }).eq("bot_id", botId);
  if (result.error) throw new Error("Could not load analytics.");
  return result.count ?? 0;
}

export default async function AnalyticsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { bot } = await requireBot(id);
  const supabase = await createClient();
  const unansweredQuery = await supabase
    .from("unanswered_questions")
    .select("id", { count: "exact", head: true })
    .eq("bot_id", bot.id)
    .eq("status", "open");
  if (unansweredQuery.error) throw new Error("Could not load analytics.");
  const [conversations, messages, leads] = await Promise.all([
    countBotRows(supabase, "conversations", bot.id),
    countBotRows(supabase, "messages", bot.id),
    countBotRows(supabase, "leads", bot.id),
  ]);
  const unanswered = unansweredQuery.count ?? 0;
  const stats = [
    { label: "Conversations", value: conversations },
    { label: "Messages", value: messages },
    { label: "Leads", value: leads },
    { label: "Open unanswered", value: unanswered },
  ];

  return (
    <div className="grid gap-6">
      <div>
        <p className="text-sm text-muted-foreground">
          <Link href={`/bots/${bot.id}`} className="hover:underline">
            {bot.name}
          </Link>
        </p>
        <h1 className="text-2xl font-semibold tracking-tight">Analytics</h1>
        <p className="text-sm text-muted-foreground">Counts for this bot, all time.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {stats.map((stat) => (
          <Card key={stat.label}>
            <CardHeader>
              <CardTitle className="text-base">{stat.label}</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-3xl font-semibold">{stat.value.toLocaleString("en-US")}</p>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
