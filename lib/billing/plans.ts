export const PLAN_ORDER = ["free", "starter", "pro", "agency"] as const;

export type PlanId = (typeof PLAN_ORDER)[number];

export type Plan = {
  id: PlanId;
  name: string;
  monthlyUsd: number;
  monthlyInr: number;
  bots: number;
  messagesPerMonth: number;
  pages: number;
  brandingRequired: boolean;
  leads: boolean;
  whatsapp: boolean;
  webhooks: boolean;
  whiteLabel: boolean;
  expires: boolean;
};

/**
 * Annual price is 10 months: two months free.
 * The same numbers are enforced in supabase/migrations/0001_init.sql (plan_caps).
 * Agency pages are 10,000 because the spec did not set a page cap.
 */
export const PLANS: Record<PlanId, Plan> = {
  free: {
    id: "free",
    name: "Free",
    monthlyUsd: 0,
    monthlyInr: 0,
    bots: 1,
    messagesPerMonth: 100,
    pages: 50,
    brandingRequired: true,
    leads: false,
    whatsapp: false,
    webhooks: false,
    whiteLabel: false,
    expires: false,
  },
  starter: {
    id: "starter",
    name: "Starter",
    monthlyUsd: 19,
    monthlyInr: 999,
    bots: 1,
    messagesPerMonth: 1500,
    pages: 500,
    brandingRequired: false,
    leads: true,
    whatsapp: false,
    webhooks: false,
    whiteLabel: false,
    expires: true,
  },
  pro: {
    id: "pro",
    name: "Pro",
    monthlyUsd: 49,
    monthlyInr: 2499,
    bots: 3,
    messagesPerMonth: 5000,
    pages: 2000,
    brandingRequired: false,
    leads: true,
    whatsapp: true,
    webhooks: true,
    whiteLabel: false,
    expires: true,
  },
  agency: {
    id: "agency",
    name: "Agency",
    monthlyUsd: 99,
    monthlyInr: 4999,
    bots: 15,
    messagesPerMonth: 20000,
    pages: 10000,
    brandingRequired: false,
    leads: true,
    whatsapp: true,
    webhooks: true,
    whiteLabel: true,
    expires: true,
  },
};

export function isPlanId(value: string): value is PlanId {
  return PLAN_ORDER.includes(value as PlanId);
}

export function annualAmount(monthly: number) {
  return monthly * 10;
}

export function formatUsd(amount: number) {
  return amount === 0 ? "$0" : `$${amount}`;
}

export function formatInr(amount: number) {
  const formatted = amount.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `₹${formatted}`;
}

export function planFeatures(planId: PlanId) {
  const plan = PLANS[planId];
  const features = [
    `${plan.bots} ${plan.bots === 1 ? "bot" : "bots"}`,
    `${plan.messagesPerMonth.toLocaleString("en-US")} messages each month`,
    `${plan.pages.toLocaleString("en-US")} indexed pages`,
    plan.brandingRequired
      ? "Powered by Convoqa badge"
      : "Badge can be removed",
  ];
  if (plan.leads) features.push("Lead capture");
  if (plan.whatsapp) features.push("WhatsApp");
  if (plan.webhooks) features.push("Lead webhooks");
  if (plan.whiteLabel) features.push("White-label logo and widget host");
  if (!plan.expires) features.push("Does not expire");
  return features;
}
