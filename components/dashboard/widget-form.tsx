"use client";

import { useActionState } from "react";
import { SubmitButton } from "@/components/submit-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { updateWidget, type WidgetFormState } from "@/server/actions/widget";

const initialState: WidgetFormState = {};

function FieldError({ messages }: { messages?: string[] }) {
  const message = messages?.[0];
  if (!message) return null;
  return <p className="text-sm text-destructive">{message}</p>;
}

export function WidgetSettingsForm({
  botId,
  color,
  position,
  launcher,
  avatar,
  domains,
  showBranding,
  brandingRequired,
}: {
  botId: string;
  color: string;
  position: "left" | "right";
  launcher: string;
  avatar: string;
  domains: string;
  showBranding: boolean;
  brandingRequired: boolean;
}) {
  const [state, action] = useActionState(updateWidget, initialState);
  return (
    <form action={action} className="grid gap-4">
      {state.error || state.message ? (
        <Alert variant={state.error ? "destructive" : "default"}>
          <AlertDescription>{state.error ?? state.message}</AlertDescription>
        </Alert>
      ) : null}
      <input type="hidden" name="botId" value={botId} />
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor="color">Color</Label>
          <Input id="color" name="color" type="color" defaultValue={color} className="h-10" aria-invalid={Boolean(state.fieldErrors?.color)} />
          <FieldError messages={state.fieldErrors?.color} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="position">Position</Label>
          <select
            id="position"
            name="position"
            defaultValue={position}
            className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm"
          >
            <option value="right">Right</option>
            <option value="left">Left</option>
          </select>
          <FieldError messages={state.fieldErrors?.position} />
        </div>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="launcher">Launcher text</Label>
        <Input id="launcher" name="launcher" required maxLength={24} defaultValue={launcher} className="h-10" aria-invalid={Boolean(state.fieldErrors?.launcher)} />
        <FieldError messages={state.fieldErrors?.launcher} />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="avatar">Avatar URL</Label>
        <Input id="avatar" name="avatar" type="url" defaultValue={avatar} placeholder="https://example.com/avatar.png" className="h-10" aria-invalid={Boolean(state.fieldErrors?.avatar)} />
        <FieldError messages={state.fieldErrors?.avatar} />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="domains">Allowed websites</Label>
        <textarea
          id="domains"
          name="domains"
          defaultValue={domains}
          rows={4}
          className="min-h-24 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm"
          placeholder="example.com"
          aria-invalid={Boolean(state.fieldErrors?.domains)}
        />
        <p className="text-sm text-muted-foreground">
          Leave this empty and any website can load the bot. www is ignored. A subdomain must be listed on its own.
        </p>
        <FieldError messages={state.fieldErrors?.domains} />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          name="showBranding"
          value="on"
          defaultChecked={showBranding || brandingRequired}
          disabled={brandingRequired}
        />
        Show “Powered by Convoqa”
        {brandingRequired ? <span className="text-muted-foreground">The badge stays on for the Free plan.</span> : null}
      </label>
      <SubmitButton pendingLabel="Saving…">Save widget</SubmitButton>
    </form>
  );
}
