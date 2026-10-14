"use client";

import { useState } from "react";
import { useActionState } from "react";
import { SubmitButton } from "@/components/submit-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import type { BillingStatus } from "@/lib/billing/access";
import {
  annualAmount,
  formatInr,
  formatUsd,
  PLAN_ORDER,
  planFeatures,
  PLANS,
  type PlanId,
} from "@/lib/billing/plans";
import {
  cancelPlan,
  openBillingPortal,
  resumePlan,
  startCheckout,
  type BillingFormState,
} from "@/server/actions/billing";

const initialState: BillingFormState = {};

function Feedback({ state }: { state: BillingFormState }) {
  if (state.error) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{state.error}</AlertDescription>
      </Alert>
    );
  }
  if (state.message) {
    return (
      <Alert>
        <AlertDescription>{state.message}</AlertDescription>
      </Alert>
    );
  }
  return null;
}

function CancelForm() {
  const [state, action] = useActionState(cancelPlan, initialState);
  return (
    <form action={action} className="grid gap-3">
      <Feedback state={state} />
      <SubmitButton variant="outline" pendingLabel="Canceling…">
        Cancel at period end
      </SubmitButton>
    </form>
  );
}

function ResumeForm() {
  const [state, action] = useActionState(resumePlan, initialState);
  return (
    <form action={action} className="grid gap-3">
      <Feedback state={state} />
      <SubmitButton pendingLabel="Keeping…">Keep this plan</SubmitButton>
    </form>
  );
}

function PortalForm() {
  const [state, action] = useActionState(openBillingPortal, initialState);
  return (
    <form action={action} className="grid gap-3">
      <Feedback state={state} />
      <SubmitButton variant="outline" pendingLabel="Opening…">
        Manage payment
      </SubmitButton>
    </form>
  );
}

