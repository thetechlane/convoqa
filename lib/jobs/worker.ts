import "server-only";
import { WORKER_BATCH } from "@/lib/crawl/constants";
import { PermanentFetchError } from "@/lib/crawl/http";
import { PermanentJobError, runJob, settleBot } from "@/lib/jobs/crawl";
import { captureException } from "@/lib/observability/errors";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/database.types";

type JobRow = Database["public"]["Tables"]["jobs"]["Row"];

function retryDelayMs(attempts: number) {
  return Math.min(attempts, 5) * 20_000;
}

async function finishJob(
  admin: ReturnType<typeof createAdminClient>,
  job: JobRow,
) {
  try {
    await runJob(admin, job);
    const saved = await admin
      .from("jobs")
      .update({ status: "succeeded", locked_at: null, last_error: null })
      .eq("id", job.id);
    if (saved.error) throw new Error(saved.error.message);
  } catch (error) {
    const message = (error instanceof Error ? error.message : "The job failed.").slice(0, 500);
    const permanent = error instanceof PermanentJobError || error instanceof PermanentFetchError;
    const failed = permanent || job.attempts >= job.max_attempts;
    const saved = await admin
      .from("jobs")
      .update({
        status: failed ? "failed" : "queued",
        locked_at: null,
        last_error: message,
        run_after: new Date(Date.now() + (failed ? 0 : retryDelayMs(job.attempts))).toISOString(),
      })
      .eq("id", job.id);
    if (!permanent) {
      captureException(error, { action: "job", jobId: job.id, kind: job.kind });
    }
    if (saved.error) captureException(new Error(saved.error.message), { action: "job-status" });
  }
}

/**
 * Claim and run a few queued jobs. Cron passes no workspace so it drains every
 * account. The dashboard passes a workspace after the membership check.
 */
export async function runWorker(options?: { workspaceId?: string; limit?: number }) {
  const admin = createAdminClient();
  const limit = Math.min(Math.max(options?.limit ?? WORKER_BATCH, 1), 10);
  const claimed = await admin.rpc("claim_jobs", {
    p_limit: limit,
    p_workspace_id: options?.workspaceId ?? null,
  });
  if (claimed.error) throw new Error(claimed.error.message);

  const jobs = claimed.data ?? [];
  await Promise.all(jobs.map((job) => finishJob(admin, job)));

  const botIds = [...new Set(jobs.flatMap((job) => (job.bot_id ? [job.bot_id] : [])))];
  for (const botId of botIds) {
    await settleBot(admin, botId);
  }

  return { claimed: jobs.length };
}
