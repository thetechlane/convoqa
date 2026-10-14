import { applyBillingSnapshot } from "@/lib/billing/apply";
import { BillingReject } from "@/lib/billing/errors";
import { razorpayEventSnapshot } from "@/lib/billing/razorpay";
import { verifyRazorpaySignature } from "@/lib/billing/razorpay-sign";
import { captureException } from "@/lib/observability/errors";
import { createAdminClient } from "@/lib/supabase/admin";

export async function POST(request: Request) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim();
  if (!secret) return new Response("Set RAZORPAY_WEBHOOK_SECRET.", { status: 500 });

  const raw = await request.text();
  if (!verifyRazorpaySignature(raw, request.headers.get("x-razorpay-signature"), secret)) {
    return new Response("Invalid Razorpay signature.", { status: 400 });
  }

  let body: unknown;
  try {
    body = JSON.parse(raw) as unknown;
  } catch {
    return new Response("Invalid Razorpay payload.", { status: 400 });
  }

  try {
    const snapshot = razorpayEventSnapshot(body);
    if (!snapshot) return Response.json({ received: true, ignored: true });
    const result = await applyBillingSnapshot(createAdminClient(), snapshot);
    return Response.json({ received: true, ignored: result.ignored });
  } catch (error) {
    if (error instanceof BillingReject) {
      return new Response(error.message, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "";
    if (message.startsWith("Set ")) return new Response(message, { status: 500 });
    captureException(error, { action: "razorpay-webhook" });
    return new Response("The billing update failed.", { status: 500 });
  }
}
