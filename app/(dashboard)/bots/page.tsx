import Link from "next/link";
import { CreateBotForm } from "@/components/dashboard/create-bot-form";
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
import { listBots } from "@/lib/bots/queries";

export const metadata = { title: "Home" };

const PAGE_ERRORS: Record<string, string> = {
  workspace: "That workspace is not on your account.",
  bot: "That bot is not in this workspace.",
};

const STATUS_LABEL = {
  draft: "Draft",
  crawling: "Training",
  ready: "Ready",
  error: "Needs attention",
  paused: "Paused",
} as const;

export default async function BotsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { active, bots } = await listBots();
  const params = await searchParams;
  const notice = params.error ? PAGE_ERRORS[params.error] : undefined;
  const plan = PLANS[active.workspace.plan];
  const atBotLimit = bots.length >= plan.bots;

  return (
    <div className="grid gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{active.workspace.name}</h1>
        <p className="text-sm text-muted-foreground">
          {active.role === "owner" ? "Owner" : "Member"} · {plan.name} plan · {bots.length} of{" "}
          {plan.bots} {plan.bots === 1 ? "bot" : "bots"}
        </p>
      </div>
      {notice ? (
        <Alert variant="destructive">
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}
      {bots.length > 0 ? (
        <ul className="grid gap-3">
          {bots.map((bot) => (
            <li key={bot.id}>
              <Link
                href={`/bots/${bot.id}`}
                className="flex items-center justify-between gap-3 rounded-xl border px-4 py-3 hover:bg-muted"
              >
                <span>
                  <span className="font-medium">{bot.name}</span>
                  {bot.website_url ? (
                    <span className="mt-1 block truncate text-sm text-muted-foreground">
                      {bot.website_url}
                    </span>
                  ) : null}
                </span>
                <Badge variant="outline">{STATUS_LABEL[bot.status]}</Badge>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>No bots yet</CardTitle>
            <CardDescription>
              Create a bot, then train it on a website, a PDF, a DOCX, or a written answer.
            </CardDescription>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            The {plan.name} plan includes {plan.bots} {plan.bots === 1 ? "bot" : "bots"},{" "}
            {plan.messagesPerMonth.toLocaleString("en-US")} messages a month, and{" "}
            {plan.pages.toLocaleString("en-US")} pages.
          </CardContent>
        </Card>
      )}
      {atBotLimit ? (
        <p className="text-sm text-muted-foreground">
          This plan has no room for another bot. Remove one to create a new bot.
        </p>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>New bot</CardTitle>
            <CardDescription>
              A website crawl stays on that site, skips login and checkout pages, and follows
              robots.txt.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <CreateBotForm />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
