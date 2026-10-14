import { createHmac, timingSafeEqual } from "node:crypto";

const TTL_MS = 12 * 60 * 60 * 1000;

export type WidgetTokenPayload = {
  botId: string;
  originHost: string;
  exp: number;
};

export function signWidgetToken(payload: WidgetTokenPayload, secret: string) {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signature = createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${signature}`;
}

export function verifyWidgetToken(token: string, secret: string, now = Date.now()): WidgetTokenPayload | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, signature] = parts;
  if (!body || !signature) return null;
  const expected = createHmac("sha256", secret).update(body).digest("base64url");
  const left = Buffer.from(signature);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Partial<WidgetTokenPayload>;
    if (!parsed || typeof parsed.botId !== "string" || typeof parsed.originHost !== "string") return null;
    if (typeof parsed.exp !== "number" || !Number.isFinite(parsed.exp)) return null;
    if (parsed.exp <= now || parsed.exp > now + TTL_MS + 60_000) return null;
    return { botId: parsed.botId, originHost: parsed.originHost, exp: parsed.exp };
  } catch {
    return null;
  }
}

export function widgetTokenExpiry(now = Date.now()) {
  return now + TTL_MS;
}
