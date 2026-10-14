"use client";

import { Button } from "@/components/ui/button";

function visibleMessage(error: Error) {
  if (
    error.message.startsWith("Set ") ||
    error.message.startsWith("Run supabase") ||
    error.message === "Could not load workspaces."
  ) {
    return error.message;
  }
  return "Something went wrong. Try again.";
}

export function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="mx-auto flex min-h-[50vh] w-full max-w-lg flex-col justify-center gap-4 px-6">
      <h1 className="text-xl font-semibold">This page did not load</h1>
      <p className="text-sm text-muted-foreground">{visibleMessage(error)}</p>
      {error.digest ? (
        <p className="font-mono text-xs text-muted-foreground">Ref {error.digest}</p>
      ) : null}
      <Button type="button" className="h-10 w-fit" onClick={reset}>
        Try again
      </Button>
    </div>
  );
}
