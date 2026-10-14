import type { PlanId } from "@/lib/billing/plans";

export type BillingProvider = "stripe" | "razorpay" | "paypal";
export type BillingInterval = "month" | "year";
export type PaidPlanId = Exclude<PlanId, "free">;

const PAID_PLANS = ["starter", "pro", "agency"] as const;
const INTERVALS = ["month", "year"] as const;

const PRICE_KEYS = {
  stripe: {
    starter: { month: "STRIPE_PRICE_STARTER_MONTH", year: "STRIPE_PRICE_STARTER_YEAR" },
    pro: { month: "STRIPE_PRICE_PRO_MONTH", year: "STRIPE_PRICE_PRO_YEAR" },
    agency: { month: "STRIPE_PRICE_AGENCY_MONTH", year: "STRIPE_PRICE_AGENCY_YEAR" },
  },
  razorpay: {
    starter: { month: "RAZORPAY_PLAN_STARTER_MONTH", year: "RAZORPAY_PLAN_STARTER_YEAR" },
    pro: { month: "RAZORPAY_PLAN_PRO_MONTH", year: "RAZORPAY_PLAN_PRO_YEAR" },
    agency: { month: "RAZORPAY_PLAN_AGENCY_MONTH", year: "RAZORPAY_PLAN_AGENCY_YEAR" },
  },
  paypal: {
    starter: { month: "PAYPAL_PLAN_STARTER_MONTH", year: "PAYPAL_PLAN_STARTER_YEAR" },
    pro: { month: "PAYPAL_PLAN_PRO_MONTH", year: "PAYPAL_PLAN_PRO_YEAR" },
    agency: { month: "PAYPAL_PLAN_AGENCY_MONTH", year: "PAYPAL_PLAN_AGENCY_YEAR" },
  },
} as const;

export function priceEnvKey(
  provider: BillingProvider,
  plan: PaidPlanId,
  interval: BillingInterval,
) {
  return PRICE_KEYS[provider][plan][interval];
}

/** Reads the price or plan id at call time so tests can set env per case. */
export function priceId(
  provider: BillingProvider,
  plan: PaidPlanId,
  interval: BillingInterval,
) {
  const key = priceEnvKey(provider, plan, interval);
  const value = process.env[key]?.trim();
  if (!value) throw new Error(`Set ${key}.`);
  return value;
}

/**
 * The provider price id is the authority for which plan a webhook grants.
 * Metadata is only a hint and is not used here.
 */
export function planFromPriceId(provider: BillingProvider, id: string) {
  const trimmed = id.trim();
  if (!trimmed) return null;
  for (const plan of PAID_PLANS) {
    for (const interval of INTERVALS) {
      const value = process.env[priceEnvKey(provider, plan, interval)]?.trim();
      if (value && value === trimmed) return { plan, interval };
    }
  }
  return null;
}

export function providerLabel(provider: "none" | BillingProvider) {
  if (provider === "stripe") return "Stripe";
  if (provider === "razorpay") return "Razorpay";
  if (provider === "paypal") return "PayPal";
  return "no provider";
}
