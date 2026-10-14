"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";

type Bubble = { id: string; role: "user" | "assistant"; content: string };

function visitorToken() {
  const key = "convoqa:demo";
  const existing = window.sessionStorage.getItem(key);
  if (existing && /^[A-Za-z0-9_-]{20,128}$/.test(existing)) return existing;
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const token = btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  window.sessionStorage.setItem(key, token);
  return token;
}

export function DemoChat({ botId }: { botId: string }) {
  const [messages, setMessages] = useState<Bubble[]>([]);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [conversationId, setConversationId] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || pending) return;
    setDraft("");
    setError("");
    setPending(true);
    const userId = crypto.randomUUID();
    setMessages((current) => [...current, { id: userId, role: "user", content: text }]);
    try {
      const response = await fetch("/api/public/demo/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Convoqa-Visitor": visitorToken(),
        },
        body: JSON.stringify({ botId, message: text, conversationId }),
      });
      const body = (await response.json()) as { error?: string; answer?: string; conversationId?: string };
      if (!response.ok || !body.answer) {
        setMessages((current) => current.filter((message) => message.id !== userId));
        setDraft(text);
        setError(body.error || "The chat could not be completed.");
        return;
      }
      if (body.conversationId) setConversationId(body.conversationId);
      setMessages((current) => [...current, { id: crypto.randomUUID(), role: "assistant", content: body.answer ?? "" }]);
    } catch {
      setMessages((current) => current.filter((message) => message.id !== userId));
      setDraft(text);
      setError("The chat could not be completed.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="grid gap-4">
      <div className="grid min-h-48 content-start gap-3 rounded-xl border p-4">
        {messages.length === 0 ? (
          <p className="text-sm text-muted-foreground">Ask about plans, the widget, or what happens at the message cap.</p>
        ) : null}
        {messages.map((message) => (
          <p
            key={message.id}
            className={
              message.role === "user"
                ? "ml-auto max-w-[85%] rounded-2xl bg-primary px-3 py-2 text-sm text-primary-foreground"
                : "max-w-[85%] rounded-2xl bg-muted px-3 py-2 text-sm"
            }
          >
            {message.content}
          </p>
        ))}
      </div>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      <form onSubmit={(event) => void submit(event)} className="flex gap-2">
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          maxLength={4000}
          aria-label="Message"
          className="h-10 min-w-0 flex-1 rounded-lg border border-input bg-transparent px-3 text-sm"
          placeholder="Ask about Convoqa"
        />
        <Button type="submit" disabled={pending}>
          {pending ? "Sending…" : "Send"}
        </Button>
      </form>
    </div>
  );
}
