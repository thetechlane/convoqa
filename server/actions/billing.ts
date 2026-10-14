"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { resolveAppUrl } from "@/lib/auth/paths";
import { applyBillingSnapshot } from "@/lib/billing/apply";
import { isPlanId } from "@/lib/billing/plans";
import { providerLabel, type BillingProvider, type PaidPlanId } from "@/lib/billing/catalog";
import { BillingReject } from "@/lib/billing/errors";
import {
  cancelPaypalSubscription,
  createPaypalSubscription,
  paypalPeriodEnd,
  readPaypalSubscription,
  revisePaypalSubscription,
} from "@/lib/billing/paypal";
import { snapshotFromPaypalSubscription } from "@/lib/billing/paypal-event";
import {
  cancelRazorpaySubscription,
  changeRazorpaySubscription,
  createRazorpaySubscription,
  mapRazorpayStatus,
  snapshotFromRazorpaySubscription,
} from "@/lib/billing/razorpay";
import {
  cancelStripeSubscription,
  changeStripeSubscription,
  createStripeCheckout,
  createStripePortal,
  resumeStripeSubscription,
  snapshotFromStripeSubscription,
  stripeErrorMessage,
} from "@/lib/billing/stripe";
import { captureException } from "@/lib/observability/errors";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSchemaMissing, SCHEMA_MISSING_MESSAGE } from "@/lib/supabase/errors";
import { createClient } from "@/lib/supabase/server";
import { requireWorkspace } from "@/lib/workspace/queries";

export type BillingFormState = {
  error?: string;
  message?: string;
};

const checkoutSchema = z.object({
  plan: z.enum(["starter", "pro", "agency"]),
  interval: z.enum(["month", "year"]),
  provider: z.enum(["stripe", "paypal", "razorpay"]),
});

type CheckoutProvider = BillingProvider;

type SubscriptionPick = {
  provider: "none" | CheckoutProvider;
  provider_customer_id: string | null;
  provider_subscription_id: string | null;
  plan: "free" | "starter" | "pro" | "agency";
  billing_interval: "none" | "month" | "year";
  status: "free" | "active" | "past_due" | "canceled" | "incomplete";
  current_period_start: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
};

function refreshBilling() {
  revalidatePath("/settings/billing");
  revalidatePath("/", "layout");
}

function failure(error: unknown, fallback: string) {
  if (error instanceof BillingReject) return error.message;
  if (error instanceof Error) {
    const message = error.message;
    if (
      message.startsWith("Set ") ||
      message.startsWith("Razorpay ") ||
      message.startsWith("PayPal ") ||
      message.startsWith("Cancel the current") ||
      message.startsWith("This is already") ||
      message.startsWith("This plan stays") ||
      message.startsWith("Stripe did not") ||
      message.startsWith("The Stripe subscription")
    ) {
      return message;
    }
  }
  const stripeMessage = stripeErrorMessage(error);
  if (stripeMessage) return stripeMessage;
  captureException(error, { action: "billing" });
  return fallback;
}

function periodStillOpen(periodEnd: string | null) {
  if (!periodEnd) return false;
  const date = new Date(periodEnd);
  return !Number.isNaN(date.getTime()) && date.getTime() > Date.now();
}

async function loadSubscription(workspaceId: string) {
  const supabase = await createClient();
  const loaded = await supabase
    .from("subscriptions")
    .select(
      "provider, provider_customer_id, provider_subscription_id, plan, billing_interval, status, current_period_start, current_period_end, cancel_at_period_end",
    )
    .eq("workspace_id", workspaceId)
    .maybeSingle();
  if (loaded.error) {
    if (isSchemaMissing(loaded.error)) return { error: SCHEMA_MISSING_MESSAGE as string };
    captureException(loaded.error, { action: "load-subscription" });
    return { error: "Could not load the subscription." };
  }
  return { subscription: loaded.data as SubscriptionPick | null };
}

async function recordStripe(
  subscription: Awaited<ReturnType<typeof changeStripeSubscription>>,
  workspaceId: string,
  actorId: string,
) {
  await applyBillingSnapshot(
    createAdminClient(),
    snapshotFromStripeSubscription(subscription, { workspaceId, actorId }),
  );
}

function paidPlan(plan: SubscriptionPick["plan"]): PaidPlanId | null {
  if (!isPlanId(plan) || plan === "free") return null;
  return plan;
}

