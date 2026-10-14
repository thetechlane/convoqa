import { z } from "zod";
import type { BillingStatus } from "@/lib/billing/access";
import { planFromPriceId } from "@/lib/billing/catalog";
import { BillingReject } from "@/lib/billing/errors";
import type { BillingSnapshot } from "@/lib/billing/snapshot";

export type PaypalSubscription = {
  id?: string;
  plan_id?: string;
  custom_id?: string;
  status?: string;
  start_time?: string;
  subscriber?: { payer_id?: string };
  billing_info?: {
    next_billing_time?: string;
    last_payment?: { time?: string };
  };
};

export type PaypalDirective =
  | { type: "ignore" }
  | {
      type: "subscription";
      status: BillingStatus;
      cancelAtPeriodEnd: boolean | null;
      resource: unknown;
    }
  | { type: "sale"; subscriptionId: string }
  | { type: "payment_failed"; resource: unknown };

const SUBSCRIPTION_EVENTS: Record<string, BillingStatus | "updated"> = {
  "BILLING.SUBSCRIPTION.ACTIVATED": "active",
  "BILLING.SUBSCRIPTION.UPDATED": "updated",
  "BILLING.SUBSCRIPTION.CANCELLED": "canceled",
  "BILLING.SUBSCRIPTION.EXPIRED": "canceled",
  "BILLING.SUBSCRIPTION.SUSPENDED": "past_due",
};

export function paypalVerificationAccepted(body: unknown) {
  if (!body || typeof body !== "object") return false;
  return (body as { verification_status?: unknown }).verification_status === "SUCCESS";
}

export function mapPaypalStatus(status: string | undefined): BillingStatus {
  if (status === "ACTIVE") return "active";
  if (status === "SUSPENDED") return "past_due";
  if (status === "CANCELLED" || status === "EXPIRED") return "canceled";
  return "incomplete";
}

function asRecord(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

export function asPaypalSubscription(value: unknown): PaypalSubscription | null {
  const record = asRecord(value);
  if (!record) return null;
  return record as PaypalSubscription;
}

function stringField(record: Record<string, unknown> | null, key: string) {
  const value = record?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function workspaceHint(value: string | undefined) {
  const trimmed = value?.trim() ?? "";
  return z.uuid().safeParse(trimmed).success ? trimmed : null;
}

function isoOrNull(value: string | undefined) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

export function snapshotFromPaypalSubscription(
  subscription: PaypalSubscription,
  input: { status: BillingStatus; cancelAtPeriodEnd: boolean | null; actorId: string | null },
): BillingSnapshot {
  const subscriptionId = subscription.id?.trim();
  if (!subscriptionId) throw new BillingReject("The PayPal event has no subscription.", 400);
  const planId = subscription.plan_id?.trim() ?? "";
  const mapped = planId ? planFromPriceId("paypal", planId) : null;
  if (!mapped) throw new BillingReject("Unknown PayPal plan.", 500);
  const billing = subscription.billing_info;
  return {
    provider: "paypal",
    workspaceId: workspaceHint(subscription.custom_id),
    providerCustomerId: subscription.subscriber?.payer_id?.trim() || null,
    providerSubscriptionId: subscriptionId,
    catalogPlan: mapped.plan,
    interval: mapped.interval,
    status: input.status,
    currency: "usd",
    periodStart: isoOrNull(billing?.last_payment?.time) ?? isoOrNull(subscription.start_time),
    periodEnd: isoOrNull(billing?.next_billing_time),
    cancelAtPeriodEnd: input.cancelAtPeriodEnd,
    actorId: input.actorId,
  };
}

export function classifyPaypalEvent(body: unknown): PaypalDirective {
  const record = asRecord(body);
  if (!record) throw new BillingReject("Invalid PayPal payload.", 400);
  const eventType = stringField(record, "event_type");
  if (!eventType) throw new BillingReject("Invalid PayPal payload.", 400);
  const resource = record.resource;

  if (eventType === "PAYMENT.SALE.COMPLETED") {
    const sale = asRecord(resource);
    const subscriptionId = stringField(sale, "billing_agreement_id");
    if (!subscriptionId) throw new BillingReject("The PayPal payment has no subscription.", 400);
    return { type: "sale", subscriptionId };
  }

  if (eventType === "BILLING.SUBSCRIPTION.PAYMENT.FAILED") {
    if (!asPaypalSubscription(resource)?.id) {
      throw new BillingReject("The PayPal event has no subscription.", 400);
    }
    return { type: "payment_failed", resource };
  }

  const mapped = SUBSCRIPTION_EVENTS[eventType];
  if (!mapped) return { type: "ignore" };
  const subscription = asPaypalSubscription(resource);
  if (!subscription?.id) throw new BillingReject("The PayPal event has no subscription.", 400);

  if (mapped === "updated") {
    const status = mapPaypalStatus(subscription.status);
    if (status === "incomplete") return { type: "ignore" };
    return {
      type: "subscription",
      status,
      cancelAtPeriodEnd: status === "canceled" ? true : null,
      resource,
    };
  }

  return {
    type: "subscription",
    status: mapped,
    cancelAtPeriodEnd: mapped === "active" ? false : mapped === "canceled" ? true : null,
    resource,
  };
}

