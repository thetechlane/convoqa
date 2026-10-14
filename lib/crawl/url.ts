import { isIP } from "node:net";
import { ASSET_EXTENSIONS, SKIP_PATH_WORDS } from "@/lib/crawl/constants";

const BLOCKED_HOSTS = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata.google.internal",
  "metadata.internal",
]);

/** Same site, treating www and the bare host as one website. */
export function hostKey(hostname: string) {
  return hostname.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
}

export function sameSite(left: string, right: string) {
  return hostKey(left) === hostKey(right);
}

export function isPrivateIp(address: string): boolean {
  const ip = address.toLowerCase();
  if (ip.includes(":")) {
    if (ip === "::1" || ip === "::") return true;
    if (ip.startsWith("fc") || ip.startsWith("fd") || ip.startsWith("fe80")) return true;
    const mapped = ip.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    return mapped ? isPrivateIp(mapped[1]) : false;
  }

  if (!isIP(ip)) return true;
  const [a, b] = ip.split(".").map(Number);
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

export function isBlockedHost(hostname: string) {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (BLOCKED_HOSTS.has(host) || host.endsWith(".localhost")) return true;
  if (isIP(host)) return isPrivateIp(host);
  return false;
}

/**
 * Canonical page URL: http(s) only, no hash, no credentials, one slash style.
 * Returns null when the input cannot be crawled.
 */
export function normalizePageUrl(input: string) {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  if (!url.hostname || isBlockedHost(url.hostname)) return null;

  url.hash = "";
  url.hostname = url.hostname.toLowerCase();
  if (
    (url.protocol === "http:" && url.port === "80") ||
    (url.protocol === "https:" && url.port === "443")
  ) {
    url.port = "";
  }
  if (url.pathname.length > 1 && url.pathname.endsWith("/")) {
    url.pathname = url.pathname.slice(0, -1);
  }
  return url;
}

export function isSkippedPath(pathname: string) {
  const path = pathname.toLowerCase();
  if (SKIP_PATH_WORDS.some((word) => path.includes(word))) return true;
  const slash = path.lastIndexOf("/");
  const dot = path.lastIndexOf(".");
  if (dot > slash) {
    const extension = path.slice(dot + 1);
    if (ASSET_EXTENSIONS.has(extension)) return true;
  }
  return false;
}
