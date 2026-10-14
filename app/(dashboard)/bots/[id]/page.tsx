import Link from "next/link";
import { AssistantForm } from "@/components/dashboard/assistant-form";
import {
  AnswerForm,
  CrawlForm,
  UploadForm,
} from "@/components/dashboard/bot-training-forms";
import { CopyLink } from "@/components/dashboard/copy-link";
import { CrawlRunner } from "@/components/dashboard/crawl-runner";
import { LeadSettingsForm } from "@/components/dashboard/lead-form";
import { WidgetSettingsForm } from "@/components/dashboard/widget-form";
import { SubmitButton } from "@/components/submit-button";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { PLANS } from "@/lib/billing/plans";
import { requireBot } from "@/lib/bots/queries";
import { getCrawlProgress } from "@/lib/jobs/progress";
import { readLeadFields } from "@/lib/leads/fields";
import { friendlyDatabaseError } from "@/lib/supabase/errors";
import { readSuggestedQuestions } from "@/lib/validators/bot";
import { readColor, readLauncher, readPosition } from "@/lib/widget/appearance";
import { installSnippet } from "@/lib/widget/snippet";
import { deleteBot, deleteSource, recrawlBot, resyncSource } from "@/server/actions/bots";

const STATUS_LABEL = {
  draft: "Draft",
  crawling: "Training",
  ready: "Ready",
  error: "Needs attention",
  paused: "Paused",
  pending: "Queued",
  fetching: "Reading",
  skipped: "Skipped",
} as const;

const KIND_LABEL = {
  url: "Page",
  pdf: "PDF",
  docx: "DOCX",
  qa: "Q&A",
} as const;

const NOTICES: Record<string, string> = {
  crawl: "The bot was saved, but the crawl did not start. Check SUPABASE_SERVICE_ROLE_KEY, then crawl the website again.",
  queue: "That training job did not queue. Check SUPABASE_SERVICE_ROLE_KEY and try again.",
  source: "That source is not on this bot.",
  delete: "That item could not be removed.",
};

const MESSAGES: Record<string, string> = {
  resync: "Re-sync queued.",
  recrawl: "Re-crawl queued.",
  deleted: "Source removed.",
};

function installOrigin() {
  const raw = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!raw) return null;
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

function visibleJobError(lastError: string | null) {
  if (!lastError) return null;
  const friendly = friendlyDatabaseError({ message: lastError });
  if (friendly !== "Something went wrong. Try again.") return friendly;
  if (lastError.length > 240) return null;
  if (/sql|syntax|column|relation|stack/i.test(lastError)) return null;
  return lastError;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { bot } = await requireBot(id);
  return { title: bot.name };
}

