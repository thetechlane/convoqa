"use client";

import { useActionState } from "react";
import { SubmitButton } from "@/components/submit-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { updateAssistant, type BotFormState } from "@/server/actions/bots";

const initialState: BotFormState = {};

const fieldClass =
  "min-h-24 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

function FieldError({ messages }: { messages?: string[] }) {
  const message = messages?.[0];
  if (!message) return null;
  return <p className="text-sm text-destructive">{message}</p>;
}

export function AssistantForm({
  botId,
  persona,
  tone,
  welcomeMessage,
  fallbackMessage,
  suggestions,
}: {
  botId: string;
  persona: string;
  tone: string;
  welcomeMessage: string;
  fallbackMessage: string;
  suggestions: string[];
}) {
  const [state, action] = useActionState(updateAssistant, initialState);
  return (
    <form action={action} className="grid gap-4">
      {state.error || state.message ? (
        <Alert variant={state.error ? "destructive" : "default"}>
          <AlertDescription>{state.error ?? state.message}</AlertDescription>
        </Alert>
      ) : null}
      <input type="hidden" name="botId" value={botId} />
      <div className="grid gap-1.5">
        <Label htmlFor="persona">Persona</Label>
        <textarea
          id="persona"
          name="persona"
          defaultValue={persona}
          maxLength={2000}
          className={fieldClass}
          placeholder="You help visitors of a dental clinic."
          aria-invalid={Boolean(state.fieldErrors?.persona)}
        />
        <FieldError messages={state.fieldErrors?.persona} />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="tone">Tone</Label>
        <Input
          id="tone"
          name="tone"
          required
          defaultValue={tone || "friendly"}
          maxLength={40}
          className="h-10"
          aria-invalid={Boolean(state.fieldErrors?.tone)}
        />
        <FieldError messages={state.fieldErrors?.tone} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor="welcomeMessage">Welcome</Label>
          <textarea
            id="welcomeMessage"
            name="welcomeMessage"
            required
            defaultValue={welcomeMessage}
            maxLength={500}
            className={fieldClass}
            aria-invalid={Boolean(state.fieldErrors?.welcomeMessage)}
          />
          <FieldError messages={state.fieldErrors?.welcomeMessage} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="fallbackMessage">Fallback</Label>
          <textarea
            id="fallbackMessage"
            name="fallbackMessage"
            required
            defaultValue={fallbackMessage}
            maxLength={1000}
            className={fieldClass}
            aria-invalid={Boolean(state.fieldErrors?.fallbackMessage)}
          />
          <FieldError messages={state.fieldErrors?.fallbackMessage} />
        </div>
      </div>
      <fieldset className="grid gap-2">
        <legend className="text-sm font-medium">Suggested questions</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {[0, 1, 2, 3].map((index) => (
            <Input
              key={index}
              name={`suggestion${index}`}
              defaultValue={suggestions[index] ?? ""}
              maxLength={200}
              className="h-10"
              placeholder={index === 0 ? "What are your hours?" : ""}
              aria-label={`Suggested question ${index + 1}`}
            />
          ))}
        </div>
        <FieldError messages={state.fieldErrors?.suggestedQuestions} />
      </fieldset>
      <div>
        <SubmitButton pendingLabel="Saving…">Save assistant</SubmitButton>
      </div>
    </form>
  );
}
