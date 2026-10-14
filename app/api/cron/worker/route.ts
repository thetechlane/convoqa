import { sweepExpiredPlans } from "@/lib/billing/apply";
import { sweepExpiredDemos } from "@/lib/demo/expire";
import { runWorker } from "@/lib/jobs/worker";
import { captureException } from "@/lib/observability/errors";
import { createAdminClient } from "@/lib/supabase/admin";

function safeMessage(error: unknown, fallback: string) {
  const message = error instanceof Error ? error.message : "";
  if (message.startsWith("Set ")) return message;
  if (message === "The billing sweep failed.") return message;
  if (message === "The demo sweep failed.") return message;
  if (message.toLowerCase().includes("claim_jobs")) {
    return "Run supabase/migrations/0002_crawl.sql in the Supabase SQL editor, then retry.";
  }
  return fallback;
}

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return new Response("Set CRON_SECRET.", { status: 500 });
  }
  if (request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("Unauthorized.", { status: 401 });
  }

  let claimed = 0;
  let downgraded = 0;
  let expiredDemos = 0;
  let failure: string | null = null;

  try {
    claimed = (await runWorker()).claimed;
  } catch (error) {
    captureException(error, { action: "cron-worker" });
    failure = safeMessage(error, "The worker failed.");
  }

  try {
    downgraded = (await sweepExpiredPlans()).downgraded;
  } catch (error) {
    captureException(error, { action: "billing-sweep" });
    failure = failure ?? safeMessage(error, "The billing sweep failed.");
  }

  try {
    expiredDemos = await sweepExpiredDemos(createAdminClient());
  } catch (error) {
    captureException(error, { action: "demo-sweep" });
    failure = failure ?? safeMessage(error, "The demo sweep failed.");
  }

  if (failure) return new Response(failure, { status: 500 });
  return Response.json({ claimed, downgraded, expiredDemos });
}
