"use client";

import { useActionState } from "react";
import {
  addAnswer,
  startCrawl,
  uploadSource,
  type BotFormState,
} from "@/server/actions/bots";
import { SubmitButton } from "@/components/submit-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const initialState: BotFormState = {};

const fieldClass =
  "min-h-28 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

function FormError({ state }: { state: BotFormState }) {
  if (!state.error && !state.message) return null;
  return (
    <Alert variant={state.error ? "destructive" : "default"}>
      <AlertDescription>{state.error ?? state.message}</AlertDescription>
    </Alert>
  );
}

export function CrawlForm({ botId, websiteUrl }: { botId: string; websiteUrl: string | null }) {
  const [state, action] = useActionState(startCrawl, initialState);
  return (
    <form action={action} className="grid gap-4">
      <FormError state={state} />
      <input type="hidden" name="botId" value={botId} />
      <div className="grid gap-1.5">
        <Label htmlFor="websiteUrl">Website</Label>
        <Input
          id="websiteUrl"
          name="websiteUrl"
          type="url"
          required
          defaultValue={websiteUrl ?? ""}
          className="h-10"
          placeholder="https://example.com"
          aria-invalid={Boolean(state.fieldErrors?.websiteUrl)}
        />
        {state.fieldErrors?.websiteUrl?.[0] ? (
          <p className="text-sm text-destructive">{state.fieldErrors.websiteUrl[0]}</p>
        ) : null}
      </div>
      <SubmitButton pendingLabel="Queuing…">Crawl website</SubmitButton>
    </form>
  );
}

export function UploadForm({ botId }: { botId: string }) {
  const [state, action] = useActionState(uploadSource, initialState);
  return (
    <form action={action} className="grid gap-4">
      <FormError state={state} />
      <input type="hidden" name="botId" value={botId} />
      <div className="grid gap-1.5">
        <Label htmlFor="file">PDF or DOCX</Label>
        <Input
          id="file"
          name="file"
          type="file"
          required
          accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          className="h-10"
          aria-invalid={Boolean(state.fieldErrors?.file)}
        />
        <p className="text-sm text-muted-foreground">Up to 10 MB.</p>
        {state.fieldErrors?.file?.[0] ? (
          <p className="text-sm text-destructive">{state.fieldErrors.file[0]}</p>
        ) : null}
      </div>
      <SubmitButton pendingLabel="Uploading…">Add file</SubmitButton>
    </form>
  );
}

export function AnswerForm({ botId }: { botId: string }) {
  const [state, action] = useActionState(addAnswer, initialState);
  return (
    <form action={action} className="grid gap-4">
      <FormError state={state} />
      <input type="hidden" name="botId" value={botId} />
      <div className="grid gap-1.5">
        <Label htmlFor="question">Question</Label>
        <Input
          id="question"
          name="question"
          required
          maxLength={300}
          className="h-10"
          aria-invalid={Boolean(state.fieldErrors?.question)}
        />
        {state.fieldErrors?.question?.[0] ? (
          <p className="text-sm text-destructive">{state.fieldErrors.question[0]}</p>
        ) : null}
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="answer">Answer</Label>
        <textarea
          id="answer"
          name="answer"
          required
          maxLength={20000}
          className={fieldClass}
          aria-invalid={Boolean(state.fieldErrors?.answer)}
        />
        {state.fieldErrors?.answer?.[0] ? (
          <p className="text-sm text-destructive">{state.fieldErrors.answer[0]}</p>
        ) : null}
      </div>
      <SubmitButton pendingLabel="Saving…">Add answer</SubmitButton>
    </form>
  );
}
