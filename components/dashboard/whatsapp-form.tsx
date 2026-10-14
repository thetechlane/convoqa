"use client";

import { useActionState } from "react";
import { SubmitButton } from "@/components/submit-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Label } from "@/components/ui/label";
import { connectWhatsapp, disconnectWhatsapp, type WhatsappState } from "@/server/actions/whatsapp";

const initialState: WhatsappState = {};

function Feedback({ state }: { state: WhatsappState }) {
  if (!state.error && !state.message) return null;
  return (
    <Alert variant={state.error ? "destructive" : "default"}>
      <AlertDescription>{state.error ?? state.message}</AlertDescription>
    </Alert>
  );
}

export function WhatsappForm({
  botId,
  connected,
  allowed,
}: {
  botId: string;
  connected: boolean;
  allowed: boolean;
}) {
  const [connectState, connectAction] = useActionState(connectWhatsapp, initialState);
  const [disconnectState, disconnectAction] = useActionState(disconnectWhatsapp, initialState);

  return (
    <div className="grid gap-4">
      <form action={connectAction} className="grid gap-3">
        <input type="hidden" name="botId" value={botId} />
        <Feedback state={connectState} />
        <div className="grid gap-1.5">
          <Label htmlFor="phoneNumberId">Phone number id</Label>
          <input id="phoneNumberId" name="phoneNumberId" required autoComplete="off" className="h-10 rounded-lg border border-input bg-transparent px-3 text-sm" />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="wabaId">WhatsApp business account id</Label>
          <input id="wabaId" name="wabaId" required autoComplete="off" className="h-10 rounded-lg border border-input bg-transparent px-3 text-sm" />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="displayPhone">Display phone</Label>
          <input id="displayPhone" name="displayPhone" required autoComplete="off" className="h-10 rounded-lg border border-input bg-transparent px-3 text-sm" />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="accessToken">Access token</Label>
          <input id="accessToken" name="accessToken" type="password" required autoComplete="off" className="h-10 rounded-lg border border-input bg-transparent px-3 text-sm" />
          <p className="text-sm text-muted-foreground">The token is write-only. It is encrypted and is not shown again.</p>
        </div>
        <SubmitButton disabled={!allowed} pendingLabel="Connecting…">
          {connected ? "Replace connection" : "Connect WhatsApp"}
        </SubmitButton>
      </form>
      {connected ? (
        <form action={disconnectAction} className="grid gap-3">
          <input type="hidden" name="botId" value={botId} />
          <Feedback state={disconnectState} />
          <SubmitButton variant="outline" pendingLabel="Disconnecting…">
            Disconnect
          </SubmitButton>
        </form>
      ) : null}
    </div>
  );
}
