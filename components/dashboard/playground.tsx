"use client";

import { useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isChatEvent, type ChatEvent } from "@/lib/rag/events";
import type { Citation, StoredMessage } from "@/lib/rag/retrieve";

type PlayMessage = StoredMessage & {
  lead?: boolean;
  limited?: boolean;
};

function safeHttpUrl(url: string | null) {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function eventText(event: ChatEvent) {
  return "text" in event && typeof event.text === "string" ? event.text : "";
}

async function readEvents(response: Response, onEvent: (event: ChatEvent) => void) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("The chat could not be completed.");
  const decoder = new TextDecoder();
  let buffer = "";
  const take = (block: string) => {
    const line = block.split("\n").find((entry) => entry.startsWith("data:"));
    if (!line) return;
    const parsed: unknown = JSON.parse(line.slice(5).trim());
    if (isChatEvent(parsed)) onEvent(parsed);
  };
  while (true) {
    const step = await reader.read();
    if (step.done) {
      buffer += decoder.decode();
      break;
    }
    buffer += decoder.decode(step.value, { stream: true });
    const parts = buffer.split("\n\n");
    buffer = parts.pop() ?? "";
    for (const part of parts) take(part);
  }
  if (buffer.trim()) take(buffer);
}

export function Playground({
  botId,
  welcome,
  suggestions,
  trained,
  paused,
  conversationId: initialConversationId,
  messages: initialMessages,
}: {
  botId: string;
  welcome: string;
  suggestions: string[];
  trained: boolean;
  paused: boolean;
  conversationId: string | null;
  messages: StoredMessage[];
}) {
  const [messages, setMessages] = useState<PlayMessage[]>(initialMessages);
  const [conversationId, setConversationId] = useState(initialConversationId);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const scroller = useRef<HTMLDivElement>(null);

  function scrollToEnd() {
    requestAnimationFrame(() => {
      const node = scroller.current;
      if (!node) return;
      node.scrollTop = node.scrollHeight;
    });
  }

  function applyAssistant(
    assistantId: string,
    update: {
      text?: string;
      append?: string;
      citations?: Citation[];
      lead?: boolean;
      limited?: boolean;
    },
  ) {
    setMessages((current) => {
      const index = current.findIndex((message) => message.id === assistantId);
      if (index === -1) {
        return [
          ...current,
          {
            id: assistantId,
            role: "assistant",
            content: update.text ?? update.append ?? "",
            citations: update.citations ?? [],
            lead: update.lead,
            limited: update.limited,
          },
        ];
      }
      const previous = current[index];
      if (!previous) return current;
      const copy = current.slice();
      copy[index] = {
        ...previous,
        content: update.text ?? previous.content + (update.append ?? ""),
        citations: update.citations ?? previous.citations,
        lead: update.lead ?? previous.lead,
        limited: update.limited ?? previous.limited,
      };
      return copy;
    });
    scrollToEnd();
  }

  async function send(text: string) {
    const question = text.trim();
    if (!question || pending || paused) return;
    setError("");
    setDraft("");
    setPending(true);
    const userId = crypto.randomUUID();
    const assistantId = crypto.randomUUID();
    setMessages((current) => [
      ...current,
      { id: userId, role: "user", content: question, citations: [] },
    ]);
    scrollToEnd();
    try {
      const response = await fetch(`/api/bots/${botId}/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          message: question,
          conversationId,
        }),
      });
      if (!response.ok) {
        setMessages((current) => current.filter((message) => message.id !== userId));
        setDraft(question);
        const payload: unknown = await response.json().catch(() => null);
        const message =
          payload &&
          typeof payload === "object" &&
          "error" in payload &&
          typeof payload.error === "string"
            ? payload.error
            : "The chat could not be completed.";
        setError(message);
        return;
      }
      await readEvents(response, (event) => {
        if (event.type === "meta" && typeof event.conversationId === "string") {
          setConversationId(event.conversationId);
          return;
        }
        if (event.type === "token") {
          applyAssistant(assistantId, { append: eventText(event) });
          return;
        }
        if (event.type === "replace") {
          applyAssistant(assistantId, { text: eventText(event) });
          return;
        }
        if (event.type === "done") {
          applyAssistant(assistantId, {
            citations: Array.isArray(event.citations) ? event.citations : [],
            lead: event.lead === true,
            limited: event.limited === true,
          });
          return;
        }
        if (event.type === "error") {
          setError(eventText(event) || "The chat could not be completed.");
        }
      });
    } catch {
      setError("The chat could not be completed.");
    } finally {
      setPending(false);
      scrollToEnd();
    }
  }

  return (
    <div className="grid gap-4">
      {trained ? null : (
        <Alert>
          <AlertDescription>
            Nothing is trained yet. Questions use the fallback until a source is ready.
          </AlertDescription>
        </Alert>
      )}
      {paused ? (
        <Alert variant="destructive">
          <AlertDescription>This bot is paused, so the tester will not answer.</AlertDescription>
        </Alert>
      ) : null}
      <div
        ref={scroller}
        className="grid max-h-[32rem] gap-3 overflow-y-auto rounded-xl border p-4"
        aria-live="polite"
      >
        {messages.length === 0 ? (
          <div className="max-w-[40rem] rounded-lg bg-muted px-3 py-2 text-sm">{welcome}</div>
        ) : null}
        {messages.map((message) => (
          <div
            key={message.id}
            className={message.role === "user" ? "flex justify-end" : "flex justify-start"}
          >
            <div
              className={
                message.role === "user"
                  ? "max-w-[40rem] rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground"
                  : "grid max-w-[40rem] gap-2 rounded-lg bg-muted px-3 py-2 text-sm"
              }
            >
              <p className="whitespace-pre-wrap">{message.content}</p>
              {message.role === "assistant" && message.citations.length > 0 ? (
                <ul className="grid gap-1 text-xs text-muted-foreground">
                  {message.citations.map((citation) => {
                    const href = safeHttpUrl(citation.url);
                    return (
                      <li key={`${citation.title}\n${citation.url ?? ""}`}>
                        {href ? (
                          <a href={href} className="underline" target="_blank" rel="noreferrer">
                            {citation.title}
                          </a>
                        ) : (
                          citation.title
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : null}
              {message.lead ? (
                <p className="text-xs text-muted-foreground">
                  No matching page. The site widget will ask the visitor for contact details.
                </p>
              ) : null}
              {message.limited ? (
                <p className="text-xs text-muted-foreground">
                  This workspace has used its messages for the month. The answer was not generated.
                </p>
              ) : null}
            </div>
          </div>
        ))}
      </div>
      {suggestions.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {suggestions.map((suggestion, index) => (
            <Button
              key={`${suggestion}-${index}`}
              type="button"
              variant="outline"
              disabled={pending || paused}
              onClick={() => {
                void send(suggestion);
              }}
            >
              {suggestion}
            </Button>
          ))}
        </div>
      ) : null}
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void send(draft);
        }}
      >
        <label className="sr-only" htmlFor="playground-message">
          Message
        </label>
        <Input
          id="playground-message"
          value={draft}
          maxLength={2000}
          disabled={pending || paused}
          placeholder="Ask a question from the trained pages"
          className="h-10"
          onChange={(event) => setDraft(event.target.value)}
        />
        <Button type="submit" disabled={pending || paused || draft.trim().length === 0}>
          {pending ? "Sending…" : "Send"}
        </Button>
      </form>
    </div>
  );
}
