import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { accessPlan } from "@/lib/billing/access";
import { planFromPriceId, priceId, providerLabel } from "@/lib/billing/catalog";
import { defaultBillingCurrency, defaultBillingProvider } from "@/lib/billing/geo";
import {
  asPaypalSubscription,
  classifyPaypalEvent,
  paypalVerificationAccepted,
  snapshotFromPaypalSubscription,
} from "@/lib/billing/paypal-event";
import { verifyRazorpaySignature } from "@/lib/billing/razorpay-sign";

const NOW = new Date("2026-06-15T00:00:00.000Z");
const FUTURE = new Date("2026-07-01T00:00:00.000Z");
const PAST = new Date("2026-06-01T00:00:00.000Z");

const PRICE_KEYS = [
  "STRIPE_PRICE_STARTER_MONTH",
  "STRIPE_PRICE_STARTER_YEAR",
  "STRIPE_PRICE_PRO_MONTH",
  "STRIPE_PRICE_PRO_YEAR",
  "STRIPE_PRICE_AGENCY_MONTH",
  "STRIPE_PRICE_AGENCY_YEAR",
  "RAZORPAY_PLAN_STARTER_MONTH",
  "RAZORPAY_PLAN_STARTER_YEAR",
  "RAZORPAY_PLAN_PRO_MONTH",
  "RAZORPAY_PLAN_PRO_YEAR",
  "RAZORPAY_PLAN_AGENCY_MONTH",
  "RAZORPAY_PLAN_AGENCY_YEAR",
  "PAYPAL_PLAN_STARTER_MONTH",
  "PAYPAL_PLAN_STARTER_YEAR",
  "PAYPAL_PLAN_PRO_MONTH",
  "PAYPAL_PLAN_PRO_YEAR",
  "PAYPAL_PLAN_AGENCY_MONTH",
  "PAYPAL_PLAN_AGENCY_YEAR",
] as const;

const savedPrices = new Map<string, string | undefined>();

function rememberPrices() {
  for (const key of PRICE_KEYS) savedPrices.set(key, process.env[key]);
}