export function PlanPicker({
  owner,
  workspacePlan,
  subscriptionPlan,
  status,
  interval,
  currency,
  cancelAtPeriodEnd,
  periodEnd,
  provider,
  initialProvider,
  canManagePayment,
  notice,
}: {
  owner: boolean;
  workspacePlan: PlanId;
  subscriptionPlan: PlanId;
  status: BillingStatus;
  interval: "month" | "year";
  currency: "usd" | "inr";
  cancelAtPeriodEnd: boolean;
  periodEnd: string | null;
  provider: "none" | "stripe" | "razorpay" | "paypal";
  initialProvider: "stripe" | "paypal" | "razorpay";
  canManagePayment: boolean;
  notice: string | null;
}) {
  const [selectedProvider, setProvider] = useState(initialProvider);
  const [selectedInterval, setBillingInterval] = useState(interval);
  const [state, action] = useActionState(startCheckout, initialState);
  const live = status === "active" || status === "past_due";
  const canceling = live && cancelAtPeriodEnd;
  const showCancel = owner && live && workspacePlan !== "free" && !cancelAtPeriodEnd;

  return (
    <div className="grid gap-4">
      {notice ? (
        <Alert>
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}
      {!owner ? (
        <Alert>
          <AlertDescription>Only an owner can change the plan.</AlertDescription>
        </Alert>
      ) : null}
      {status === "past_due" && workspacePlan !== "free" ? (
        <Alert>
          <AlertDescription>
            Payment is past due.
            {periodEnd
              ? ` Access continues until ${periodEnd} UTC.`
              : " Access continues until the current period ends."}
          </AlertDescription>
        </Alert>
      ) : null}
      {canceling ? (
        <Alert>
          <AlertDescription>
            {periodEnd
              ? `This plan cancels on ${periodEnd} UTC. It stays active until then.`
              : "This plan cancels at the end of the current period. It stays active until then."}
          </AlertDescription>
        </Alert>
      ) : null}
      {status === "canceled" && workspacePlan !== "free" && periodEnd ? (
        <Alert>
          <AlertDescription>
            This plan stays active until {periodEnd} UTC. You can choose a new plan after that.
          </AlertDescription>
        </Alert>
      ) : null}
      <Feedback state={state} />
      <form action={action} className="grid gap-4">
        <fieldset disabled={!owner} className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="provider">Payment</Label>
              <select
                id="provider"
                name="provider"
                value={selectedProvider}
                onChange={(event) => {
                  const value = event.target.value;
                  setProvider(value === "paypal" || value === "razorpay" ? value : "stripe");
                }}
                className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm"
              >
                <option value="stripe">USD · Stripe</option>
                <option value="paypal">USD · PayPal</option>
                <option value="razorpay">INR · Razorpay</option>
              </select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="interval">Billing</Label>
              <select
                id="interval"
                name="interval"
                value={selectedInterval}
                onChange={(event) => setBillingInterval(event.target.value === "year" ? "year" : "month")}
                className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm"
              >
                <option value="month">Monthly</option>
                <option value="year">Yearly</option>
              </select>
            </div>
          </div>
          <p className="text-sm text-muted-foreground">
            Yearly billing is 10 months, so two months are free.
          </p>
          <div className="grid gap-4 lg:grid-cols-2">
            {PLAN_ORDER.map((planId) => {
              const plan = PLANS[planId];
              const selected = planId === workspacePlan;
              const amount = selectedProvider === "razorpay" ? plan.monthlyInr : plan.monthlyUsd;
              const price = selectedProvider === "razorpay" ? formatInr(amount) : formatUsd(amount);
              const yearly = selectedProvider === "razorpay"
                ? formatInr(annualAmount(amount))
                : formatUsd(annualAmount(amount));
              const matchesProvider = provider === selectedProvider;
              const currentChoice =
                live &&
                planId === subscriptionPlan &&
                selectedInterval === interval &&
                matchesProvider &&
                (selectedProvider === "razorpay" ? currency === "inr" : currency === "usd");
              return (
                <Card key={plan.id} className={selected ? "border-primary" : undefined}>
                  <CardHeader>
                    <div className="flex items-center justify-between gap-2">
                      <CardTitle>{plan.name}</CardTitle>
                      {selected ? <Badge>Current</Badge> : null}
                    </div>
                    <CardDescription>
                      {selectedInterval === "year" ? `${yearly} per year` : `${price} per month`}
                      {plan.monthlyUsd > 0
                        ? selectedInterval === "year"
                          ? ` · ${price} per month if billed monthly`
                          : ` · ${yearly} per year`
                        : ""}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="grid gap-4">
                    <ul className="grid gap-1 text-sm text-muted-foreground">
                      {planFeatures(plan.id).map((feature) => (
                        <li key={feature}>{feature}</li>
                      ))}
                    </ul>
                    {planId === "free" ? null : (
                      <SubmitButton
                        name="plan"
                        value={planId}
                        pendingLabel="Starting…"
                        disabled={!owner || (currentChoice && !cancelAtPeriodEnd)}
                        variant={selected ? "outline" : "default"}
                      >
                        {currentChoice && cancelAtPeriodEnd
                          ? "Keep this plan"
                          : currentChoice
                            ? "Current plan"
                            : `Choose ${plan.name}`}
                      </SubmitButton>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </fieldset>
      </form>
      {showCancel || canceling || canManagePayment ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {showCancel ? <CancelForm /> : null}
          {canceling && owner ? <ResumeForm /> : null}
          {canManagePayment ? <PortalForm /> : null}
        </div>
      ) : null}
      {selectedProvider === "razorpay" ? (
        <p className="text-sm text-muted-foreground">
          INR payment details stay in the Razorpay checkout.
        </p>
      ) : null}
      {selectedProvider === "paypal" ? (
        <p className="text-sm text-muted-foreground">
          PayPal opens its own checkout. A plan change asks you to approve again. Cancel stops the next charge and keeps access until the period ends.
        </p>
      ) : null}
    </div>
  );
}
