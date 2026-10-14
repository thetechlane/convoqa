import { applyBillingSnapshot } from "@/lib/billing/apply";
import { BillingReject } from "@/lib/billing/errors";
import { constructStripeEvent, stripeEventSnapshot } from "@/lib/billing/stripe";
import { captureException } from "@/lib/observability/errors";
import { createAdminClient } from "@/lib/supabase/admin";

function reject(error: unknown) {
  if (error instanceof BillingReject) {
    return new Response(error.message, { status: error.status });
  }
  const message = error instanceof Error ? error.message : "";
  if (message.startsWith("Set ")) return new Response(message, { status: 500 });
  return null;
}

export async function POST(request: Request) {
  const raw = await request.text();
  let event;
  try {
    event = constructStripeEvent(raw, request.headers.get("stripe-signature"));
  } catch (error) {
    const response = reject(error);
    if (response) return response;
    captureException(error, { action: "stripe-webhook" });
    return new Response("Invalid Stripe signature.", { status: 400 });
  }

  try {
    const snapshot = await stripeEventSnapshot(event);
    if (!snapshot) return Response.json({ received: true, ignored: true });
    const result = await applyBillingSnapshot(createAdminClient(), snapshot);
    return Response.json({ received: true, ignored: result.ignored });
  } catch (error) {
    const response = reject(error);
    if (response) return response;
    captureException(error, { action: "stripe-webhook" });
    return new Response("The billing update failed.", { status: 500 });
  }
}
