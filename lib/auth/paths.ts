const BLOCKED_PREFIXES = ["/login", "/signup", "/auth/callback"];

/**
 * Keeps post-login redirects on this app. Rejects protocol-relative and
 * backslash URLs, and refuses to send someone back to the auth screens.
 */
export function safeNextPath(
  value: string | null | undefined,
  fallback = "/bots",
) {
  if (!value) return fallback;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) {
    return fallback;
  }
  const path = value.split("?")[0] ?? value;
  if (
    BLOCKED_PREFIXES.some(
      (prefix) => path === prefix || path.startsWith(`${prefix}/`),
    )
  ) {
    return fallback;
  }
  return value;
}

/** Sign-out may land on /login, including a same-app next query. */
export function safeSignOutPath(value: string | null | undefined) {
  if (!value) return "/login";
  if (
    (value === "/login" || value.startsWith("/login?")) &&
    !value.includes("\\") &&
    !value.includes("//")
  ) {
    return value;
  }
  const next = safeNextPath(value, "/login");
  return next === "/bots" ? "/login" : next;
}

export function resolveAppUrl(
  configured: string | undefined,
  headerOrigin: string | null,
) {
  const fromEnv = configured?.trim().replace(/\/$/, "");
  if (fromEnv) return fromEnv;
  const fromHeader = headerOrigin?.trim().replace(/\/$/, "");
  if (fromHeader) return fromHeader;
  return "http://localhost:3000";
}