export default async function BotPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; message?: string }>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const { active, bot, sources } = await requireBot(id);
  const plan = PLANS[active.workspace.plan];
  const origin = installOrigin();
  const training =
    bot.status === "crawling" ||
    sources.some((source) => source.status === "pending" || source.status === "fetching");

  let progress: Awaited<ReturnType<typeof getCrawlProgress>> = null;
  let progressNote: string | null = null;
  try {
    progress = await getCrawlProgress(bot.id);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    progressNote = message.startsWith("Set ")
      ? message
      : "Crawl progress needs the service role key and migration 0002.";
  }

  const notice = query.error ? NOTICES[query.error] : undefined;
  const message = query.message ? MESSAGES[query.message] : undefined;
  const crawlError = visibleJobError(progress?.lastError ?? null);

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm text-muted-foreground">
            <Link href="/bots" className="hover:underline">
              Bots
            </Link>
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">{bot.name}</h1>
          <p className="text-sm text-muted-foreground">
            {STATUS_LABEL[bot.status]} · {plan.pages.toLocaleString("en-US")} page limit on this
            plan
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild>
            <Link href={`/bots/${bot.id}/chat`}>Test chat</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href={`/bots/${bot.id}/preview`}>Preview</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href={`/bots/${bot.id}/leads`}>Leads</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href={`/bots/${bot.id}/inbox`}>Inbox</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href={`/bots/${bot.id}/analytics`}>Analytics</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href={`/bots/${bot.id}/unanswered`}>Unanswered</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href={`/bots/${bot.id}/whatsapp`}>WhatsApp</Link>
          </Button>
          <Badge variant="outline">{STATUS_LABEL[bot.status]}</Badge>
        </div>
      </div>

      {notice ? (
        <Alert variant="destructive">
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}
      {message ? (
        <Alert>
          <AlertDescription>{message}</AlertDescription>
        </Alert>
      ) : null}
      {progressNote ? (
        <Alert variant="destructive">
          <AlertDescription>{progressNote}</AlertDescription>
        </Alert>
      ) : null}
      {crawlError ? (
        <Alert variant="destructive">
          <AlertDescription>{crawlError}</AlertDescription>
        </Alert>
      ) : null}

      <CrawlRunner botId={bot.id} active={training} />

      {progress ? (
        <Card>
          <CardHeader>
            <CardTitle>Crawl</CardTitle>
            <CardDescription>
              {progress.pagesFound} pages found, {progress.pagesDone} trained,{" "}
              {progress.pagesFailed} skipped or failed.
            </CardDescription>
          </CardHeader>
          {progress.currentUrl ? (
            <CardContent className="truncate text-sm text-muted-foreground">
              {progress.currentUrl}
            </CardContent>
          ) : null}
        </Card>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>Website</CardTitle>
            <CardDescription>
              Same host only. Login, account, cart, checkout, and asset links are skipped.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <CrawlForm botId={bot.id} websiteUrl={bot.website_url} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>File</CardTitle>
            <CardDescription>PDF and DOCX are stored privately, then trained.</CardDescription>
          </CardHeader>
          <CardContent>
            <UploadForm botId={bot.id} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Answer</CardTitle>
            <CardDescription>Teach one question and the answer to give.</CardDescription>
          </CardHeader>
          <CardContent>
            <AnswerForm botId={bot.id} />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Assistant</CardTitle>
          <CardDescription>
            Persona, tone, welcome, fallback, and up to four suggested questions. Test chat uses
            these.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <AssistantForm
            botId={bot.id}
            persona={bot.persona}
            tone={bot.tone}
            welcomeMessage={bot.welcome_message}
            fallbackMessage={bot.fallback_message}
            suggestions={readSuggestedQuestions(bot.suggested_questions)}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Install</CardTitle>
          <CardDescription>
            Paste this script on the website where the bot should appear. The launcher stays out of the way until a visitor opens it.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {origin ? (
            <CopyLink url={installSnippet(origin, bot.id)} label="Install snippet" multiline />
          ) : (
            <p className="text-sm text-muted-foreground">Set NEXT_PUBLIC_APP_URL.</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Widget</CardTitle>
          <CardDescription>
            Color, position, launcher, and the websites allowed to load this bot. The dashboard preview is always allowed.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <WidgetSettingsForm
            botId={bot.id}
            color={readColor(bot.primary_color)}
            position={readPosition(bot.position)}
            launcher={readLauncher(bot.launcher_text)}
            avatar={bot.avatar_url ?? ""}
            domains={bot.allowed_domains.join("\n")}
            showBranding={bot.show_branding}
            brandingRequired={plan.brandingRequired}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Leads</CardTitle>
          <CardDescription>
            The form opens after a few messages, on a keyword, or when the bot does not know the answer. A full message cap still asks for contact details.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <LeadSettingsForm
            botId={bot.id}
            enabled={bot.lead_capture_enabled}
            leadsAllowed={plan.leads}
            afterMessages={bot.lead_after_messages}
            keywords={bot.lead_intent_keywords.join(", ")}
            fields={readLeadFields(bot.lead_fields)}
            webhook={bot.lead_webhook_url ?? ""}
            webhooksAllowed={plan.webhooks}
          />
        </CardContent>
      </Card>

      <section className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Sources</h2>
          <form action={recrawlBot}>
            <input type="hidden" name="botId" value={bot.id} />
            <SubmitButton variant="outline" pendingLabel="Queuing…">
              Re-crawl all
            </SubmitButton>
          </form>
        </div>
        {sources.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing has been trained yet.</p>
        ) : (
          <ul className="divide-y rounded-xl border">
            {sources.map((source) => (
              <li
                key={source.id}
                className="grid gap-3 px-4 py-3 sm:grid-cols-[1fr_auto] sm:items-center"
              >
                <div className="min-w-0">
                  <p className="font-medium">{source.title}</p>
                  <p className="text-sm text-muted-foreground">
                    {KIND_LABEL[source.kind]} · {STATUS_LABEL[source.status]}
                  </p>
                  {source.url ? (
                    <p className="truncate text-sm text-muted-foreground">{source.url}</p>
                  ) : null}
                  {source.error ? (
                    <p className="text-sm text-destructive">{source.error}</p>
                  ) : null}
                </div>
                <div className="flex gap-2">
                  <form action={resyncSource}>
                    <input type="hidden" name="botId" value={bot.id} />
                    <input type="hidden" name="sourceId" value={source.id} />
                    <SubmitButton variant="outline" pendingLabel="Queuing…">
                      Re-sync
                    </SubmitButton>
                  </form>
                  <form action={deleteSource}>
                    <input type="hidden" name="botId" value={bot.id} />
                    <input type="hidden" name="sourceId" value={source.id} />
                    <SubmitButton variant="destructive" pendingLabel="Removing…">
                      Remove
                    </SubmitButton>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <form action={deleteBot}>
        <input type="hidden" name="botId" value={bot.id} />
        <SubmitButton variant="destructive" pendingLabel="Deleting…">
          Delete bot
        </SubmitButton>
      </form>
    </div>
  );
}
