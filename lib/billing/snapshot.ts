import type { BillingStatus } from "@/lib/billing/access";
import type { BillingInterval, BillingProvider, PaidPlanId } from "@/lib/billing/catalog";

/** Absolute subscription state from a provider. Webhooks may be replayed. */
export type BillingSnapshot = {
  provider: BillingProvider;
  workspaceId: string | null;
  providerCustomerId: string | null;
  providerSubscriptionId: string;
  catalogPlan: PaidPlanId;
  interval: BillingInterval;
  status: BillingStatus;
  currency: "usd" | "inr";
  periodStart: string | null;
  periodEnd: string | null;
  /** Null keeps the flag already stored for this subscription. */
  cancelAtPeriodEnd: boolean | null;
  actorId: string | null;
};
