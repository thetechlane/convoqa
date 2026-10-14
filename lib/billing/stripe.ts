import "server-only";
import Stripe from "stripe";
import { planFromPriceId, priceId, type BillingInterval, type PaidPlanId } from "@/lib/billing/catalog";
import { BillingReject } from "@/lib/billing/errors";
import type { BillingSnapshot } from "@/lib/billing/snapshot";
import type { BillingStatus } from "@/lib/billing/access";

export function stripeClient() {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) throw new Error("Set STRIPE_SECRET_KEY.");
  return new Stripe(key);
}

function webhookSecret() {
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!secret) throw new Error("Set STRIPE_WEBHOOK_SECRET.");
  return secret;
}

export function constructStripeEvent(rawBody: string, signature: string | null) {
  if (!signature) throw new BillingReject("Invalid Stripe signature.", 400);
  return stripeClient().webhooks.constructEvent(rawBody, signature, webhookSecret());
}

function unixIso(value: number | null | undefined) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  return new Date(value * 1000).toISOString();
}

function periodOf(subscription: Stripe.Subscription) {
  const item = subscription.items.data[0];
  const legacy = subscription as Stripe.Subscription & {
    current_period_start?: number;
    current_period_end?: number;
  };
  return {
    start: unixIso(item?.current_period_start ?? legacy.current_period_start),
    end: unixIso(item?.current_period_end ?? legacy.current_period_end),
  };
}

export function mapStripeStatus(status: string): BillingStatus {
  if (status === "active" || status === "trialing") return "active";
  if (status === "past_due" || status === "unpaid" || status === "paused") return "past_due";
  if (status === "canceled" || status === "incomplete_expired") return "canceled";
  return "incomplete";
}

function customerId(customer: Stripe.Subscription["customer"]) {
  return typeof customer === "string" ? customer : customer.id;
}

export function snapshotFromStripeSubscription(
  subscription: Stripe.Subscription,
  input: {
    workspaceId: string | null;
    status?: BillingStatus;
    cancelAtPeriodEnd?: boolean;
    actorId: string | null;
  },
): BillingSnapshot {
  const price = subscription.items.data[0]?.price;
  const id = typeof price === "string" ? price : price?.id;
  const mapped = id ? planFromPriceId("stripe", id) : null;
  if (!mapped) throw new BillingReject("Unknown Stripe price.", 500);
  const period = periodOf(subscription);
  return {
    provider: "stripe",
    workspaceId: input.workspaceId || subscription.metadata.workspaceId || null,
    providerCustomerId: customerId(subscription.customer),
    providerSubscriptionId: subscription.id,
    catalogPlan: mapped.plan,
    interval: mapped.interval,
    status: input.status ?? mapStripeStatus(subscription.status),
    currency: "usd",
    periodStart: period.start,
    periodEnd: period.end,
    cancelAtPeriodEnd: input.cancelAtPeriodEnd ?? subscription.cancel_at_period_end,
    actorId: input.actorId,
  };
}

function invoiceSubscriptionId(invoice: Stripe.Invoice) {
  const subscription = invoice.parent?.subscription_details?.subscription;
  if (!subscription) return null;
  return typeof subscription === "string" ? subscription : subscription.id;
}

export async function stripeEventSnapshot(event: Stripe.Event): Promise<BillingSnapshot | null> {
  const stripe = stripeClient();
  if (event.type === "checkout.session.completed") {
    const session = event.data.object;
    if (session.mode !== "subscription") return null;
    const subscriptionId = typeof session.subscription === "string"
      ? session.subscription
      : session.subscription?.id;
    if (!subscriptionId) throw new BillingReject("The checkout session has no subscription.", 500);
    const subscription = await stripe.subscriptions.retrieve(subscriptionId);
    const workspaceId = session.metadata?.workspaceId || session.client_reference_id || null;
    return snapshotFromStripeSubscription(subscription, { workspaceId, actorId: null });
  }

  if (event.type === "customer.subscription.updated" || event.type === "customer.subscription.deleted") {
    const subscription = event.data.object;
    return snapshotFromStripeSubscription(subscription, {
      workspaceId: subscription.metadata.workspaceId || null,
      status: event.type === "customer.subscription.deleted" ? "canceled" : undefined,
      actorId: null,
    });
  }

  if (event.type === "invoice.payment_failed" || event.type === "invoice.paid") {
    const subscriptionId = invoiceSubscriptionId(event.data.object);
    if (!subscriptionId) return null;
    const subscription = await stripe.subscriptions.retrieve(subscriptionId);
    const mapped = mapStripeStatus(subscription.status);
    const status: BillingStatus = event.type === "invoice.payment_failed"
      ? mapped === "active" || mapped === "past_due" ? "past_due" : mapped
      : mapped === "canceled" ? "canceled" : "active";
    return snapshotFromStripeSubscription(subscription, {
      workspaceId: subscription.metadata.workspaceId || null,
      status,
      actorId: null,
    });
  }

  return null;
}

export async function createStripeCheckout(input: {
  workspaceId: string;
  plan: PaidPlanId;
  interval: BillingInterval;
  origin: string;
  customerId: string | null;
  email: string | null;
}) {
  const stripe = stripeClient();
  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    client_reference_id: input.workspaceId,
    line_items: [{ price: priceId("stripe", input.plan, input.interval), quantity: 1 }],
    success_url: `${input.origin}/settings/billing?checkout=return`,
    cancel_url: `${input.origin}/settings/billing?checkout=cancelled`,
    metadata: {
      workspaceId: input.workspaceId,
      plan: input.plan,
      interval: input.interval,
    },
    subscription_data: {
      metadata: {
        workspaceId: input.workspaceId,
        plan: input.plan,
        interval: input.interval,
      },
    },
    ...(input.customerId
      ? { customer: input.customerId }
      : input.email
        ? { customer_email: input.email }
        : {}),
  });
  if (!session.url) throw new Error("Stripe did not return a checkout link.");
  return session.url;
}

export async function changeStripeSubscription(input: {
  subscriptionId: string;
  workspaceId: string;
  plan: PaidPlanId;
  interval: BillingInterval;
}) {
  const stripe = stripeClient();
  const current = await stripe.subscriptions.retrieve(input.subscriptionId);
  const itemId = current.items.data[0]?.id;
  if (!itemId) throw new Error("The Stripe subscription has no item to update.");
  return stripe.subscriptions.update(input.subscriptionId, {
    cancel_at_period_end: false,
    proration_behavior: "create_prorations",
    items: [{ id: itemId, price: priceId("stripe", input.plan, input.interval) }],
    metadata: {
      workspaceId: input.workspaceId,
      plan: input.plan,
      interval: input.interval,
    },
  });
}

export async function cancelStripeSubscription(subscriptionId: string) {
  return stripeClient().subscriptions.update(subscriptionId, { cancel_at_period_end: true });
}

export async function resumeStripeSubscription(subscriptionId: string) {
  return stripeClient().subscriptions.update(subscriptionId, { cancel_at_period_end: false });
}

export async function createStripePortal(customerId: string, origin: string) {
  const session = await stripeClient().billingPortal.sessions.create({
    customer: customerId,
    return_url: `${origin}/settings/billing`,
  });
  if (!session.url) throw new Error("Stripe did not return a billing portal link.");
  return session.url;
}

export function stripeErrorMessage(error: unknown) {
  if (error instanceof Stripe.errors.StripeError) return error.message.slice(0, 300);
  return null;
}
