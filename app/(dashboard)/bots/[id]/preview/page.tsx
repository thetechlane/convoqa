import Link from "next/link";
import Script from "next/script";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { requireBot } from "@/lib/bots/queries";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { bot } = await requireBot(id);
  return { title: `Preview ${bot.name}` };
}

function installOrigin() {
  const raw = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!raw) return null;
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

export default async function PreviewPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { bot } = await requireBot(id);
  const origin = installOrigin();

  return (
    <div className="grid gap-6">
      <div>
        <p className="text-sm text-muted-foreground">
          <Link href={`/bots/${bot.id}`} className="hover:underline">
            {bot.name}
          </Link>
        </p>
        <h1 className="text-2xl font-semibold tracking-tight">Preview</h1>
        <p className="text-sm text-muted-foreground">
          This page loads the same install script a website uses. Open the launcher in the corner.
        </p>
      </div>
      {origin ? (
        <Script src={`${origin}/widget.js`} data-bot-id={bot.id} strategy="afterInteractive" />
      ) : (
        <Alert>
          <AlertDescription>Set NEXT_PUBLIC_APP_URL.</AlertDescription>
        </Alert>
      )}
    </div>
  );
}
