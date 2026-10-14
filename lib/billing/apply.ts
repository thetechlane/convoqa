import "server-only";
import { z } from "zod";
import { accessPlan, type BillingStatus } from "@/lib/billing/access";
import { BillingReject } from "@/lib/billing/errors";
import { isPlanId, type PlanId } from "@/lib/billing/plans";
import type { BillingSnapshot } from "@/lib/billing/snapshot";
import { sendEmail } from "@/lib/email/send";
import { captureException } from "@/lib/observability/errors";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/database.types";

type Admin = ReturnType<typeof createAdminClient>;
type SubscriptionRow = Database["public"]["Tables"]["subscriptions"]["Row"];

export type ApplyResult = {
  ignored: boolean;
  downgraded: boolean;
};

function readDate(value: string | null) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function billingLink() {
  const raw = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return `${url.origin}/settings/billing`;
  } catch {
    return null;
  }
}

function asMetadata(value: Record<string, string | boolean | null>) {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

async function emailOwners(
  admin: Admin,
  workspaceId: string,
  subject: string,
  lines: string[],
) {
  try {
    const owners = await admin
      .from("workspace_members")
      .select("email")
      .eq("workspace_id", workspaceId)
      .eq("role", "owner")
      .eq("status", "active");
    if (owners.error) throw new Error(owners.error.message);
    const text = lines.filter(Boolean).join("\n").slice(0, 4000);
    for (const owner of owners.data ?? []) {
      if (!owner.email) continue;
      try {
        await sendEmail({ to: owner.email, subject: subject.slice(0, 140), text });
      } catch (error) {
        captureException(error, { action: "billing-email", workspaceId });
      }
    }
  } catch (error) {
    captureException(error, { action: "billing-email", workspaceId });
  }
}

async function subscriptionForWorkspace(admin: Admin, workspaceId: string) {
  const loaded = await admin
    .from("subscriptions")
    .select("*")
    .eq("workspace_id", workspaceId)
    .maybeSingle();
  if (loaded.error) throw new Error(loaded.error.message);
  return loaded.data;
}

async function ensureSubscription(admin: Admin, workspaceId: string) {
  const existing = await subscriptionForWorkspace(admin, workspaceId);
  if (existing) return existing;
  const created = await admin
    .from("subscriptions")
    .insert({ workspace_id: workspaceId })
    .select("*")
    .single();
  if (!created.error && created.data) return created.data;
  if (created.error?.code !== "23505") {
    throw new Error(created.error?.message ?? "Could not store the subscription.");
  }
  const raced = await subscriptionForWorkspace(admin, workspaceId);
  if (!raced) throw new Error("Could not store the subscription.");
  return raced;
}

/**
 * Writes the provider's absolute state. Safe to call again for the same event.
 * The workspace plan is the plan accessPlan allows, which is what message caps use.
 */
export async function applyBillingSnapshot(
  admin: Admin,
  snapshot: BillingSnapshot,
): Promise<ApplyResult> {
  const attached = await admin
    .from("subscriptions")
    .select("workspace_id")
    .eq("provider", snapshot.provider)
    .eq("provider_subscription_id", snapshot.providerSubscriptionId)
    .maybeSingle();
  if (attached.error) throw new Error(attached.error.message);
  if (
    snapshot.workspaceId &&
    attached.data &&
    attached.data.workspace_id !== snapshot.workspaceId
  ) {
    throw new BillingReject("This subscription is already attached to another workspace.", 400);
  }

  const workspaceId = snapshot.workspaceId || attached.data?.workspace_id || null;
  if (!workspaceId || !z.uuid().safeParse(workspaceId).success) {
    throw new BillingReject("The billing event has no workspace.", 400);
  }

  const workspace = await admin
    .from("workspaces")
    .select("id, name, plan")
    .eq("id", workspaceId)
    .maybeSingle();
  if (workspace.error) throw new Error(workspace.error.message);
  if (!workspace.data) throw new BillingReject("That workspace was not found.", 400);

  const row = await ensureSubscription(admin, workspaceId);
  if (
    row.provider_subscription_id &&
    row.provider_subscription_id !== snapshot.providerSubscriptionId &&
    (row.status === "active" || row.status === "past_due")
  ) {
    return { ignored: true, downgraded: false };
  }

  const cancelAtPeriodEnd = snapshot.cancelAtPeriodEnd ?? row.cancel_at_period_end;
  const periodEnd = readDate(snapshot.periodEnd);
  const granted = accessPlan({
    status: snapshot.status,
    plan: snapshot.catalogPlan,
    cancelAtPeriodEnd,
    periodEnd,
  });
  const previousPlan: PlanId = isPlanId(workspace.data.plan) ? workspace.data.plan : "free";
  const previousStored: PlanId = isPlanId(row.plan) ? row.plan : "free";
  const previousStatus: BillingStatus = row.status;

  if (previousPlan !== granted) {
    const planSaved = await admin.from("workspaces").update({ plan: granted }).eq("id", workspaceId);
    if (planSaved.error) throw new Error(planSaved.error.message);
    const touched = await admin
      .from("bots")
      .update({ updated_at: new Date().toISOString() })
      .eq("workspace_id", workspaceId);
    if (touched.error) throw new Error(touched.error.message);
  }

  const saved = await admin
    .from("subscriptions")
    .update({
      provider: snapshot.provider,
      provider_customer_id: snapshot.providerCustomerId,
      provider_subscription_id: snapshot.providerSubscriptionId,
      plan: granted,
      billing_interval: snapshot.interval,
      status: snapshot.status,
      currency: snapshot.currency,
      current_period_start: snapshot.periodStart,
      current_period_end: snapshot.periodEnd,
      cancel_at_period_end: cancelAtPeriodEnd,
    })
    .eq("id", row.id);
  if (saved.error) throw new Error(saved.error.message);

  const becameFree = granted === "free" && (previousPlan !== "free" || previousStored !== "free");
  const becamePastDue = previousStatus !== "past_due" && snapshot.status === "past_due" && !becameFree;
  const name = workspace.data.name || "your workspace";
  const link = billingLink();
  if (becamePastDue) {
    await emailOwners(admin, workspaceId, `Payment failed for ${name}`, [
      `The last payment for ${name} failed.`,
      snapshot.periodEnd
        ? `The ${snapshot.catalogPlan} plan stays available until ${snapshot.periodEnd.slice(0, 10)} UTC.`
        : `The ${snapshot.catalogPlan} plan stays available until the end of the current period.`,
      link ? `Update the payment method: ${link}` : "Update the payment method from the Plan page.",
    ]);
  }
  if (becameFree) {
    await emailOwners(admin, workspaceId, `${name} is on the Free plan`, [
      `The paid period for ${name} has ended.`,
      "The workspace is on the Free plan. Your bots and leads are still there.",
      link ? `Choose a plan: ${link}` : "Choose a plan from the Plan page.",
    ]);
  }

  const audit = await admin.from("audit_log").insert({
    workspace_id: workspaceId,
    actor_id: snapshot.actorId,
    action: becameFree ? "billing.downgraded" : becamePastDue ? "billing.past_due" : "billing.updated",
    entity_type: "subscription",
    entity_id: row.id,
    metadata: asMetadata({
      provider: snapshot.provider,
      status: snapshot.status,
      plan: granted,
      previousPlan,
    }),
  });
  if (audit.error) {
    captureException(new Error(audit.error.message), { action: "billing-audit", workspaceId });
  }

  return { ignored: false, downgraded: becameFree };
}

export async function sweepExpiredPlans() {
  const admin = createAdminClient();
  const loaded = await admin.from("subscriptions").select("*").neq("plan", "free");
  if (loaded.error) throw new Error(loaded.error.message);

  let downgraded = 0;
  let failed = false;
  for (const row of loaded.data ?? []) {
    const outcome = await sweepOne(admin, row);
    if (outcome === "downgraded") downgraded += 1;
    if (outcome === "failed") failed = true;
  }
  if (failed) throw new Error("The billing sweep failed.");
  return { downgraded };
}

async function sweepOne(admin: Admin, row: SubscriptionRow) {
  if (!isPlanId(row.plan) || row.plan === "free") return "skip";
  if (row.provider !== "stripe" && row.provider !== "razorpay" && row.provider !== "paypal") {
    return "skip";
  }
  if (!row.provider_subscription_id) return "skip";
  const granted = accessPlan({
    status: row.status,
    plan: row.plan,
    cancelAtPeriodEnd: row.cancel_at_period_end,
    periodEnd: readDate(row.current_period_end),
  });
  if (granted !== "free") return "skip";
  try {
    const result = await applyBillingSnapshot(admin, {
      provider: row.provider,
      workspaceId: row.workspace_id,
      providerCustomerId: row.provider_customer_id,
      providerSubscriptionId: row.provider_subscription_id,
      catalogPlan: row.plan,
      interval: row.billing_interval === "year" ? "year" : "month",
      status: row.status,
      currency: row.currency,
      periodStart: row.current_period_start,
      periodEnd: row.current_period_end,
      cancelAtPeriodEnd: row.cancel_at_period_end,
      actorId: null,
    });
    return result.downgraded ? "downgraded" : "skip";
  } catch (error) {
    captureException(error, { action: "billing-sweep", workspaceId: row.workspace_id });
    return "failed";
  }
}
