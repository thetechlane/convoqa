"use client";

import { useActionState } from "react";
import { createBot, type BotFormState } from "@/server/actions/bots";
import { SubmitButton } from "@/components/submit-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const initialState: BotFormState = {};

export function CreateBotForm() {
  const [state, action] = useActionState(createBot, initialState);

  return (
    <form action={action} className="grid gap-4">
      {state.error ? (
        <Alert variant="destructive">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      ) : null}
      <div className="grid gap-1.5">
        <Label htmlFor="name">Bot name</Label>
        <Input
          id="name"
          name="name"
          required
          minLength={2}
          maxLength={80}
          className="h-10"
          placeholder="Acme support"
          aria-invalid={Boolean(state.fieldErrors?.name)}
        />
        {state.fieldErrors?.name?.[0] ? (
          <p className="text-sm text-destructive">{state.fieldErrors.name[0]}</p>
        ) : null}
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="websiteUrl">Website</Label>
        <Input
          id="websiteUrl"
          name="websiteUrl"
          type="url"
          className="h-10"
          placeholder="https://example.com"
          aria-invalid={Boolean(state.fieldErrors?.websiteUrl)}
        />
        <p className="text-sm text-muted-foreground">
          Optional. Leave it blank to train from a file or a written answer.
        </p>
        {state.fieldErrors?.websiteUrl?.[0] ? (
          <p className="text-sm text-destructive">{state.fieldErrors.websiteUrl[0]}</p>
        ) : null}
      </div>
      <SubmitButton pendingLabel="Creating…">Create bot</SubmitButton>
    </form>
  );
}
