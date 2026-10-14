import type { LeadTrigger } from "@/lib/leads/trigger";
import type { Citation } from "@/lib/rag/retrieve";

export type ChatEvent =
  | { type: "meta"; conversationId: string }
  | { type: "token"; text: string }
  | { type: "replace"; text: string }
  | {
      type: "done";
      citations: Citation[];
      lead: boolean;
      limited: boolean;
      confidence: number;
      leadReason?: LeadTrigger | null;
    }
  | { type: "error"; message: string };

export function takeSseBlocks(buffer: string) {
  const parts = buffer.split("\n\n");
  const rest = parts.pop() ?? "";
  const events: ChatEvent[] = [];
  for (const part of parts) {
    const line = part.split("\n").find((entry) => entry.startsWith("data:"));
    if (!line) continue;
    try {
      const parsed: unknown = JSON.parse(line.slice(5).trim());
      if (isChatEvent(parsed)) events.push(parsed);
    } catch {
      // A partial or broken event is ignored. The next block can still be read.
    }
  }
  return { events, rest };
}

export function isChatEvent(value: unknown): value is ChatEvent {
  if (!value || typeof value !== "object") return false;
  const event = value as { type?: unknown };
  return (
    event.type === "meta" ||
    event.type === "token" ||
    event.type === "replace" ||
    event.type === "done" ||
    event.type === "error"
  );
}
