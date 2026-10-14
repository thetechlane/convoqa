import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { isPlanId } from "@/lib/billing/plans";
import { getCurrentUser, requireUser } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { captureException } from "@/lib/observability/errors";
import {
  isSchemaMissing,
  SCHEMA_MISSING_MESSAGE,
} from "@/lib/supabase/errors";
import {
  pickActiveMembership,
  type Membership,
} from "@/lib/workspace/membership";
import { readActiveWorkspaceId } from "@/lib/workspace/cookie";

export const getMemberships = cache(async (): Promise<Membership[]> => {
  const user = await getCurrentUser();
  if (!user) return [];

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("workspace_members")
    .select("workspace_id, role, accepted_at")
    .eq("user_id", user.id)
    .eq("status", "active")
    .order("accepted_at", { ascending: false });

  if (error) {
    captureException(error, { action: "list-memberships" });
    throw new Error(
      isSchemaMissing(error) ? SCHEMA_MISSING_MESSAGE : "Could not load workspaces.",
    );
  }
  if (!data || data.length === 0) return [];

  const ids = data.map((row) => row.workspace_id);
  const { data: workspaces, error: workspaceError } = await supabase
    .from("workspaces")
    .select("id, name, slug, plan")
    .in("id", ids);

  if (workspaceError || !workspaces) {
    captureException(workspaceError ?? new Error("missing workspaces"), {
      action: "list-workspaces",
    });
    throw new Error("Could not load workspaces.");
  }

  const byId = new Map(workspaces.map((workspace) => [workspace.id, workspace]));

  return data.flatMap((row) => {
    const workspace = byId.get(row.workspace_id);
    if (!workspace || !isPlanId(workspace.plan)) return [];
    return [
      {
        workspaceId: row.workspace_id,
        role: row.role,
        acceptedAt: row.accepted_at,
        workspace: {
          id: workspace.id,
          name: workspace.name,
          slug: workspace.slug,
          plan: workspace.plan,
        },
      },
    ];
  });
});

export async function getActiveMembership(memberships?: Membership[]) {
  const list = memberships ?? (await getMemberships());
  return pickActiveMembership(list, await readActiveWorkspaceId());
}

export async function requireWorkspace() {
  const user = await requireUser();
  const memberships = await getMemberships();
  const active = await getActiveMembership(memberships);
  if (!active) redirect("/onboarding");
  return { user, memberships, active };
}