async function cancelPaypalAtPeriodEnd(
  subscription: SubscriptionPick,
  workspaceId: string,
  actorId: string,
) {
  const subscriptionId = subscription.provider_subscription_id;
  if (!subscriptionId) throw new Error("There is no paid plan to cancel.");
  const remote = await readPaypalSubscription(subscriptionId);
  const periodEnd = paypalPeriodEnd(remote) ?? subscription.current_period_end;
  const storedPlan = paidPlan(subscription.plan);
  let snapshot;
  try {
    snapshot = snapshotFromPaypalSubscription(remote, {
      status: "canceled",
      cancelAtPeriodEnd: true,
      actorId,
    });
  } catch (error) {
    if (!storedPlan) throw error;
    snapshot = {
      provider: "paypal" as const,
      workspaceId,
      providerCustomerId: remote.subscriber?.payer_id?.trim() || subscription.provider_customer_id,
      providerSubscriptionId: subscriptionId,
      catalogPlan: storedPlan,
      interval: subscription.billing_interval === "year" ? ("year" as const) : ("month" as const),
      status: "canceled" as const,
      currency: "usd" as const,
      periodStart: subscription.current_period_start,
      periodEnd,
      cancelAtPeriodEnd: true,
      actorId,
    };
  }
  await cancelPaypalSubscription(subscriptionId);
  await applyBillingSnapshot(createAdminClient(), {
    ...snapshot,
    workspaceId: snapshot.workspaceId ?? workspaceId,
    status: "canceled",
    cancelAtPeriodEnd: true,
    periodEnd: periodEnd ?? snapshot.periodEnd,
    actorId,
  });
}

async function recordRazorpay(
  subscription: Awaited<ReturnType<typeof changeRazorpaySubscription>>,
  actorId: string,
  cancelAtPeriodEnd: boolean | null,
  status?: "active" | "canceled",
) {
  await applyBillingSnapshot(
    createAdminClient(),
    snapshotFromRazorpaySubscription(subscription, { actorId, cancelAtPeriodEnd, status }),
  );
}

export async function startCheckout(
  _state: BillingFormState,
  formData: FormData,
): Promise<BillingFormState> {
  const { user, active } = await requireWorkspace();
  if (active.role !== "owner") return { error: "Only an owner can change the plan." };

  const parsed = checkoutSchema.safeParse({
    plan: formData.get("plan"),
    interval: formData.get("interval"),
    provider: formData.get("provider"),
  });
  if (!parsed.success) return { error: "Choose a plan, a billing interval, and a payment provider." };

  const loaded = await loadSubscription(active.workspaceId);
  if ("error" in loaded) return { error: loaded.error };
  const subscription = loaded.subscription;
  const provider = parsed.data.provider;
  const plan = parsed.data.plan;
  const interval = parsed.data.interval;
  const live = subscription?.status === "active" || subscription?.status === "past_due";
  const tail =
    subscription?.status === "canceled" && periodStillOpen(subscription.current_period_end);
  const occupied = Boolean(subscription?.provider_subscription_id) && (live || tail);

  if (occupied && subscription && subscription.provider !== "none" && subscription.provider !== provider) {
    return {
      error: `Cancel the current plan before switching provider. Billing is through ${providerLabel(subscription.provider)}.`,
    };
  }
  if (tail) {
    return { error: "This plan stays active until the period ends. You can choose a new plan after that." };
  }
  if (subscription?.status === "incomplete" && subscription.provider_subscription_id) {
    if (subscription.provider !== "none" && subscription.provider !== provider) {
      return {
        error: `Cancel the current plan before switching provider. Billing is through ${providerLabel(subscription.provider)}.`,
      };
    }
    return { error: "A checkout is already in progress. Finish it before starting another." };
  }

  const same =
    subscription?.plan === plan &&
    subscription.billing_interval === interval &&
    subscription.provider === provider;

  if (live && subscription?.provider_subscription_id && same) {
    if (subscription.cancel_at_period_end) {
      return resumeInside(active.workspaceId, user.id, subscription);
    }
    return { error: "This is already the current plan." };
  }

  const headerStore = await headers();
  const origin = resolveAppUrl(process.env.NEXT_PUBLIC_APP_URL, headerStore.get("origin"));

  if (live && subscription?.provider_subscription_id && subscription.provider === provider) {
    let approvalUrl: string | null = null;
    try {
      if (provider === "stripe") {
        const updated = await changeStripeSubscription({
          subscriptionId: subscription.provider_subscription_id,
          workspaceId: active.workspaceId,
          plan,
          interval,
        });
        await recordStripe(updated, active.workspaceId, user.id);
      } else if (provider === "razorpay") {
        const updated = await changeRazorpaySubscription({
          subscriptionId: subscription.provider_subscription_id,
          plan,
          interval,
        });
        await recordRazorpay(updated, user.id, null);
      } else {
        approvalUrl = await revisePaypalSubscription({
          subscriptionId: subscription.provider_subscription_id,
          plan,
          interval,
          origin,
        });
      }
    } catch (error) {
      return { error: failure(error, "Could not change the plan.") };
    }
    if (approvalUrl) redirect(approvalUrl);
    refreshBilling();
    return { message: "The plan was updated." };
  }

  let url: string;
  try {
    if (provider === "stripe") {
      url = await createStripeCheckout({
        workspaceId: active.workspaceId,
        plan,
        interval,
        origin,
        customerId: subscription?.provider === "stripe" ? subscription.provider_customer_id : null,
        email: user.email,
      });
    } else if (provider === "paypal") {
      url = await createPaypalSubscription({
        workspaceId: active.workspaceId,
        plan,
        interval,
        origin,
      });
    } else {
      url = await createRazorpaySubscription({
        workspaceId: active.workspaceId,
        plan,
        interval,
      });
    }
  } catch (error) {
    return { error: failure(error, "Could not start checkout.") };
  }
  redirect(url);
}