function restorePrices() {
  for (const key of PRICE_KEYS) {
    const value = savedPrices.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

describe("accessPlan", () => {
  it("keeps an active renewal that has not been canceled", () => {
    expect(
      accessPlan({
        status: "active",
        plan: "pro",
        cancelAtPeriodEnd: false,
        periodEnd: PAST,
        now: NOW,
      }),
    ).toBe("pro");
    expect(
      accessPlan({
        status: "active",
        plan: "pro",
        cancelAtPeriodEnd: false,
        periodEnd: NOW,
        now: NOW,
      }),
    ).toBe("pro");
  });

  it("keeps a canceling plan only until the period ends", () => {
    expect(
      accessPlan({
        status: "active",
        plan: "starter",
        cancelAtPeriodEnd: true,
        periodEnd: FUTURE,
        now: NOW,
      }),
    ).toBe("starter");
    expect(
      accessPlan({
        status: "active",
        plan: "starter",
        cancelAtPeriodEnd: true,
        periodEnd: PAST,
        now: NOW,
      }),
    ).toBe("free");
    expect(
      accessPlan({
        status: "active",
        plan: "starter",
        cancelAtPeriodEnd: true,
        periodEnd: null,
        now: NOW,
      }),
    ).toBe("starter");
  });

  it("keeps past_due until a known period end, including an unknown end", () => {
    expect(
      accessPlan({
        status: "past_due",
        plan: "agency",
        cancelAtPeriodEnd: false,
        periodEnd: FUTURE,
        now: NOW,
      }),
    ).toBe("agency");
    expect(
      accessPlan({
        status: "past_due",
        plan: "agency",
        cancelAtPeriodEnd: false,
        periodEnd: null,
        now: NOW,
      }),
    ).toBe("agency");
    expect(
      accessPlan({
        status: "past_due",
        plan: "agency",
        cancelAtPeriodEnd: false,
        periodEnd: PAST,
        now: NOW,
      }),
    ).toBe("free");
  });

  it("grants a canceled plan only while the period is still in the future", () => {
    expect(
      accessPlan({
        status: "canceled",
        plan: "pro",
        cancelAtPeriodEnd: false,
        periodEnd: FUTURE,
        now: NOW,
      }),
    ).toBe("pro");
    expect(
      accessPlan({
        status: "canceled",
        plan: "pro",
        cancelAtPeriodEnd: false,
        periodEnd: PAST,
        now: NOW,
      }),
    ).toBe("free");
    expect(
      accessPlan({
        status: "canceled",
        plan: "pro",
        cancelAtPeriodEnd: false,
        periodEnd: null,
        now: NOW,
      }),
    ).toBe("free");
  });

  it("does not grant incomplete or free", () => {
    expect(
      accessPlan({
        status: "incomplete",
        plan: "starter",
        cancelAtPeriodEnd: false,
        periodEnd: FUTURE,
        now: NOW,
      }),
    ).toBe("free");
    expect(
      accessPlan({
        status: "free",
        plan: "starter",
        cancelAtPeriodEnd: false,
        periodEnd: FUTURE,
        now: NOW,
      }),
    ).toBe("free");
    expect(
      accessPlan({
        status: "active",
        plan: "free",
        cancelAtPeriodEnd: false,
        periodEnd: FUTURE,
        now: NOW,
      }),
    ).toBe("free");
  });
});

describe("price catalog", () => {
  afterEach(() => {
    restorePrices();
  });

  it("round-trips a price id and rejects a blank env value", () => {
    rememberPrices();
    process.env.STRIPE_PRICE_PRO_YEAR = "price_pro_year";
    process.env.RAZORPAY_PLAN_STARTER_MONTH = "plan_starter_month";
    expect(priceId("stripe", "pro", "year")).toBe("price_pro_year");
    expect(planFromPriceId("stripe", "price_pro_year")).toEqual({
      plan: "pro",
      interval: "year",
    });
    expect(planFromPriceId("razorpay", "plan_starter_month")).toEqual({
      plan: "starter",
      interval: "month",
    });
    expect(planFromPriceId("stripe", "plan_starter_month")).toBeNull();
    expect(planFromPriceId("stripe", "price_missing")).toBeNull();

    process.env.STRIPE_PRICE_AGENCY_MONTH = "  ";
    expect(() => priceId("stripe", "agency", "month")).toThrow(
      "Set STRIPE_PRICE_AGENCY_MONTH.",
    );

    process.env.PAYPAL_PLAN_PRO_MONTH = "P-pro-month";
    expect(planFromPriceId("paypal", "P-pro-month")).toEqual({ plan: "pro", interval: "month" });
    expect(planFromPriceId("paypal", "price_pro_year")).toBeNull();
    process.env.PAYPAL_PLAN_AGENCY_YEAR = " ";
    expect(() => priceId("paypal", "agency", "year")).toThrow("Set PAYPAL_PLAN_AGENCY_YEAR.");
    expect(providerLabel("paypal")).toBe("PayPal");
  });
});

describe("paypal events", () => {
  afterEach(() => {
    restorePrices();
  });

  it("accepts only a SUCCESS verification and ignores an unapproved revision", () => {
    expect(paypalVerificationAccepted({ verification_status: "SUCCESS" })).toBe(true);
    expect(paypalVerificationAccepted({ verification_status: "FAILURE" })).toBe(false);
    expect(paypalVerificationAccepted(null)).toBe(false);
    expect(
      classifyPaypalEvent({
        event_type: "BILLING.SUBSCRIPTION.UPDATED",
        resource: { id: "I-1", status: "APPROVAL_PENDING", plan_id: "P-1" },
      }),
    ).toEqual({ type: "ignore" });
  });

  it("maps an activated subscription from the plan id", () => {
    rememberPrices();
    process.env.PAYPAL_PLAN_STARTER_MONTH = "P-starter-month";
    const directive = classifyPaypalEvent({
      event_type: "BILLING.SUBSCRIPTION.ACTIVATED",
      resource: {
        id: "I-42",
        plan_id: "P-starter-month",
        custom_id: "11111111-1111-4111-8111-111111111111",
        status: "ACTIVE",
        subscriber: { payer_id: "PAYER" },
        billing_info: { next_billing_time: "2026-07-01T00:00:00.000Z" },
      },
    });
    expect(directive.type).toBe("subscription");
    if (directive.type !== "subscription") return;
    const resource = asPaypalSubscription(directive.resource);
    if (!resource) throw new Error("Missing PayPal subscription.");
    const snapshot = snapshotFromPaypalSubscription(resource, {
      status: directive.status,
      cancelAtPeriodEnd: directive.cancelAtPeriodEnd,
      actorId: null,
    });
    expect(snapshot).toMatchObject({
      provider: "paypal",
      catalogPlan: "starter",
      interval: "month",
      status: "active",
      currency: "usd",
      cancelAtPeriodEnd: false,
      providerCustomerId: "PAYER",
      periodEnd: "2026-07-01T00:00:00.000Z",
    });
    expect(
      classifyPaypalEvent({
        event_type: "PAYMENT.SALE.COMPLETED",
        resource: { billing_agreement_id: "I-42" },
      }),
    ).toEqual({ type: "sale", subscriptionId: "I-42" });
  });
});

describe("billing geo", () => {
  it("defaults India to INR and everyone else to USD", () => {
    expect(defaultBillingCurrency("IN")).toBe("inr");
    expect(defaultBillingCurrency("in")).toBe("inr");
    expect(defaultBillingCurrency("US")).toBe("usd");
    expect(defaultBillingCurrency(null)).toBe("usd");
    expect(defaultBillingProvider("IN")).toBe("razorpay");
    expect(defaultBillingProvider(null)).toBe("stripe");
  });
});

describe("razorpay signature", () => {
  it("accepts the body hmac and rejects a mismatch or a different length", () => {
    const body = '{"event":"subscription.activated"}';
    const secret = "whsec_test";
    const signature = createHmac("sha256", secret).update(body).digest("hex");
    expect(verifyRazorpaySignature(body, signature, secret)).toBe(true);
    const flipped = `${signature.slice(0, -1)}${signature.endsWith("0") ? "1" : "0"}`;
    expect(verifyRazorpaySignature(body, flipped, secret)).toBe(false);
    expect(verifyRazorpaySignature(body, "ab", secret)).toBe(false);
    expect(verifyRazorpaySignature(body, null, secret)).toBe(false);
    expect(verifyRazorpaySignature(body, signature, "")).toBe(false);
  });
});
