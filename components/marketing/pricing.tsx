"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  annualAmount,
  formatInr,
  formatUsd,
  PLAN_ORDER,
  planFeatures,
  PLANS,
} from "@/lib/billing/plans";

export function PricingTable({ initialCurrency }: { initialCurrency: "usd" | "inr" }) {
  const [currency, setCurrency] = useState(initialCurrency);

  return (
    <section className="grid gap-4" aria-labelledby="pricing-heading">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="grid gap-1">
          <h2 id="pricing-heading" className="text-2xl font-semibold tracking-tight">
            Plans
          </h2>
          <p className="text-sm text-muted-foreground">Yearly billing is 10 months, so two months are free.</p>
        </div>
        <div className="flex gap-2">
          <Button
            type="button"
            size="sm"
            variant={currency === "usd" ? "default" : "outline"}
            data-testid="pricing-currency-usd"
            onClick={() => setCurrency("usd")}
          >
            USD
          </Button>
          <Button
            type="button"
            size="sm"
            variant={currency === "inr" ? "default" : "outline"}
            data-testid="pricing-currency-inr"
            onClick={() => setCurrency("inr")}
          >
            INR
          </Button>
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {PLAN_ORDER.map((planId) => {
          const plan = PLANS[planId];
          const amount = currency === "usd" ? plan.monthlyUsd : plan.monthlyInr;
          const price = currency === "usd" ? formatUsd(amount) : formatInr(amount);
          const yearly = currency === "usd" ? formatUsd(annualAmount(amount)) : formatInr(annualAmount(amount));
          return (
            <article key={plan.id} className="grid gap-3 rounded-xl border p-4">
              <div>
                <h3 className="font-semibold">{plan.name}</h3>
                <p className="text-sm text-muted-foreground">
                  <span data-testid={`pricing-amount-${plan.id}`}>{price}</span>
                  {" "}per month
                  {amount > 0 ? ` · ${yearly} per year` : ""}
                </p>
              </div>
              <ul className="grid gap-1 text-sm text-muted-foreground">
                {planFeatures(plan.id).map((feature) => (
                  <li key={feature}>{feature}</li>
                ))}
              </ul>
            </article>
          );
        })}
      </div>
      <Button asChild className="h-10 w-fit">
        <Link href="/signup">Start on Free</Link>
      </Button>
    </section>
  );
}
