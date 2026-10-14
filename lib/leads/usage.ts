import "server-only";
import { isPlanId, PLANS } from "@/lib/billing/plans";
import { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;

function utcPeriod(now = new Date()) {
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `${now.getUTCFullYear()}-${month}-01`;
}

/** True when this UTC month has already reached the plan cap. Does not increment. */
export async function workspaceAtMessageCap(admin: Admin, workspaceId: string) {
  const workspace = await admin.from("workspaces").select("plan").eq("id", workspaceId).maybeSingle();
  if (workspace.error) throw new Error(workspace.error.message);
  const plan = workspace.data && isPlanId(workspace.data.plan) ? workspace.data.plan : "free";
  const usage = await admin
    .from("usage_counters")
    .select("messages_count")
    .eq("workspace_id", workspaceId)
    .eq("period_start", utcPeriod())
    .maybeSingle();
  if (usage.error) throw new Error(usage.error.message);
  return (usage.data?.messages_count ?? 0) >= PLANS[plan].messagesPerMonth;
}
