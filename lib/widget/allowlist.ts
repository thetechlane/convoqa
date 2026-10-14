import { hostKey, sameSite } from "@/lib/crawl/url";

const MAX_DOMAINS = 20;

export function hostFromHeader(value: string | null) {
  if (!value || value === "null") return null;
  try {
    return new URL(value).hostname;
  } catch {
    return null;
  }
}

export function parseDomainList(value: string): { domains: string[] } | { error: string } {
  const seen = new Set<string>();
  const domains: string[] = [];
  for (const part of value.split(/[\s,]+/)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    let host = "";
    try {
      host = new URL(withScheme).hostname;
    } catch {
      return { error: `"${trimmed.slice(0, 80)}" is not a website address.` as const };
    }
    const key = hostKey(host);
    if (!key || key.length > 253 || (!key.includes(".") && key !== "localhost")) {
      return { error: `"${trimmed.slice(0, 80)}" is not a website address.` as const };
    }
    if (seen.has(key)) continue;
    seen.add(key);
    domains.push(key);
    if (domains.length > MAX_DOMAINS) {
      return { error: `Use at most ${MAX_DOMAINS} domains.` as const };
    }
  }
  return { domains };
}

/**
 * An empty allowlist allows every origin. The app host is always allowed so
 * the dashboard preview works after the owner sets a list.
 * A missing origin is allowed only while the list is empty.
 */
export function originAllowed(input: {
  originHost: string | null;
  allowlist: readonly string[];
  appHost: string | null;
}) {
  if (input.originHost && input.appHost && sameSite(input.originHost, input.appHost)) return true;
  if (input.allowlist.length === 0) return true;
  if (!input.originHost) return false;
  return input.allowlist.some((entry) => sameSite(input.originHost!, entry));
}
