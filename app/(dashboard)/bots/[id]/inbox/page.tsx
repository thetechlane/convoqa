import Link from "next/link";
import { InboxThread } from "@/components/dashboard/inbox-thread";
import { requireBot } from "@/lib/bots/queries";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Inbox" };

function maskParty(channel: string, externalId: string | null) {
  if (channel === "whatsapp") {
    const digits = (externalId ?? "").replace(/\D/g, "");
    return digits.length >= 4 ? `WhatsApp ••••${digits.slice(-4)}` : "WhatsApp";
  }
  if (channel === "playground") return "Test chat";
  if (channel === "demo") return "Demo";
  return "Site visitor";
}

export default async function InboxPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ c?: string }>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const { bot } = await requireBot(id);
  const supabase = await createClient();
  const listed = await supabase
    .from("conversations")
    .select("id, channel, status, human_takeover, last_message_at, message_count, external_id")
    .eq("bot_id", bot.id)
    .order("last_message_at", { ascending: false })
    .limit(50);
  if (listed.error) throw new Error("Could not load the inbox.");
  const conversations = listed.data ?? [];
  const selectedId = conversations.some((conversation) => conversation.id === query.c)
    ? query.c
    : conversations[0]?.id;
  const selected = conversations.find((conversation) => conversation.id === selectedId) ?? null;
  const messages = selected
    ? await supabase
        .from("messages")
        .select("id, role, content, created_at")
        .eq("conversation_id", selected.id)
        .order("created_at", { ascending: true })
        .limit(200)
    : null;
  if (messages?.error) throw new Error("Could not load the conversation.");

  return (
    <div className="grid gap-6">
      <div>
        <p className="text-sm text-muted-foreground">
          <Link href={`/bots/${bot.id}`} className="hover:underline">
            {bot.name}
          </Link>
        </p>
        <h1 className="text-2xl font-semibold tracking-tight">Inbox</h1>
        <p className="text-sm text-muted-foreground">
          Take over a chat to answer it yourself. WhatsApp replies are sent through Meta. Site replies show up in the widget.
        </p>
      </div>
      {conversations.length === 0 ? (
        <p className="text-sm text-muted-foreground">No conversations yet.</p>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[16rem_1fr]">
          <ul className="grid content-start gap-2">
            {conversations.map((conversation) => (
              <li key={conversation.id}>
                <Link
                  href={`/bots/${bot.id}/inbox?c=${conversation.id}`}
                  className={
                    conversation.id === selectedId
                      ? "block rounded-lg border border-primary px-3 py-2 text-sm"
                      : "block rounded-lg border px-3 py-2 text-sm"
                  }
                >
                  <span className="block font-medium">{maskParty(conversation.channel, conversation.external_id)}</span>
                  <span className="text-muted-foreground">
                    {conversation.human_takeover ? "Teammate" : "Bot"} · {conversation.message_count} messages
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {selected ? (
            <div className="grid content-start gap-4">
              <ol className="grid max-h-[28rem] content-start gap-3 overflow-y-auto rounded-xl border p-4">
                {(messages?.data ?? []).map((message) => (
                  <li key={message.id} className="grid gap-1 text-sm">
                    <span className="text-xs text-muted-foreground">
                      {message.role === "agent" ? "Teammate" : message.role === "user" ? "Visitor" : "Bot"}
                    </span>
                    <p className="whitespace-pre-wrap">{message.content}</p>
                  </li>
                ))}
              </ol>
              <InboxThread
                botId={bot.id}
                conversationId={selected.id}
                takenOver={selected.human_takeover}
                channel={selected.channel}
              />
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
