"use client";

import { useActionState } from "react";
import {
  createWorkspace,
  renameWorkspace,
  type WorkspaceFormState,
} from "@/server/actions/workspace";
import { SubmitButton } from "@/components/submit-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const initialState: WorkspaceFormState = {};

export function WorkspaceNameForm({
  mode,
  defaultName = "",
}: {
  mode: "create" | "rename";
  defaultName?: string;
}) {
  const action = mode === "create" ? createWorkspace : renameWorkspace;
  const [state, formAction] = useActionState(action, initialState);

  return (
    <form action={formAction} className="grid gap-4">
      {state.error ? (
        <Alert variant="destructive">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      ) : null}
      {state.message ? (
        <Alert>
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      ) : null}
      <div className="grid gap-1.5">
        <Label htmlFor="name">Workspace name</Label>
        <Input
          id="name"
          name="name"
          defaultValue={defaultName}
          required
          minLength={2}
          maxLength={80}
          className="h-10"
          aria-invalid={Boolean(state.fieldErrors?.name)}
        />
        {state.fieldErrors?.name?.[0] ? (
          <p className="text-sm text-destructive">{state.fieldErrors.name[0]}</p>
        ) : null}
      </div>
      <SubmitButton pendingLabel={mode === "create" ? "Creating…" : "Saving…"}>
        {mode === "create" ? "Create workspace" : "Save name"}
      </SubmitButton>
    </form>
  );
}
