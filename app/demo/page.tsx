import { Suspense } from "react";
import { headers } from "next/headers";
import Link from "next/link";
import { DemoChat } from "@/components/demo/demo-chat";
import { SiteHeader } from "@/components/site-header";
import { ensureDemoBot } from "@/lib/demo/bot";
import { isSchemaMissing, SCHEMA_MISSING_MESSAGE } from "@/lib/supabase/errors";

export const metadata = { title: "Demo" };

export default function DemoPage() {
  return (
    <div className="flex flex-1 flex-col">
      <Suspense fallback={<div className="h-14 border-b" />}>
        <SiteHeader />
      </Suspense>
      <main className="mx-auto grid w-full max-w-3xl gap-6 px-6 py-12">
        <div className="grid gap-2">
          <p className="text-sm text-muted-foreground">
            <Link href="/" className="hover:underline">
              Convoqa
            </Link>
          </p>
          <h1 className="text-3xl font-semibold tracking-tight">Try the demo</h1>
          <p className="text-sm text-muted-foreground">
            This bot answers only from a short Convoqa product note. It expires after seven days and is not part of a workspace.
          </p>
        </div>
        <Suspense fallback={<p className="text-sm text-muted-foreground">Opening the demo…</p>}>
          <DemoBody />
        </Suspense>
      </main>
    </div>
  );
}

async function DemoBody() {
  await headers();
  let botId: string | null = null;
  let problem: string | null = null;
  try {
    botId = (await ensureDemoBot()).id;
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    problem = message.startsWith("Set ")
      ? message
      : isSchemaMissing({ message })
        ? SCHEMA_MISSING_MESSAGE
        : "The demo could not be opened.";
  }
  if (!botId) return <p className="text-sm text-destructive">{problem}</p>;
  return <DemoChat botId={botId} />;
}
