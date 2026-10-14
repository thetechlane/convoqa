import { headers } from "next/headers";
import { PlanPicker } from "@/components/dashboard/plan-picker";
import { defaultBillingProvider } from "@/lib/billing/geo";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import type { BillingStatus } from "@/lib/billing/access";
import { isPlanId, PLANS, type PlanId } from "@/lib/billing/plans";
import { captureException } from "@/lib/observability/errors";
import { createClient } from "@/lib/supabase/server";
import { isSchemaMissing, SCHEMA_MISSING_MESSAGE } from "@/lib/supabase/errors";
import { requireWorkspace } from "@/lib/workspace/queries";

export const metadata = { title: "Plan" };

type Usage = {
  bots: number;
  pages: number;
  messages: number;
  bot_cap: number;
  page_cap: number;
  message_cap: number;
};

const STATUSES = new Set<BillingStatus>(["free", "active", "past_due", "canceled", "incomplete"]);

function checkoutNotice(value: string | undefined) {
  if (value === "return") {
    return "Payment submitted. The plan updates when the provider confirms it.";
  }
  if (value === "cancelled") return "Checkout was cancelled. The plan was not changed.";
  return null;
}

export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{ checkout?: string }>;
}) {
  const params = await searchParams;
  const headerStore = await headers();
  const { active } = await requireWorkspace();
  const supabase = await createClient();
  const current: PlanId = isPlanId(active.workspace.plan) ? active.workspace.plan : "free";
  const [usageResult, subscription] = await Promise.all([
    supabase.rpc("workspace_usage", { p_workspace_id: active.workspaceId }),
    supabase
      .from("subscriptions")
      .select(
        "provider, provider_customer_id, plan, billing_interval, status, currency, current_period_end, cancel_at_period_end",
      )
      .eq("workspace_id", active.workspaceId)
      .maybeSingle(),
  ]);
  const usage = Array.isArray(usageResult.data) ? (usageResult.data[0] as Usage | undefined) : undefined;
  if (subscription.error && isSchemaMissing(subscription.error)) {
    throw new Error(SCHEMA_MISSING_MESSAGE);
  }
  if (subscription.error) {
    captureException(subscription.error, { action: "load-subscription" });
  }

  const row = subscription.data;
  const status: BillingStatus = row && STATUSES.has(row.status) ? row.status : "free";
  const subscriptionPlan: PlanId = row && isPlanId(row.plan) ? row.plan : "free";
  const provider =
    row?.provider === "stripe" || row?.provider === "razorpay" || row?.provider === "paypal"
      ? row.provider
      : "none";
  const periodEnd = row?.current_period_end ? row.current_period_end.slice(0, 10) : null;
  const initialProvider = provider === "none"
    ? defaultBillingProvider(headerStore.get("x-vercel-ip-country"))
    : provider;

  return (
    <div className="grid gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Plan</h1>
        <p className="text-sm text-muted-foreground">
          You are on {PLANS[current].name}.
          {current === "free" ? " It does not expire." : ""}
        </p>
      </div>
      {subscription.error ? (
        <Alert variant="destructive">
          <AlertDescription>The subscription could not be loaded. Refresh and try again.</AlertDescription>
        </Alert>
      ) : null}
      <Card>
        <CardHeader>
          <CardTitle>This month</CardTitle>
          <CardDescription>Usage resets on the first day of each UTC month.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-2 text-sm sm:grid-cols-3">
          <p>Bots {usage?.bots ?? 0} / {usage?.bot_cap ?? PLANS[current].bots}</p>
          <p>Pages {usage?.pages ?? 0} / {usage?.page_cap ?? PLANS[current].pages}</p>
          <p>
            Messages {usage?.messages ?? 0} /{" "}
            {usage?.message_cap ?? PLANS[current].messagesPerMonth}
          </p>
        </CardContent>
      </Card>
      <PlanPicker
        owner={active.role === "owner"}
        workspacePlan={current}
        subscriptionPlan={subscriptionPlan}
        status={status}
        interval={row?.billing_interval === "year" ? "year" : "month"}
        currency={row?.currency === "inr" ? "inr" : "usd"}
        cancelAtPeriodEnd={row?.cancel_at_period_end ?? false}
        periodEnd={periodEnd}
        provider={provider}
        initialProvider={initialProvider}
        canManagePayment={active.role === "owner" && provider === "stripe" && Boolean(row?.provider_customer_id)}
        notice={checkoutNotice(params.checkout)}
      />
    </div>
  );
}
