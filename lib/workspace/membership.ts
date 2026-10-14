import type { PlanId } from "@/lib/billing/plans";
import type { MemberRole } from "@/lib/supabase/database.types";

export type Membership = {
  workspaceId: string;
  role: MemberRole;
  acceptedAt: string | null;
  workspace: {
    id: string;
    name: string;
    slug: string;
    plan: PlanId;
  };
};

export function pickActiveMembership(
  memberships: Membership[],
  cookieWorkspaceId: string | undefined,
) {
  if (memberships.length === 0) return null;
  return (
    memberships.find((membership) => membership.workspaceId === cookieWorkspaceId) ??
    memberships[0]
  );
}
