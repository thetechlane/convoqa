"use client";

import { useActionState } from "react";
import { acceptInvite, type WorkspaceFormState } from "@/server/actions/workspace";
import { SubmitButton } from "@/components/submit-button";
import { Alert, AlertDescription } from "@/components/ui/alert";

const initialState: WorkspaceFormState = {};

export function AcceptInviteForm({ token }: { token: string }) {
  const [state, formAction] = useActionState(acceptInvite, initialState);

  return (
    <form action={formAction} className="grid gap-3">
      <input type="hidden" name="token" value={token} />
      {state.error ? (
        <Alert variant="destructive">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      ) : null}
      <SubmitButton pendingLabel="Joining…">Accept invite</SubmitButton>
    </form>
  );
}
