import Link from "next/link";
import { Playground } from "@/components/dashboard/playground";
import { loadPlaygroundThread, requireBot } from "@/lib/bots/queries";
import { readSuggestedQuestions } from "@/lib/validators/bot";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { bot } = await requireBot(id);
  return { title: `Test ${bot.name}` };
}

export default async function BotChatPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { user, bot, sources } = await requireBot(id);
  const thread = await loadPlaygroundThread(bot.id, user.id);
  const trained = sources.some((source) => source.status === "ready");

  return (
    <div className="grid gap-6">
      <div>
        <p className="text-sm text-muted-foreground">
          <Link href={`/bots/${bot.id}`} className="hover:underline">
            {bot.name}
          </Link>
        </p>
        <h1 className="text-2xl font-semibold tracking-tight">Test chat</h1>
        <p className="text-sm text-muted-foreground">
          Answers use the trained pages for this bot. This tester is only for signed-in members.
        </p>
      </div>
      <Playground
        botId={bot.id}
        welcome={bot.welcome_message}
        suggestions={readSuggestedQuestions(bot.suggested_questions)}
        trained={trained}
        paused={bot.status === "paused"}
        conversationId={thread.conversationId}
        messages={thread.messages}
      />
    </div>
  );
}
