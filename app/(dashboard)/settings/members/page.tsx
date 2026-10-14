import { InviteForm } from "@/components/dashboard/invite-form";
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
import { createClient } from "@/lib/supabase/server";
import { requireWorkspace } from "@/lib/workspace/queries";
import { revokeMember, updateMemberRole } from "@/server/actions/workspace";

export const metadata = { title: "Members" };

const MEMBER_ERRORS: Record<string, string> = {
  owner: "This workspace needs an owner. Promote someone else first.",
  missing: "That person is no longer on the workspace.",
  role: "Choose owner or member.",
  forbidden: "You need to be an owner to do that.",
  failed: "Something went wrong. Try again.",
};

type MemberRow = {
  id: string;
  email: string;
  role: "owner" | "member";
  status: "invited" | "active" | "revoked";
  user_id: string | null;
  accepted_at: string | null;
  created_at: string;
};

function formatDate(value: string | null) {
  if (!value) return "Pending";
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(value));
}

export default async function MembersPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { user, active } = await requireWorkspace();
  const params = await searchParams;
  const notice = params.error ? MEMBER_ERRORS[params.error] : undefined;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("workspace_members")
    .select("id, email, role, status, user_id, accepted_at, created_at")
    .eq("workspace_id", active.workspaceId)
    .in("status", ["active", "invited"])
    .order("created_at", { ascending: true });

  if (error) throw new Error("Could not load workspaces.");

  const members = (data ?? []) as MemberRow[];
  const activeMembers = members.filter((member) => member.status === "active");
  const invites = members.filter((member) => member.status === "invited");
  const ownerCount = activeMembers.filter((member) => member.role === "owner").length;

  return (
    <div className="grid max-w-3xl gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Members</h1>
        <p className="text-sm text-muted-foreground">
          Owners manage billing, invites, and roles. Members can use the workspace.
        </p>
      </div>
      {notice ? (
        <Alert variant="destructive">
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}
      <Card>
        <CardHeader>
          <CardTitle>People</CardTitle>
          <CardDescription>
            {activeMembers.length} active
            {invites.length > 0 ? ` · ${invites.length} invited` : ""}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {members.map((member) => {
            const isSelf = member.user_id === user.id;
            const lastOwner = member.role === "owner" && ownerCount <= 1;
            return (
              <div
                key={member.id}
                className="flex flex-col gap-3 border-b pb-4 last:border-b-0 last:pb-0 sm:flex-row sm:items-center"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{member.email}</p>
                  <p className="text-xs text-muted-foreground">
                    {member.status === "invited"
                      ? "Invite pending"
                      : `Joined ${formatDate(member.accepted_at)}`}
                    {isSelf ? " · You" : ""}
                  </p>
                </div>
                <Badge variant="outline">
                  {member.status === "invited" ? "Invited" : member.role}
                </Badge>
                {active.role === "owner" && member.status === "active" ? (
                  <form action={updateMemberRole} className="flex items-center gap-2">
                    <input type="hidden" name="memberId" value={member.id} />
                    <label className="sr-only" htmlFor={`role-${member.id}`}>
                      Role for {member.email}
                    </label>
                    <select
                      id={`role-${member.id}`}
                      name="role"
                      defaultValue={member.role}
                      className="h-8 rounded-lg border border-input bg-background px-2 text-sm"
                    >
                      <option value="owner">Owner</option>
                      <option value="member">Member</option>
                    </select>
                    <SubmitButton pendingLabel="Saving">Save</SubmitButton>
                  </form>
                ) : null}
                {active.role === "owner" && !(isSelf && lastOwner) ? (
                  <form action={revokeMember}>
                    <input type="hidden" name="memberId" value={member.id} />
                    <SubmitButton variant="outline" pendingLabel="Removing">
                      {member.status === "invited" ? "Revoke" : "Remove"}
                    </SubmitButton>
                  </form>
                ) : null}
              </div>
            );
          })}
        </CardContent>
      </Card>
      {active.role === "owner" ? (
        <Card>
          <CardHeader>
            <CardTitle>Invite</CardTitle>
            <CardDescription>
              The link works once, and only for the invited email address.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <InviteForm />
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
