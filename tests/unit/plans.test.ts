import { describe, expect, it } from "vitest";
import {
  annualAmount,
  formatInr,
  formatUsd,
  PLANS,
  planFeatures,
} from "@/lib/billing/plans";

describe("plans", () => {
  it("charges ten months for a year", () => {
    expect(annualAmount(PLANS.starter.monthlyUsd)).toBe(190);
    expect(annualAmount(PLANS.pro.monthlyUsd)).toBe(490);
    expect(annualAmount(PLANS.agency.monthlyUsd)).toBe(990);
    expect(annualAmount(PLANS.starter.monthlyInr)).toBe(9990);
    expect(annualAmount(PLANS.pro.monthlyInr)).toBe(24990);
    expect(annualAmount(PLANS.agency.monthlyInr)).toBe(49990);
    expect(annualAmount(0)).toBe(0);
  });

  it("keeps the agreed caps", () => {
    expect(PLANS.free).toMatchObject({
      bots: 1,
      messagesPerMonth: 100,
      pages: 50,
      brandingRequired: true,
      leads: false,
    });
    expect(PLANS.starter.pages).toBe(500);
    expect(PLANS.pro).toMatchObject({
      bots: 3,
      messagesPerMonth: 5000,
      pages: 2000,
      whatsapp: true,
      webhooks: true,
    });
    expect(PLANS.agency).toMatchObject({
      bots: 15,
      messagesPerMonth: 20000,
      pages: 10000,
      whiteLabel: true,
    });
  });

  it("formats zero and grouped prices", () => {
    expect(formatUsd(0)).toBe("$0");
    expect(formatUsd(19)).toBe("$19");
    expect(formatInr(2499)).toBe("₹2,499");
  });

  it("lists white-label only on agency", () => {
    expect(planFeatures("agency").some((item) => item.includes("White-label"))).toBe(
      true,
    );
    expect(planFeatures("pro").some((item) => item.includes("White-label"))).toBe(
      false,
    );
    expect(planFeatures("free")).toContain("Does not expire");
  });
});
