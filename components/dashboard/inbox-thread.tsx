"use client";

import { useActionState } from "react";
import { SubmitButton } from "@/components/submit-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Label } from "@/components/ui/label";
import { releaseTakeover, sendAgentReply, takeOver, type InboxState } from "@/server/actions/inbox";

const initialState: InboxState = {};

function Feedback({ state }: { state: InboxState }) {
  if (state.error) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{state.error}</AlertDescription>
      </Alert>
    );
  }
  if (state.message) {
    return (
      <Alert>
        <AlertDescription>{state.message}</AlertDescription>
      </Alert>
    );
  }
  return null;
}

export function InboxThread({
  botId,
  conversationId,
  takenOver,
  channel,
}: {
  botId: string;
  conversationId: string;
  takenOver: boolean;
  channel: string;
}) {
  const [takeState, takeAction] = useActionState(takeOver, initialState);
  const [releaseState, releaseAction] = useActionState(releaseTakeover, initialState);
  const [replyState, replyAction] = useActionState(sendAgentReply, initialState);

  return (
    <div className="grid gap-4">
      {takenOver ? (
        <form action={releaseAction} className="grid gap-3">
          <input type="hidden" name="botId" value={botId} />
          <input type="hidden" name="conversationId" value={conversationId} />
          <Feedback state={releaseState} />
          <SubmitButton variant="outline" pendingLabel="Handing back…">
            Hand back to the bot
          </SubmitButton>
        </form>
      ) : (
        <form action={takeAction} className="grid gap-3">
          <input type="hidden" name="botId" value={botId} />
          <input type="hidden" name="conversationId" value={conversationId} />
          <Feedback state={takeState} />
          <SubmitButton pendingLabel="Taking over…">Take over</SubmitButton>
        </form>
      )}
      <form action={replyAction} className="grid gap-3">
        <input type="hidden" name="botId" value={botId} />
        <input type="hidden" name="conversationId" value={conversationId} />
        <Feedback state={replyState} />
        <div className="grid gap-1.5">
          <Label htmlFor="agent-message">Reply as a teammate</Label>
          <textarea
            id="agent-message"
            name="message"
            required
            rows={3}
            maxLength={4000}
            className="rounded-lg border border-input bg-transparent px-3 py-2 text-sm"
            placeholder={channel === "whatsapp" ? "This is sent on WhatsApp." : "The visitor sees this in the widget."}
          />
        </div>
        <SubmitButton pendingLabel="Sending…">Send reply</SubmitButton>
      </form>
    </div>
  );
}
