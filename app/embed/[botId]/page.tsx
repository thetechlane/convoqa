import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { WidgetFrame } from "@/components/widget/frame";
import { botIdSchema } from "@/lib/validators/bot";

export const metadata: Metadata = {
  title: "Chat",
  robots: { index: false, follow: false },
};

export default function EmbedPage({
  params,
}: {
  params: Promise<{ botId: string }>;
}) {
  return (
    <Suspense
      fallback={
        <main className="grid h-dvh place-items-center bg-background p-6 text-sm text-muted-foreground">
          Connecting…
        </main>
      }
    >
      <EmbedFrame params={params} />
    </Suspense>
  );
}

async function EmbedFrame({ params }: { params: Promise<{ botId: string }> }) {
  const { botId } = await params;
  if (!botIdSchema.safeParse(botId).success) notFound();
  return <WidgetFrame botId={botId} />;
}