async function resumeInside(
  workspaceId: string,
  actorId: string,
  subscription: SubscriptionPick,
): Promise<BillingFormState> {
  if (subscription.provider === "razorpay") {
    return { error: "Razorpay cannot undo a cancel. This plan stays active until the period ends." };
  }
  if (subscription.provider === "paypal") {
    return { error: "PayPal cannot undo a cancel. This plan stays active until the period ends." };
  }
  if (subscription.provider !== "stripe" || !subscription.provider_subscription_id) {
    return { error: "This plan is not scheduled to cancel." };
  }
  try {
    const updated = await resumeStripeSubscription(subscription.provider_subscription_id);
    await recordStripe(updated, workspaceId, actorId);
  } catch (error) {
    return { error: failure(error, "Could not keep this plan.") };
  }
  refreshBilling();
  return { message: "The cancel was removed. This plan stays active." };
}

export async function resumePlan(): Promise<BillingFormState> {
  const { user, active } = await requireWorkspace();
  if (active.role !== "owner") return { error: "Only an owner can change the plan." };
  const loaded = await loadSubscription(active.workspaceId);
  if ("error" in loaded) return { error: loaded.error };
  const subscription = loaded.subscription;
  const live = subscription?.status === "active" || subscription?.status === "past_due";
  if (!subscription || !live || !subscription.cancel_at_period_end || !subscription.provider_subscription_id) {
    return { error: "This plan is not scheduled to cancel." };
  }
  return resumeInside(active.workspaceId, user.id, subscription);
}

export async function cancelPlan(): Promise<BillingFormState> {
  const { user, active } = await requireWorkspace();
  if (active.role !== "owner") return { error: "Only an owner can change the plan." };
  const loaded = await loadSubscription(active.workspaceId);
  if ("error" in loaded) return { error: loaded.error };
  const subscription = loaded.subscription;
  const live = subscription?.status === "active" || subscription?.status === "past_due";
  if (!subscription || !live || subscription.plan === "free" || !subscription.provider_subscription_id) {
    return { error: "There is no paid plan to cancel." };
  }
  if (subscription.cancel_at_period_end) {
    return { message: "This plan already cancels at the end of the period." };
  }

  try {
    if (subscription.provider === "stripe") {
      const updated = await cancelStripeSubscription(subscription.provider_subscription_id);
      await recordStripe(updated, active.workspaceId, user.id);
    } else if (subscription.provider === "razorpay") {
      const updated = await cancelRazorpaySubscription(subscription.provider_subscription_id);
      const status = mapRazorpayStatus(updated.status) === "canceled" ? "canceled" : "active";
      await recordRazorpay(updated, user.id, true, status);
    } else if (subscription.provider === "paypal") {
      await cancelPaypalAtPeriodEnd(subscription, active.workspaceId, user.id);
    } else {
      return { error: "There is no paid plan to cancel." };
    }
  } catch (error) {
    return { error: failure(error, "Could not cancel the plan.") };
  }
  refreshBilling();
  return { message: "The plan will cancel at the end of the current period. Your data stays." };
}

export async function openBillingPortal(): Promise<BillingFormState> {
  const { active } = await requireWorkspace();
  if (active.role !== "owner") return { error: "Only an owner can change the plan." };
  const loaded = await loadSubscription(active.workspaceId);
  if ("error" in loaded) return { error: loaded.error };
  const subscription = loaded.subscription;
  if (subscription?.provider !== "stripe" || !subscription.provider_customer_id) {
    return { error: "Payment details can be managed after a Stripe checkout." };
  }
  const headerStore = await headers();
  const origin = resolveAppUrl(process.env.NEXT_PUBLIC_APP_URL, headerStore.get("origin"));
  let url: string;
  try {
    url = await createStripePortal(subscription.provider_customer_id, origin);
  } catch (error) {
    return { error: failure(error, "Could not open the payment page.") };
  }
  redirect(url);
}
