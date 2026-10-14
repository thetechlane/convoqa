import "server-only";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";

const progressSchema = z.object({
  pagesFound: z.number().optional(),
  pagesDone: z.number().optional(),
  pagesFailed: z.number().optional(),
  currentUrl: z.string().nullable().optional(),
});

export type CrawlProgress = {
  status: string;
  pagesFound: number;
  pagesDone: number;
  pagesFailed: number;
  currentUrl: string | null;
  lastError: string | null;
};

/** Latest discover job for a bot. Jobs are service-role only, so call this after the membership check. */
export async function getCrawlProgress(botId: string): Promise<CrawlProgress | null> {
  const admin = createAdminClient();
  const result = await admin
    .from("jobs")
    .select("status, payload, last_error, created_at")
    .eq("bot_id", botId)
    .eq("kind", "discover")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (result.error) throw new Error(result.error.message);
  if (!result.data) return null;

  const payload = progressSchema.safeParse(result.data.payload);
  return {
    status: result.data.status,
    pagesFound: payload.success ? (payload.data.pagesFound ?? 0) : 0,
    pagesDone: payload.success ? (payload.data.pagesDone ?? 0) : 0,
    pagesFailed: payload.success ? (payload.data.pagesFailed ?? 0) : 0,
    currentUrl: payload.success ? (payload.data.currentUrl ?? null) : null,
    lastError: result.data.last_error,
  };
}
