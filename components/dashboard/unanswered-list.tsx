"use client";

import { useActionState } from "react";
import { SubmitButton } from "@/components/submit-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Label } from "@/components/ui/label";
import { dismissUnanswered, trainUnanswered, type UnansweredState } from "@/server/actions/unanswered";

const initialState: UnansweredState = {};

function Feedback({ state }: { state: UnansweredState }) {
  if (!state.error && !state.message) return null;
  return (
    <Alert variant={state.error ? "destructive" : "default"}>
      <AlertDescription>{state.error ?? state.message}</AlertDescription>
    </Alert>
  );
}

function QuestionCard({
  botId,
  id,
  question,
}: {
  botId: string;
  id: string;
  question: string;
}) {
  const [dismissState, dismissAction] = useActionState(dismissUnanswered, initialState);
  const [trainState, trainAction] = useActionState(trainUnanswered, initialState);

  return (
    <article className="grid gap-3 rounded-xl border p-4">
      <p className="text-sm">{question}</p>
      <form action={trainAction} className="grid gap-3">
        <input type="hidden" name="botId" value={botId} />
        <input type="hidden" name="unansweredId" value={id} />
        <Feedback state={trainState} />
        <div className="grid gap-1.5">
          <Label htmlFor={`answer-${id}`}>Answer</Label>
          <textarea
            id={`answer-${id}`}
            name="answer"
            required
            rows={3}
            maxLength={20000}
            className="rounded-lg border border-input bg-transparent px-3 py-2 text-sm"
          />
        </div>
        <SubmitButton pendingLabel="Saving…">Add answer</SubmitButton>
      </form>
      <form action={dismissAction} className="grid gap-3">
        <input type="hidden" name="botId" value={botId} />
        <input type="hidden" name="unansweredId" value={id} />
        <Feedback state={dismissState} />
        <SubmitButton variant="outline" pendingLabel="Dismissing…">
          Dismiss
        </SubmitButton>
      </form>
    </article>
  );
}

export function UnansweredList({
  botId,
  questions,
}: {
  botId: string;
  questions: { id: string; question: string }[];
}) {
  if (questions.length === 0) {
    return <p className="text-sm text-muted-foreground">No open questions.</p>;
  }
  return (
    <div className="grid gap-4">
      {questions.map((question) => (
        <QuestionCard key={question.id} botId={botId} id={question.id} question={question.question} />
      ))}
    </div>
  );
}
