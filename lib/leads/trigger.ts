export const LEAD_TRIGGERS = ["after_n", "intent", "fallback", "limit"] as const;

export type LeadTrigger = (typeof LEAD_TRIGGERS)[number];

export function isLeadTrigger(value: string): value is LeadTrigger {
  return LEAD_TRIGGERS.some((trigger) => trigger === value);
}

/** Comma-separated keywords, capped so a form cannot store an unbounded list. */
export function parseKeywords(value: string): { keywords: string[] } | { error: string } {
  const keywords: string[] = [];
  const seen = new Set<string>();
  for (const part of value.split(",")) {
    const keyword = part.trim().toLowerCase();
    if (!keyword) continue;
    if (keyword.length > 40) return { error: "Use at most 40 characters for each keyword." as const };
    if (seen.has(keyword)) continue;
    seen.add(keyword);
    keywords.push(keyword);
    if (keywords.length > 20) return { error: "Use at most 20 keywords." as const };
  }
  return { keywords };
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Match a keyword as its own word so "book" does not match "facebook". */
export function matchesIntent(message: string, keywords: readonly string[]) {
  const haystack = message.toLowerCase();
  return keywords.some((keyword) => {
    const needle = keyword.trim().toLowerCase();
    if (!needle) return false;
    const pattern = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(needle)}(?:[^a-z0-9]|$)`, "i");
    return pattern.test(haystack);
  });
}

/**
 * Limit mode asks for contact details on every plan.
 * After-N, intent, and fallback forms require lead capture to be enabled.
 * A conversation that already has a lead is not asked again.
 */
export function decideLeadTrigger(input: {
  leadCaptureEnabled: boolean;
  alreadyCaptured: boolean;
  limited: boolean;
  fallback: boolean;
  prompted: boolean;
  userMessageCount: number;
  leadAfterMessages: number;
  message: string;
  keywords: readonly string[];
}): LeadTrigger | null {
  if (input.alreadyCaptured) return null;
  if (input.limited) return "limit";
  if (!input.leadCaptureEnabled) return null;
  if (input.fallback) return "fallback";
  if (matchesIntent(input.message, input.keywords)) return "intent";
  if (!input.prompted && input.userMessageCount >= input.leadAfterMessages) return "after_n";
  return null;
}

/**
 * The widget asks for one reason. The server accepts that reason only when
 * the conversation actually matches it.
 */
export function acceptLeadTrigger(input: {
  claimed: string;
  leadCaptureEnabled: boolean;
  atCap: boolean;
  userMessageCount: number;
  leadAfterMessages: number;
  latestUser: string;
  latestAssistant: string;
  fallback: string;
  keywords: readonly string[];
}): true | { error: string } {
  if (!isLeadTrigger(input.claimed)) return { error: "That contact form is not available." };
  if (input.claimed === "limit") {
    if (!input.atCap) return { error: "That contact form is not available." };
    return true;
  }
  if (!input.leadCaptureEnabled) return { error: "Lead capture is not turned on for this bot." };
  if (input.claimed === "fallback") {
    if (input.latestAssistant.trim() !== input.fallback.trim()) {
      return { error: "That contact form is not available." };
    }
    return true;
  }
  if (input.claimed === "intent") {
    if (!matchesIntent(input.latestUser, input.keywords)) {
      return { error: "That contact form is not available." };
    }
    return true;
  }
  if (input.userMessageCount < input.leadAfterMessages) {
    return { error: "That contact form is not available." };
  }
  return true;
}
