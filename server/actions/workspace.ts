"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { resolveAppUrl } from "@/lib/auth/paths";
import { createInviteToken } from "@/lib/auth/invite-token";
import { sendEmail } from "@/lib/email/send";
import { captureException } from "@/lib/observability/errors";
import {
  friendlyDatabaseError,
  isGenericDatabaseError,
  isSchemaMissing,
  SCHEMA_MISSING_MESSAGE,
} from "@/lib/supabase/errors";
import { createClient } from "@/lib/supabase/server";
import { inviteTokenSchema, emailSchema } from "@/lib/validators/auth";
import {
  memberIdSchema,
  memberRoleSchema,
  slugCandidates,
  workspaceNameSchema,
} from "@/lib/validators/workspace";
import { writeActiveWorkspaceId } from "@/lib/workspace/cookie";
import { requireUser } from "@/lib/auth/session";
import { requireWorkspace } from "@/lib/workspace/queries";

export type WorkspaceFormState = {
  error?: string;
  message?: string;
  fieldErrors?: {
    name?: string[];
    email?: string[];
  };
  inviteUrl?: string;
};

const INVITE_LIMIT = 25;

function emailFieldErrors(error: { issues: { message: string }[] }) {
  return { email: error.issues.map((issue) => issue.message) };
}

function reportDatabaseError(
  error: { message: string; code?: string },
  action: string,
) {
  if (isSchemaMissing(error)) return SCHEMA_MISSING_MESSAGE;
  if (isGenericDatabaseError(error)) {
    captureException(new Error(error.message), { action, code: error.code });
  }
  return friendlyDatabaseError(error);
}

export async function createWorkspace(
  _state: WorkspaceFormState,
  formData: FormData,
): Promise<WorkspaceFormState> {
  await requireUser();
  const parsed = workspaceNameSchema.safeParse(formData.get("name"));
  if (!parsed.success) {
    return { fieldErrors: { name: parsed.error.issues.map((issue) => issue.message) } };
  }

  const supabase = await createClient();
  for (const slug of slugCandidates(parsed.data)) {
    const { data, error } = await supabase.rpc("create_workspace", {
      p_name: parsed.data,
      p_slug: slug,
    });
    if (!error && data) {
      await writeActiveWorkspaceId(data);
      revalidatePath("/", "layout");
      redirect("/bots");
    }
    if (error && error.code !== "23505") {
      return { error: reportDatabaseError(error, "create-workspace") };
    }
  }

  return { error: "That workspace address is already taken." };
}

