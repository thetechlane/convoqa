import "server-only";
import { DEMO_FACTS, DEMO_TTL_MS } from "@/lib/demo/facts";
import { captureException } from "@/lib/observability/errors";
import { createAdminClient } from "@/lib/supabase/admin";

const DEMO_NAME = "Convoqa demo";

export async function ensureDemoBot() {
  const admin = createAdminClient();
  const now = new Date();
  const existing = await admin
    .from("bots")
    .select("id, demo_expires_at")
    .eq("is_demo", true)
    .gt("demo_expires_at", now.toISOString())
    .order("created_at", { ascending: false })
    .limit(1);
  if (existing.error) throw new Error(existing.error.message);
  const current = existing.data?.[0];
  if (current) return { id: current.id };

  const expires = new Date(now.getTime() + DEMO_TTL_MS).toISOString();
  const created = await admin
    .from("bots")
    .insert({
      workspace_id: null,
      name: DEMO_NAME,
      status: "ready",
      is_demo: true,
      demo_expires_at: expires,
      persona: "You explain Convoqa in plain language.",
      tone: "Clear and brief",
      welcome_message: "Ask how Convoqa works, or which plan fits.",
      fallback_message: "I can only answer from the Convoqa product notes on this page.",
    })
    .select("id")
    .single();
  if (created.error || !created.data) {
    throw new Error(created.error?.message ?? "The demo could not be created.");
  }

  const source = await admin.from("sources").insert({
    workspace_id: null,
    bot_id: created.data.id,
    kind: "qa",
    title: "Convoqa product notes",
    body: DEMO_FACTS,
    status: "ready",
  });
  if (source.error) throw new Error(source.error.message);

  const job = await admin.from("jobs").insert({
    workspace_id: null,
    bot_id: created.data.id,
    kind: "demo_expire",
    run_after: expires,
    payload: { botId: created.data.id },
  });
  if (job.error) captureException(new Error(job.error.message), { action: "demo-expire-queue" });
  return { id: created.data.id };
}
