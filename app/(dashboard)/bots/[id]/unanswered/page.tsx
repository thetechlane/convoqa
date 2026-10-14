import Link from "next/link";
import { UnansweredList } from "@/components/dashboard/unanswered-list";
import { requireBot } from "@/lib/bots/queries";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Unanswered" };

export default async function UnansweredPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { bot } = await requireBot(id);
  const supabase = await createClient();
  const listed = await supabase
    .from("unanswered_questions")
    .select("id, question, created_at")
    .eq("bot_id", bot.id)
    .eq("status", "open")
    .order("created_at", { ascending: false })
    .limit(100);
  if (listed.error) throw new Error("Could not load unanswered questions.");

  return (
    <div className="grid gap-6">
      <div>
        <p className="text-sm text-muted-foreground">
          <Link href={`/bots/${bot.id}`} className="hover:underline">
            {bot.name}
          </Link>
        </p>
        <h1 className="text-2xl font-semibold tracking-tight">Unanswered</h1>
        <p className="text-sm text-muted-foreground">
          Questions the bot could not answer from its sources. Add an answer to train it, or dismiss the question.
        </p>
      </div>
      <UnansweredList botId={bot.id} questions={listed.data ?? []} />
    </div>
  );
}
