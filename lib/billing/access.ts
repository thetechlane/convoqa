import type { PlanId } from "@/lib/billing/plans";

export const BILLING_STATUSES = ["free", "active", "past_due", "canceled", "incomplete"] as const;

export type BillingStatus = (typeof BILLING_STATUSES)[number];

export type AccessInput = {
  status: BillingStatus;
  plan: PlanId;
  cancelAtPeriodEnd: boolean;
  periodEnd: Date | null;
  now?: Date;
};

function periodEnded(periodEnd: Date | null, now: Date) {
  return periodEnd !== null && periodEnd.getTime() <= now.getTime();
}

/**
 * Paid access follows the subscription period.
 * An active renewal that is not canceling stays paid when the period end is
 * slightly late. past_due with an unknown end stays paid. incomplete does not.
 */
export function accessPlan(input: AccessInput): PlanId {
  if (input.plan === "free") return "free";
  if (input.status === "free" || input.status === "incomplete") return "free";

  const now = input.now ?? new Date();
  const ended = periodEnded(input.periodEnd, now);

  if (input.status === "active") {
    if (input.cancelAtPeriodEnd && ended) return "free";
    return input.plan;
  }

  if (input.status === "past_due") {
    if (!ended) return input.plan;
    return "free";
  }

  if (input.status === "canceled") {
    if (input.periodEnd !== null && !ended) return input.plan;
    return "free";
  }

  return "free";
}