export async function renameWorkspace(
  _state: WorkspaceFormState,
  formData: FormData,
): Promise<WorkspaceFormState> {
  const { active } = await requireWorkspace();
  if (active.role !== "owner") {
    return { error: "You need to be an owner to do that." };
  }

  const parsed = workspaceNameSchema.safeParse(formData.get("name"));
  if (!parsed.success) {
    return { fieldErrors: { name: parsed.error.issues.map((issue) => issue.message) } };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("rename_workspace", {
    p_workspace_id: active.workspaceId,
    p_name: parsed.data,
  });
  if (error) return { error: reportDatabaseError(error, "rename-workspace") };

  revalidatePath("/settings/workspace");
  revalidatePath("/", "layout");
  return { message: "Workspace name saved." };
}

export async function switchWorkspace(formData: FormData) {
  const { memberships } = await requireWorkspace();
  const workspaceId = String(formData.get("workspaceId") ?? "");
  const match = memberships.find((item) => item.workspaceId === workspaceId);
  if (!match) {
    redirect("/bots?error=workspace");
  }
  await writeActiveWorkspaceId(match.workspaceId);
  revalidatePath("/", "layout");
  redirect("/bots");
}

export async function inviteMember(
  _state: WorkspaceFormState,
  formData: FormData,
): Promise<WorkspaceFormState> {
  const { user, active } = await requireWorkspace();
  if (active.role !== "owner") {
    return { error: "You need to be an owner to do that." };
  }

  const parsed = emailSchema.safeParse(formData.get("email"));
  if (!parsed.success) {
    return { fieldErrors: emailFieldErrors(parsed.error) };
  }
  if (parsed.data === user.email) {
    return { fieldErrors: { email: ["You are already on this workspace."] } };
  }

  const supabase = await createClient();
  const { count, error: countError } = await supabase
    .from("workspace_members")
    .select("id", { count: "exact", head: true })
    .eq("workspace_id", active.workspaceId)
    .eq("status", "invited");

  if (countError) {
    return { error: reportDatabaseError(countError, "count-invites") };
  }
  if ((count ?? 0) >= INVITE_LIMIT) {
    return { error: "This workspace already has 25 open invites." };
  }

  const { token, hash } = createInviteToken();
  const { error } = await supabase.from("workspace_members").insert({
    workspace_id: active.workspaceId,
    email: parsed.data,
    role: "member",
    status: "invited",
    invite_token_hash: hash,
    invited_by: user.id,
  });
  if (error) return { error: reportDatabaseError(error, "invite-member") };

  const headerStore = await headers();
  const origin = resolveAppUrl(
    process.env.NEXT_PUBLIC_APP_URL,
    headerStore.get("origin"),
  );
  const inviteUrl = `${origin}/invite/${token}`;

  await sendEmail({
    to: parsed.data,
    subject: `You are invited to ${active.workspace.name} on Convoqa`,
    text: [
      `${user.email} invited you to the ${active.workspace.name} workspace on Convoqa.`,
      `Open this link while signed in as ${parsed.data}:`,
      inviteUrl,
    ].join("\n"),
  });

  const { error: auditError } = await supabase.from("audit_log").insert({
    workspace_id: active.workspaceId,
    actor_id: user.id,
    action: "member.invited",
    entity_type: "workspace_member",
    metadata: { email: parsed.data },
  });
  if (auditError) captureException(auditError, { action: "audit-invite" });

  revalidatePath("/settings/members");
  return { inviteUrl };
}

export async function updateMemberRole(formData: FormData) {
  const { user, active } = await requireWorkspace();
  if (active.role !== "owner") redirect("/settings/members?error=forbidden");

  const parsed = memberIdSchema.safeParse(formData.get("memberId"));
  const role = memberRoleSchema.safeParse(formData.get("role"));
  if (!parsed.success || !role.success) {
    redirect("/settings/members?error=role");
  }

  const supabase = await createClient();
  const { data: member, error: lookupError } = await supabase
    .from("workspace_members")
    .select("id, role, status, user_id")
    .eq("id", parsed.data)
    .eq("workspace_id", active.workspaceId)
    .neq("status", "revoked")
    .maybeSingle();

  if (lookupError || !member) {
    if (lookupError) captureException(lookupError, { action: "update-role" });
    redirect("/settings/members?error=missing");
  }

  if (member.role === "owner" && role.data !== "owner" && member.user_id === user.id) {
    const { count } = await supabase
      .from("workspace_members")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", active.workspaceId)
      .eq("role", "owner")
      .eq("status", "active");
    if ((count ?? 0) <= 1) redirect("/settings/members?error=owner");
  }

  const { error } = await supabase
    .from("workspace_members")
    .update({ role: role.data })
    .eq("id", member.id)
    .eq("workspace_id", active.workspaceId);

  if (error) {
    const code = error.message.toLowerCase().includes("active owner")
      ? "owner"
      : "failed";
    if (code === "failed") captureException(error, { action: "update-role" });
    redirect(`/settings/members?error=${code}`);
  }

  revalidatePath("/settings/members");
  redirect("/settings/members");
}

export async function revokeMember(formData: FormData) {
  const { user, active } = await requireWorkspace();
  if (active.role !== "owner") redirect("/settings/members?error=forbidden");

  const parsed = memberIdSchema.safeParse(formData.get("memberId"));
  if (!parsed.success) redirect("/settings/members?error=missing");

  const supabase = await createClient();
  const { data: member, error: lookupError } = await supabase
    .from("workspace_members")
    .select("id, role, status, user_id")
    .eq("id", parsed.data)
    .eq("workspace_id", active.workspaceId)
    .neq("status", "revoked")
    .maybeSingle();

  if (lookupError || !member) {
    if (lookupError) captureException(lookupError, { action: "revoke-member" });
    redirect("/settings/members?error=missing");
  }

  if (member.user_id === user.id && member.role === "owner") {
    redirect("/settings/members?error=owner");
  }

  const { error } = await supabase
    .from("workspace_members")
    .update({
      status: "revoked",
      invite_token_hash: null,
    })
    .eq("id", member.id)
    .eq("workspace_id", active.workspaceId);

  if (error) {
    const code = error.message.toLowerCase().includes("active owner")
      ? "owner"
      : "failed";
    if (code === "failed") captureException(error, { action: "revoke-member" });
    redirect(`/settings/members?error=${code}`);
  }

  revalidatePath("/settings/members");
  redirect("/settings/members");
}

export async function acceptInvite(
  _state: WorkspaceFormState,
  formData: FormData,
): Promise<WorkspaceFormState> {
  await requireUser();
  const parsed = inviteTokenSchema.safeParse(formData.get("token"));
  if (!parsed.success) {
    return { error: "This invite link is not valid." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("accept_invite", {
    p_token: parsed.data,
  });
  if (error || !data) {
    return {
      error: error
        ? reportDatabaseError(error, "accept-invite")
        : "This invite link is invalid or has already been used.",
    };
  }

  await writeActiveWorkspaceId(data);
  revalidatePath("/", "layout");
  redirect("/bots");
}
