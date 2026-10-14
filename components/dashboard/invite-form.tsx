"use client";

import { useActionState } from "react";
import { inviteMember, type WorkspaceFormState } from "@/server/actions/workspace";
import { CopyLink } from "@/components/dashboard/copy-link";
import { SubmitButton } from "@/components/submit-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const initialState: WorkspaceFormState = {};

export function InviteForm() {
  const [state, formAction] = useActionState(inviteMember, initialState);

  return (
    <form action={formAction} className="grid gap-4">
      {state.error ? (
        <Alert variant="destructive">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      ) : null}
      {state.inviteUrl ? (
        <Alert>
          <AlertDescription className="grid gap-3">
            <span>
              Invite created. Email is logged on the server until a mail provider
              is connected. Send this link to your teammate.
            </span>
            <CopyLink url={state.inviteUrl} />
          </AlertDescription>
        </Alert>
      ) : null}
      <div className="grid gap-1.5">
        <Label htmlFor="email">Email</Label>
        <Input
          id="email"
          name="email"
          type="email"
          required
          autoComplete="off"
          className="h-10"
          aria-invalid={Boolean(state.fieldErrors?.email)}
        />
        {state.fieldErrors?.email?.[0] ? (
          <p className="text-sm text-destructive">{state.fieldErrors.email[0]}</p>
        ) : null}
      </div>
      <SubmitButton pendingLabel="Creating invite…">Create invite</SubmitButton>
    </form>
  );
}
