"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { LeadField } from "@/lib/leads/fields";
import type { LeadTrigger } from "@/lib/leads/trigger";
import { takeSseBlocks, type ChatEvent } from "@/lib/rag/events";
import type { Citation } from "@/lib/rag/retrieve";

type Session = {
  name: string;
  welcome: string;
  suggestions: string[];
  color: string;
  avatarUrl: string | null;
  showBranding: boolean;
  paused: boolean;
  leadFields: LeadField[] | null;
  limitFields: LeadField[];
};

type Bubble = {
  id: string;
  role: "user" | "assistant" | "agent";
  content: string;
  citations?: Citation[];
};

function foreground(hex: string) {
  const value = Number.parseInt(hex.slice(1), 16);
  if (!Number.isFinite(value)) return "#ffffff";
  const red = (value >> 16) & 255;
  const green = (value >> 8) & 255;
  const blue = value & 255;
  return (red * 299 + green * 587 + blue * 114) / 1000 > 160 ? "#0f172a" : "#ffffff";
}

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

async function readError(response: Response) {
  try {
    const body = (await response.json()) as { error?: unknown };
    return typeof body.error === "string" ? body.error : "The chat could not be completed.";
  } catch {
    return "The chat could not be completed.";
  }
}

async function readEvents(response: Response, onEvent: (event: ChatEvent) => void) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("The chat could not be completed.");
  const decoder = new TextDecoder();
  let buffer = "";
  const emit = (block: string) => {
    const taken = takeSseBlocks(`${block}\n\n`);
    for (const event of taken.events) onEvent(event);
  };
  while (true) {
    const step = await reader.read();
    if (step.done) {
      buffer += decoder.decode();
      break;
    }
    buffer += decoder.decode(step.value, { stream: true });
    const taken = takeSseBlocks(buffer);
    buffer = taken.rest;
    for (const event of taken.events) onEvent(event);
  }
  if (buffer.trim()) emit(buffer);
}

