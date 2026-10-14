import "server-only";
import { priceId, type BillingInterval, type PaidPlanId } from "@/lib/billing/catalog";
import {
  asPaypalSubscription,
  paypalVerificationAccepted,
  type PaypalSubscription,
} from "@/lib/billing/paypal-event";

const LIVE_API = "https://api-m.paypal.com";
const SANDBOX_API = "https://api-m.sandbox.paypal.com";

type TokenCache = { token: string; expiresAt: number };
let tokenCache: TokenCache | null = null;

function apiBase() {
  return process.env.PAYPAL_ENV?.trim() === "live" ? LIVE_API : SANDBOX_API;
}

function clientId() {
  const value = process.env.PAYPAL_CLIENT_ID?.trim();
  if (!value) throw new Error("Set PAYPAL_CLIENT_ID.");
  return value;
}

function clientSecret() {
  const value = process.env.PAYPAL_CLIENT_SECRET?.trim();
  if (!value) throw new Error("Set PAYPAL_CLIENT_SECRET.");
  return value;
}

function webhookId() {
  const value = process.env.PAYPAL_WEBHOOK_ID?.trim();
  if (!value) throw new Error("Set PAYPAL_WEBHOOK_ID.");
  return value;
}

function errorDescription(body: unknown) {
  if (!body || typeof body !== "object") return null;
  const record = body as { message?: unknown; details?: { description?: unknown }[] };
  const detail = record.details?.find((item) => typeof item?.description === "string")?.description;
  const message = typeof detail === "string" ? detail : record.message;
  if (typeof message !== "string") return null;
  const trimmed = message.trim();
  return trimmed ? trimmed.slice(0, 240) : null;
}

async function accessToken() {
  if (tokenCache && tokenCache.expiresAt > Date.now() + 30_000) return tokenCache.token;
  const response = await fetch(`${apiBase()}/v1/oauth2/token`, {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
    headers: {
      Authorization: `Basic ${Buffer.from(`${clientId()}:${clientSecret()}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  });
  const text = await response.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      parsed = null;
    }
  }
  if (!response.ok || !parsed || typeof parsed !== "object") {
    const description = errorDescription(parsed);
    throw new Error(description ? `PayPal ${description}` : `PayPal returned ${response.status}.`);
  }
  const token = (parsed as { access_token?: unknown }).access_token;
  const expiresIn = (parsed as { expires_in?: unknown }).expires_in;
  if (typeof token !== "string" || !token) throw new Error("PayPal did not return an access token.");
  const seconds = typeof expiresIn === "number" && Number.isFinite(expiresIn) ? expiresIn : 300;
  tokenCache = { token, expiresAt: Date.now() + seconds * 1000 };
  return token;
}

async function paypalFetch(path: string, init: { method: string; body?: unknown }) {
  const token = await accessToken();
  const response = await fetch(`${apiBase()}${path}`, {
    method: init.method,
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const text = await response.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      parsed = null;
    }
  }
  if (!response.ok) {
    const description = errorDescription(parsed);
    throw new Error(description ? `PayPal ${description}` : `PayPal returned ${response.status}.`);
  }
  return parsed;
}

function approveLink(body: unknown) {
  if (!body || typeof body !== "object") return null;
  const links = (body as { links?: unknown }).links;
  if (!Array.isArray(links)) return null;
  for (const link of links) {
    if (!link || typeof link !== "object") continue;
    const rel = (link as { rel?: unknown }).rel;
    const href = (link as { href?: unknown }).href;
    if (rel === "approve" && typeof href === "string" && href.startsWith("https://")) return href;
  }
  return null;
}

export async function createPaypalSubscription(input: {
  workspaceId: string;
  plan: PaidPlanId;
  interval: BillingInterval;
  origin: string;
}) {
  const created = await paypalFetch("/v1/billing/subscriptions", {
    method: "POST",
    body: {
      plan_id: priceId("paypal", input.plan, input.interval),
      custom_id: input.workspaceId,
      application_context: {
        brand_name: "Convoqa",
        user_action: "SUBSCRIBE_NOW",
        shipping_preference: "NO_SHIPPING",
        return_url: `${input.origin}/settings/billing?checkout=return`,
        cancel_url: `${input.origin}/settings/billing?checkout=cancelled`,
      },
    },
  });
  const url = approveLink(created);
  if (!url) throw new Error("PayPal did not return a checkout link.");
  return url;
}

/** The buyer must approve a revision. The plan stays put until the webhook. */
export async function revisePaypalSubscription(input: {
  subscriptionId: string;
  plan: PaidPlanId;
  interval: BillingInterval;
  origin: string;
}) {
  const revised = await paypalFetch(
    `/v1/billing/subscriptions/${encodeURIComponent(input.subscriptionId)}/revise`,
    {
      method: "POST",
      body: {
        plan_id: priceId("paypal", input.plan, input.interval),
        application_context: {
          brand_name: "Convoqa",
          return_url: `${input.origin}/settings/billing?checkout=return`,
          cancel_url: `${input.origin}/settings/billing?checkout=cancelled`,
        },
      },
    },
  );
  const url = approveLink(revised);
  if (!url) throw new Error("PayPal did not return an approval link.");
  return url;
}

export async function readPaypalSubscription(subscriptionId: string) {
  const loaded = await paypalFetch(
    `/v1/billing/subscriptions/${encodeURIComponent(subscriptionId)}`,
    { method: "GET" },
  );
  const subscription = asPaypalSubscription(loaded);
  if (!subscription?.id) throw new Error("PayPal did not return the subscription.");
  return subscription;
}

/**
 * PayPal cancel is permanent and stops the next charge immediately.
 * Callers keep local access until the next billing time already captured.
 */
export async function cancelPaypalSubscription(subscriptionId: string) {
  await paypalFetch(`/v1/billing/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`, {
    method: "POST",
    body: { reason: "Canceled in Convoqa" },
  });
}

export async function verifyPaypalWebhook(input: {
  event: unknown;
  authAlgo: string;
  certUrl: string;
  transmissionId: string;
  transmissionSig: string;
  transmissionTime: string;
}) {
  const result = await paypalFetch("/v1/notifications/verify-webhook-signature", {
    method: "POST",
    body: {
      auth_algo: input.authAlgo,
      cert_url: input.certUrl,
      transmission_id: input.transmissionId,
      transmission_sig: input.transmissionSig,
      transmission_time: input.transmissionTime,
      webhook_id: webhookId(),
      webhook_event: input.event,
    },
  });
  return paypalVerificationAccepted(result);
}

export function paypalPeriodEnd(subscription: PaypalSubscription) {
  const value = subscription.billing_info?.next_billing_time;
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
