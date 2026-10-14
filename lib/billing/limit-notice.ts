import "server-only";
import { sendEmail } from "@/lib/email/send";
import { captureException } from "@/lib/observability/errors";
import type { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;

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

/**
 * Emails active owners the first time the message cap is hit in a UTC month.
 * claim_limit_notification is the lock. Later hits in that month do nothing.
 * Errors stay here so the chat stream is unchanged.
 */
export async function notifyMessageLimit(admin: Admin, workspaceId: string) {
  try {
    const claimed = await admin.rpc("claim_limit_notification", {
      p_workspace_id: workspaceId,
    });
    if (claimed.error) {
      captureException(new Error(claimed.error.message), { action: "limit-notice", workspaceId });
      return;
    }
    if (claimed.data !== true) return;

    const workspace = await admin
      .from("workspaces")
      .select("name")
      .eq("id", workspaceId)
      .maybeSingle();
    if (workspace.error) throw new Error(workspace.error.message);
    const owners = await admin
      .from("workspace_members")
      .select("email")
      .eq("workspace_id", workspaceId)
      .eq("role", "owner")
      .eq("status", "active");
    if (owners.error) throw new Error(owners.error.message);

    const name = workspace.data?.name?.trim() || "your workspace";
    const link = billingLink();
    const text = [
      `${name} has used its message allowance for this month.`,
      "The bot stays online and asks visitors for their contact details.",
      "The allowance resets on the first day of the next UTC month.",
      link ? `Plan: ${link}` : "Open the Plan page to review the allowance.",
    ].join("\n");

    for (const owner of owners.data ?? []) {
      if (!owner.email) continue;
      try {
        await sendEmail({
          to: owner.email,
          subject: `${name} reached its message limit`.slice(0, 140),
          text,
        });
      } catch (error) {
        captureException(error, { action: "limit-email", workspaceId });
      }
    }
  } catch (error) {
    captureException(error, { action: "limit-notice", workspaceId });
  }
}