export function WidgetFrame({ botId }: { botId: string }) {
  const [phase, setPhase] = useState<"connecting" | "install" | "ready">("connecting");
  const [session, setSession] = useState<Session | null>(null);
  const [token, setToken] = useState("");
  const [messages, setMessages] = useState<Bubble[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [leadReason, setLeadReason] = useState<LeadTrigger | null>(null);
  const [leadNote, setLeadNote] = useState("");
  const scroller = useRef<HTMLDivElement>(null);
  const auth = useRef({ token: "", visitor: "" });

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (!cancelled) setPhase((current) => (current === "connecting" ? "install" : current));
    }, 2500);
    function onMessage(event: MessageEvent) {
      const data = event.data as { source?: string; token?: unknown; visitorToken?: unknown } | null;
      if (!data || data.source !== "convoqa") return;
      if (typeof data.token !== "string" || typeof data.visitorToken !== "string") return;
      if (!data.visitorToken) return;
      auth.current = { token: data.token, visitor: data.visitorToken };
      setToken(data.token);
    }
    window.addEventListener("message", onMessage);
    window.parent.postMessage({ source: "convoqa-frame", type: "ready" }, "*");
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);
    };
  }, []);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(`/api/public/bots/${botId}/session`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        if (!response.ok) {
          if (!cancelled) setError(await readError(response));
          return;
        }
        const body = (await response.json()) as Session;
        if (cancelled) return;
        setSession(body);
        setPhase("ready");
        setError("");
      } catch {
        if (!cancelled) setError("The chat could not be loaded.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [botId, token]);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [messages, leadReason, pending]);

  useEffect(() => {
    if (!conversationId || !token) return;
    let cancelled = false;
    async function pull() {
      try {
        const response = await fetch(
          `/api/public/bots/${botId}/thread?conversationId=${encodeURIComponent(conversationId ?? "")}`,
          {
            headers: {
              Authorization: `Bearer ${auth.current.token}`,
              "X-Convoqa-Visitor": auth.current.visitor,
            },
            cache: "no-store",
          },
        );
        if (!response.ok || cancelled) return;
        const body = (await response.json()) as { messages?: { id?: unknown; content?: unknown }[] };
        const incoming = (body.messages ?? []).flatMap((message) => {
          if (typeof message.id !== "string" || typeof message.content !== "string") return [];
          return [{ id: message.id, content: message.content }];
        });
        if (incoming.length === 0 || cancelled) return;
        setMessages((current) => {
          const ids = new Set(current.map((message) => message.id));
          const next = incoming.filter((message) => !ids.has(message.id));
          if (next.length === 0) return current;
          return [
            ...current,
            ...next.map((message) => ({ id: message.id, role: "agent" as const, content: message.content })),
          ];
        });
      } catch {
        // The next poll retries.
      }
    }
    void pull();
    const timer = window.setInterval(() => void pull(), 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [botId, conversationId, token]);

  function close() {
    window.parent.postMessage({ source: "convoqa-frame", type: "close" }, "*");
  }

  async function send(question: string) {
    const text = question.trim();
    if (!text || pending || !session || session.paused) return;
    setError("");
    setDraft("");
    setPending(true);
    const userId = crypto.randomUUID();
    const assistantId = crypto.randomUUID();
    setMessages((current) => [...current, { id: userId, role: "user", content: text }]);
    try {
      const response = await fetch(`/api/public/bots/${botId}/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${auth.current.token}`,
          "X-Convoqa-Visitor": auth.current.visitor,
        },
        body: JSON.stringify({ message: text, conversationId }),
      });
      if (!response.ok) {
        setMessages((current) => current.filter((message) => message.id !== userId));
        setDraft(text);
        setError(await readError(response));
        return;
      }
      setMessages((current) => [...current, { id: assistantId, role: "assistant", content: "" }]);
      await readEvents(response, (event) => {
        if (event.type === "meta") setConversationId(event.conversationId);
        if (event.type === "token") {
          setMessages((current) =>
            current.map((message) =>
              message.id === assistantId ? { ...message, content: message.content + event.text } : message,
            ),
          );
        }
        if (event.type === "replace") {
          setMessages((current) =>
            current.map((message) => (message.id === assistantId ? { ...message, content: event.text } : message)),
          );
        }
        if (event.type === "done") {
          setMessages((current) =>
            current.map((message) =>
              message.id === assistantId ? { ...message, citations: event.citations } : message,
            ),
          );
          setLeadReason(event.leadReason ?? null);
        }
        if (event.type === "error") setError(event.message);
      });
    } catch {
      setMessages((current) => current.filter((message) => message.id !== userId && message.id !== assistantId));
      setDraft(text);
      setError("The chat could not be completed.");
    } finally {
      setPending(false);
    }
  }

  async function submitLead(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session || !leadReason || !conversationId) return;
    const fields = leadReason === "limit" ? session.limitFields : session.leadFields ?? session.limitFields;
    const form = new FormData(event.currentTarget);
    const values: Record<string, string> = {};
    for (const field of fields) values[field.key] = String(form.get(field.key) ?? "");
    setPending(true);
    setLeadNote("");
    try {
      const response = await fetch(`/api/public/bots/${botId}/leads`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${auth.current.token}`,
          "X-Convoqa-Visitor": auth.current.visitor,
        },
        body: JSON.stringify({ conversationId, trigger: leadReason, values }),
      });
      if (!response.ok) {
        setLeadNote(await readError(response));
        return;
      }
      setLeadReason(null);
      setLeadNote("Thanks, we have your details.");
    } catch {
      setLeadNote("The lead could not be saved.");
    } finally {
      setPending(false);
    }
  }

  if (phase !== "ready" || !session) {
    return (
      <main className="grid h-dvh place-items-center bg-background p-6 text-center text-sm text-muted-foreground">
        <p>{error || (phase === "install" ? "Paste the install snippet on your site to open this chat." : "Connecting…")}</p>
      </main>
    );
  }

  const ink = foreground(session.color);
  const fields = leadReason === "limit" ? session.limitFields : session.leadFields;
  const avatar = safeHttpUrl(session.avatarUrl);

  return (
    <main className="flex h-dvh flex-col bg-background text-foreground">
      <header className="flex items-center gap-3 px-4 py-3" style={{ background: session.color, color: ink }}>
        {avatar ? (
          <span aria-hidden className="size-8 shrink-0 rounded-full bg-cover" style={{ backgroundImage: `url("${avatar}")` }} />
        ) : null}
        <p className="min-w-0 flex-1 truncate font-semibold">{session.name}</p>
        <button type="button" className="text-sm underline" onClick={close} style={{ color: ink }}>
          Close
        </button>
      </header>
      <div ref={scroller} className="grid flex-1 content-start gap-3 overflow-y-auto px-4 py-4">
        <p className="max-w-[85%] rounded-2xl bg-muted px-3 py-2 text-sm">{session.welcome}</p>
        {messages.length === 0
          ? session.suggestions.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                className="w-fit rounded-full border px-3 py-1 text-left text-sm"
                onClick={() => void send(suggestion)}
              >
                {suggestion}
              </button>
            ))
          : null}
        {messages.map((message) => (
          <div key={message.id} className={message.role === "user" ? "ml-auto max-w-[85%]" : "max-w-[85%]"}>
            {message.role === "agent" ? (
              <p className="mb-1 text-xs text-muted-foreground">Teammate</p>
            ) : null}
            <p
              className={
                message.role === "user"
                  ? "rounded-2xl px-3 py-2 text-sm"
                  : "rounded-2xl bg-muted px-3 py-2 text-sm"
              }
              style={message.role === "user" ? { background: session.color, color: ink } : undefined}
            >
              {message.content || (pending && message.role === "assistant" ? "…" : "")}
            </p>
            {message.citations && message.citations.length > 0 ? (
              <ul className="mt-1 grid gap-1 text-xs text-muted-foreground">
                {message.citations.map((citation) => {
                  const href = safeHttpUrl(citation.url);
                  return (
                    <li key={`${citation.title}-${citation.url ?? ""}`}>
                      {href ? (
                        <a href={href} target="_blank" rel="noreferrer">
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
          </div>
        ))}
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        {leadNote ? <p className="text-sm">{leadNote}</p> : null}
      </div>
      {session.paused ? (
        <p className="border-t px-4 py-3 text-sm text-muted-foreground">This bot is paused.</p>
      ) : fields && leadReason ? (
        <form onSubmit={submitLead} className="grid gap-2 border-t px-4 py-3">
          <p className="text-sm font-medium">Share your details and the team will follow up.</p>
          {fields.map((field) => (
            <label key={field.key} className="grid gap-1 text-sm">
              {field.label}
              <input
                name={field.key}
                type={field.type === "email" ? "email" : field.type === "tel" ? "tel" : "text"}
                required={field.required}
                maxLength={field.key === "name" ? 120 : field.key === "phone" ? 40 : 500}
                className="h-10 rounded-lg border px-3"
              />
            </label>
          ))}
          <div className="flex gap-2">
            <button type="submit" disabled={pending} className="h-10 rounded-lg px-3 text-sm font-medium" style={{ background: session.color, color: ink }}>
              {pending ? "Sending…" : "Send"}
            </button>
            <button type="button" className="h-10 rounded-lg px-3 text-sm" onClick={() => setLeadReason(null)}>
              Not now
            </button>
          </div>
        </form>
      ) : (
        <form
          className="flex gap-2 border-t px-4 py-3"
          onSubmit={(event) => {
            event.preventDefault();
            void send(draft);
          }}
        >
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            aria-label="Message"
            maxLength={2000}
            className="h-10 min-w-0 flex-1 rounded-lg border px-3 text-sm"
            placeholder="Ask a question"
          />
          <button type="submit" disabled={pending || !draft.trim()} className="h-10 rounded-lg px-3 text-sm font-medium" style={{ background: session.color, color: ink }}>
            Send
          </button>
        </form>
      )}
      {session.showBranding ? (
        <p className="border-t px-4 py-2 text-center text-xs text-muted-foreground">
          <a href="/" target="_blank" rel="noreferrer">
            Powered by Convoqa
          </a>
        </p>
      ) : null}
    </main>
  );
}
