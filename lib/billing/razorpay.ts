import "server-only";
import type { BillingStatus } from "@/lib/billing/access";
import { planFromPriceId, priceId, type BillingInterval, type PaidPlanId } from "@/lib/billing/catalog";
import { BillingReject } from "@/lib/billing/errors";
import type { BillingSnapshot } from "@/lib/billing/snapshot";

const RAZORPAY_API = "https://api.razorpay.com";

type RazorpaySubscription = {
  id?: string;
  status?: string;
  plan_id?: string;
  customer_id?: string | null;
  short_url?: string;
  current_start?: number | null;
  current_end?: number | null;
  notes?: unknown;
};

function keyId() {
  const value = process.env.RAZORPAY_KEY_ID?.trim();
  if (!value) throw new Error("Set RAZORPAY_KEY_ID.");
  return value;
}

function keySecret() {
  const value = process.env.RAZORPAY_KEY_SECRET?.trim();
  if (!value) throw new Error("Set RAZORPAY_KEY_SECRET.");
  return value;
}

function authHeader() {
  return `Basic ${Buffer.from(`${keyId()}:${keySecret()}`).toString("base64")}`;
}

function errorDescription(body: unknown) {
  if (!body || typeof body !== "object") return null;
  const description = (body as { error?: { description?: unknown } }).error?.description;
  if (typeof description !== "string") return null;
  const trimmed = description.trim();
  return trimmed ? trimmed.slice(0, 240) : null;
}

async function razorpayFetch(path: string, init: { method: string; body?: unknown }) {
  const response = await fetch(`${RAZORPAY_API}${path}`, {
    method: init.method,
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
    headers: {
      Authorization: authHeader(),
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
    throw new Error(description ? `Razorpay ${description}` : `Razorpay returned ${response.status}.`);
  }
  return parsed;
}

function asSubscription(value: unknown): RazorpaySubscription | null {
  if (!value || typeof value !== "object") return null;
  return value as RazorpaySubscription;
}

export function mapRazorpayStatus(status: string | undefined): BillingStatus {
  if (status === "active") return "active";
  if (status === "pending" || status === "halted") return "past_due";
  if (status === "cancelled" || status === "completed" || status === "expired") return "canceled";
  return "incomplete";
}

function noteValue(notes: unknown, key: string) {
  if (!notes || typeof notes !== "object" || Array.isArray(notes)) return null;
  const value = (notes as Record<string, unknown>)[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function unixIso(value: number | null | undefined) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  return new Date(value * 1000).toISOString();
}

export function snapshotFromRazorpaySubscription(
  subscription: RazorpaySubscription,
  input: { cancelAtPeriodEnd: boolean | null; status?: BillingStatus; actorId: string | null },
): BillingSnapshot {
  const subscriptionId = subscription.id?.trim();
  if (!subscriptionId) throw new BillingReject("The Razorpay event has no subscription.", 400);
  const mapped = subscription.plan_id ? planFromPriceId("razorpay", subscription.plan_id) : null;
  if (!mapped) throw new BillingReject("Unknown Razorpay plan.", 500);
  const ended = input.status === "canceled" || mapRazorpayStatus(subscription.status) === "canceled";
  return {
    provider: "razorpay",
    workspaceId: noteValue(subscription.notes, "workspace_id"),
    providerCustomerId: subscription.customer_id?.trim() || null,
    providerSubscriptionId: subscriptionId,
    catalogPlan: mapped.plan,
    interval: mapped.interval,
    status: input.status ?? mapRazorpayStatus(subscription.status),
    currency: "inr",
    periodStart: unixIso(subscription.current_start),
    periodEnd: unixIso(subscription.current_end),
    cancelAtPeriodEnd: ended ? false : input.cancelAtPeriodEnd,
    actorId: input.actorId,
  };
}

const RAZORPAY_EVENTS: Record<string, BillingStatus> = {
  "subscription.authenticated": "incomplete",
  "subscription.activated": "active",
  "subscription.charged": "active",
  "subscription.pending": "past_due",
  "subscription.halted": "past_due",
  "subscription.cancelled": "canceled",
  "subscription.completed": "canceled",
  "subscription.expired": "canceled",
};

export function razorpayEventSnapshot(body: unknown): BillingSnapshot | null {
  if (!body || typeof body !== "object") throw new BillingReject("Invalid Razorpay payload.", 400);
  const event = (body as { event?: unknown }).event;
  if (typeof event !== "string") throw new BillingReject("Invalid Razorpay payload.", 400);
  const mapped = RAZORPAY_EVENTS[event];
  if (!mapped) return null;
  const entity = (body as { payload?: { subscription?: { entity?: unknown } } }).payload?.subscription?.entity;
  const subscription = asSubscription(entity);
  if (!subscription) throw new BillingReject("Invalid Razorpay payload.", 400);
  return snapshotFromRazorpaySubscription(subscription, {
    status: mapped,
    cancelAtPeriodEnd: null,
    actorId: null,
  });
}

export async function createRazorpaySubscription(input: {
  workspaceId: string;
  plan: PaidPlanId;
  interval: BillingInterval;
}) {
  const created = await razorpayFetch("/v1/subscriptions", {
    method: "POST",
    body: {
      plan_id: priceId("razorpay", input.plan, input.interval),
      total_count: input.interval === "month" ? 120 : 10,
      customer_notify: 1,
      quantity: 1,
      notes: {
        workspace_id: input.workspaceId,
        plan: input.plan,
        interval: input.interval,
      },
    },
  });
  const subscription = asSubscription(created);
  const url = subscription?.short_url?.trim();
  if (!url) throw new Error("Razorpay did not return a checkout link.");
  return url;
}

export async function changeRazorpaySubscription(input: {
  subscriptionId: string;
  plan: PaidPlanId;
  interval: BillingInterval;
}) {
  const updated = await razorpayFetch(`/v1/subscriptions/${encodeURIComponent(input.subscriptionId)}`, {
    method: "PATCH",
    body: {
      plan_id: priceId("razorpay", input.plan, input.interval),
      schedule_change_at: "now",
    },
  });
  const subscription = asSubscription(updated);
  if (!subscription?.id) throw new Error("Razorpay did not return the updated subscription.");
  return subscription;
}

export async function cancelRazorpaySubscription(subscriptionId: string) {
  const canceled = await razorpayFetch(`/v1/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`, {
    method: "POST",
    body: { cancel_at_cycle_end: 1 },
  });
  const subscription = asSubscription(canceled);
  if (!subscription?.id) throw new Error("Razorpay did not return the canceled subscription.");
  return subscription;
}
