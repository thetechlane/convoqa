import "server-only";
import { lookup } from "node:dns/promises";
import {
  CRAWL_USER_AGENT,
  FETCH_TIMEOUT_MS,
  HTML_BYTE_LIMIT,
  MAX_REDIRECTS,
} from "@/lib/crawl/constants";
import {
  isBlockedHost,
  isPrivateIp,
  normalizePageUrl,
  sameSite,
} from "@/lib/crawl/url";

export class PermanentFetchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PermanentFetchError";
  }
}

/** Rejects loopback, private, and link-local answers before a request is sent. */
export async function assertPublicHttpUrl(input: string) {
  const url = normalizePageUrl(input);
  if (!url) throw new PermanentFetchError("Use a public http or https link.");

  let addresses: { address: string }[];
  try {
    addresses = await lookup(url.hostname, { all: true, verbatim: true });
  } catch (error) {
    const code =
      error && typeof error === "object" && "code" in error
        ? String(error.code)
        : "";
    if (code === "ENOTFOUND" || code === "EAI_AGAIN") {
      throw new Error("Could not resolve that website.");
    }
    throw error;
  }

  if (
    addresses.length === 0 ||
    addresses.some((entry) => isPrivateIp(entry.address)) ||
    isBlockedHost(url.hostname)
  ) {
    throw new PermanentFetchError("That address cannot be crawled.");
  }

  return url;
}

async function readLimited(response: Response, maxBytes: number) {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  const parts: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }
  return bytes;
}

async function fetchPublic(target: string, rootHost: string, accept: string) {
  let current = await assertPublicHttpUrl(target);
  if (!sameSite(current.hostname, rootHost)) {
    throw new PermanentFetchError("The page is on a different website.");
  }

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const response = await fetch(current, {
      redirect: "manual",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: {
        accept,
        "user-agent": CRAWL_USER_AGENT,
      },
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) {
        throw new PermanentFetchError("The page redirected without a destination.");
      }
      const next = await assertPublicHttpUrl(new URL(location, current).href);
      if (!sameSite(next.hostname, rootHost)) {
        throw new PermanentFetchError("The page left the website.");
      }
      current = next;
      continue;
    }

    if (response.status >= 500) {
      throw new Error(`The website returned ${response.status}.`);
    }

    return { response, finalUrl: current };
  }

  throw new PermanentFetchError("The page redirected too many times.");
}

export async function fetchHtml(target: string, rootHost: string) {
  const { response, finalUrl } = await fetchPublic(
    target,
    rootHost,
    "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
  );

  if (response.status === 404 || response.status === 410) {
    throw new PermanentFetchError("The page was not found.");
  }
  if (response.status !== 200) {
    throw new PermanentFetchError(`The page returned ${response.status}.`);
  }

  const type = response.headers.get("content-type") ?? "";
  if (type && !/text\/html|application\/xhtml\+xml/i.test(type)) {
    throw new PermanentFetchError("The page is not HTML.");
  }

  const advertised = Number(response.headers.get("content-length") ?? "0");
  if (Number.isFinite(advertised) && advertised > HTML_BYTE_LIMIT) {
    throw new PermanentFetchError("The page is larger than 1.5 MB.");
  }

  const bytes = await readLimited(response, HTML_BYTE_LIMIT);
  if (!bytes) throw new PermanentFetchError("The page is larger than 1.5 MB.");
  const html = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  return { html, finalUrl: finalUrl.href };
}

/** robots.txt. A missing file means the site published no rules. */
export async function fetchRobots(origin: string) {
  const robotsUrl = new URL("/robots.txt", origin).href;
  let result: Awaited<ReturnType<typeof fetchPublic>>;
  try {
    result = await fetchPublic(robotsUrl, new URL(origin).hostname, "text/plain,*/*;q=0.1");
  } catch (error) {
    if (error instanceof PermanentFetchError) return "";
    throw error;
  }

  if (result.response.status === 404 || result.response.status === 410) return "";
  if (result.response.status !== 200) return "";
  const bytes = await readLimited(result.response, 100_000);
  if (!bytes) return "";
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}
