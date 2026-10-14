import { applyBillingSnapshot } from "@/lib/billing/apply";
import { BillingReject } from "@/lib/billing/errors";
import {
  asPaypalSubscription,
  classifyPaypalEvent,
  snapshotFromPaypalSubscription,
} from "@/lib/billing/paypal-event";
import { readPaypalSubscription, verifyPaypalWebhook } from "@/lib/billing/paypal";
import type { BillingSnapshot } from "@/lib/billing/snapshot";
import { captureException } from "@/lib/observability/errors";
import { createAdminClient } from "@/lib/supabase/admin";

function headerText(request: Request, name: string) {
  const value = request.headers.get(name)?.trim() ?? "";
  return value || null;
}

async function rememberedPeriodEnd(snapshot: BillingSnapshot) {
  if (snapshot.status !== "canceled" || snapshot.periodEnd) return snapshot;
  const admin = createAdminClient();
  const existing = await admin
    .from("subscriptions")
    .select("current_period_end")
    .eq("provider", "paypal")
    .eq("provider_subscription_id", snapshot.providerSubscriptionId)
    .maybeSingle();
  if (existing.error) throw new Error(existing.error.message);
  if (!existing.data?.current_period_end) return snapshot;
  return { ...snapshot, periodEnd: existing.data.current_period_end };
}

export async function POST(request: Request) {
  const raw = await request.text();
  let body: unknown;
  try {
    body = JSON.parse(raw) as unknown;
  } catch {
    return new Response("Invalid PayPal payload.", { status: 400 });
  }

  const authAlgo = headerText(request, "paypal-auth-algo");
  const certUrl = headerText(request, "paypal-cert-url");
  const transmissionId = headerText(request, "paypal-transmission-id");
  const transmissionSig = headerText(request, "paypal-transmission-sig");
  const transmissionTime = headerText(request, "paypal-transmission-time");
  if (!authAlgo || !certUrl || !transmissionId || !transmissionSig || !transmissionTime) {
    return new Response("Invalid PayPal signature.", { status: 400 });
  }

  try {
    const verified = await verifyPaypalWebhook({
      event: body,
      authAlgo,
      certUrl,
      transmissionId,
      transmissionSig,
      transmissionTime,
    });
    if (!verified) return new Response("Invalid PayPal signature.", { status: 400 });

    const directive = classifyPaypalEvent(body);
    if (directive.type === "ignore") return Response.json({ received: true, ignored: true });

    let snapshot: BillingSnapshot;
    if (directive.type === "sale") {
      const subscription = await readPaypalSubscription(directive.subscriptionId);
      snapshot = snapshotFromPaypalSubscription(subscription, {
        status: "active",
        cancelAtPeriodEnd: null,
        actorId: null,
      });
    } else if (directive.type === "payment_failed") {
      const resource = asPaypalSubscription(directive.resource);
      const subscription = resource?.plan_id
        ? resource
        : await readPaypalSubscription(resource?.id ?? "");
      snapshot = snapshotFromPaypalSubscription(subscription, {
        status: "past_due",
        cancelAtPeriodEnd: null,
        actorId: null,
      });
    } else {
      const subscription = asPaypalSubscription(directive.resource);
      if (!subscription) throw new BillingReject("The PayPal event has no subscription.", 400);
      snapshot = snapshotFromPaypalSubscription(subscription, {
        status: directive.status,
        cancelAtPeriodEnd: directive.cancelAtPeriodEnd,
        actorId: null,
      });
    }

    snapshot = await rememberedPeriodEnd(snapshot);
    const result = await applyBillingSnapshot(createAdminClient(), snapshot);
    return Response.json({ received: true, ignored: result.ignored });
  } catch (error) {
    if (error instanceof BillingReject) {
      return new Response(error.message, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "";
    if (message.startsWith("Set ")) return new Response(message, { status: 500 });
    captureException(error, { action: "paypal-webhook" });
    return new Response("The billing update failed.", { status: 500 });
  }
}
