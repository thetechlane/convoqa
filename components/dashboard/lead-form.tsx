"use client";

import { useActionState } from "react";
import { SubmitButton } from "@/components/submit-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { LeadField } from "@/lib/leads/fields";
import { updateLeadSettings, type WidgetFormState } from "@/server/actions/widget";

const initialState: WidgetFormState = {};

function FieldError({ messages }: { messages?: string[] }) {
  const message = messages?.[0];
  if (!message) return null;
  return <p className="text-sm text-destructive">{message}</p>;
}

export function LeadSettingsForm({
  botId,
  enabled,
  leadsAllowed,
  afterMessages,
  keywords,
  fields,
  webhook,
  webhooksAllowed,
}: {
  botId: string;
  enabled: boolean;
  leadsAllowed: boolean;
  afterMessages: number;
  keywords: string;
  fields: LeadField[];
  webhook: string;
  webhooksAllowed: boolean;
}) {
  const [state, action] = useActionState(updateLeadSettings, initialState);
  const slots: LeadField[] = [...fields];
  if (slots.length < 8) slots.push({ key: "", label: "", type: "text", required: false });

  return (
    <form action={action} className="grid gap-4">
      {state.error || state.message ? (
        <Alert variant={state.error ? "destructive" : "default"}>
          <AlertDescription>{state.error ?? state.message}</AlertDescription>
        </Alert>
      ) : null}
      <input type="hidden" name="botId" value={botId} />
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="leadEnabled" value="on" defaultChecked={enabled && leadsAllowed} disabled={!leadsAllowed} />
        Ask visitors for their details
      </label>
      {leadsAllowed ? null : (
        <p className="text-sm text-muted-foreground">Lead capture starts on Starter.</p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor="leadAfter">Ask after this many messages</Label>
          <Input id="leadAfter" name="leadAfter" type="number" min={1} max={50} required defaultValue={afterMessages} className="h-10" />
          <FieldError messages={state.fieldErrors?.leadAfter} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="keywords">Intent keywords</Label>
          <Input id="keywords" name="keywords" defaultValue={keywords} className="h-10" placeholder="pricing, book, demo" />
          <FieldError messages={state.fieldErrors?.keywords} />
        </div>
      </div>
      <div className="grid gap-3">
        <p className="text-sm font-medium">Fields</p>
        <p className="text-sm text-muted-foreground">Name and email stay required. Add a custom key such as company.</p>
        {slots.map((field, index) => {
          const locked = field.key === "name" || field.key === "email";
          return (
            <div key={`${field.key}-${index}`} className="grid gap-2 sm:grid-cols-[1fr_1fr_8rem_auto] sm:items-end">
              <div className="grid gap-1.5">
                <Label htmlFor={`fieldKey${index}`}>Key</Label>
                <Input id={`fieldKey${index}`} name={`fieldKey${index}`} defaultValue={field.key} readOnly={locked} className="h-10" />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor={`fieldLabel${index}`}>Label</Label>
                <Input id={`fieldLabel${index}`} name={`fieldLabel${index}`} defaultValue={field.label} maxLength={40} className="h-10" />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor={`fieldType${index}`}>Type</Label>
                <select
                  id={`fieldType${index}`}
                  name={`fieldType${index}`}
                  defaultValue={field.type}
                  disabled={locked || field.key === "phone"}
                  className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm"
                >
                  <option value="text">Text</option>
                  <option value="email">Email</option>
                  <option value="tel">Phone</option>
                </select>
              </div>
              <label className="flex h-10 items-center gap-2 text-sm">
                <input type="checkbox" name={`fieldRequired${index}`} value="on" defaultChecked={field.required || locked} disabled={locked} />
                Required
              </label>
            </div>
          );
        })}
        <FieldError messages={state.fieldErrors?.fields} />
      </div>
      {webhooksAllowed ? (
        <div className="grid gap-1.5">
          <Label htmlFor="webhook">Webhook URL</Label>
          <Input id="webhook" name="webhook" type="url" defaultValue={webhook} placeholder="https://example.com/hooks/leads" className="h-10" />
          <FieldError messages={state.fieldErrors?.webhook} />
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Lead webhooks start on Pro.</p>
      )}
      <SubmitButton pendingLabel="Saving…">Save lead form</SubmitButton>
    </form>
  );
}
