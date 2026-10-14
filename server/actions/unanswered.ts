"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { captureException } from "@/lib/observability/errors";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSchemaMissing, SCHEMA_MISSING_MESSAGE } from "@/lib/supabase/errors";
import { createClient } from "@/lib/supabase/server";
import { answerSchema, botIdSchema } from "@/lib/validators/bot";
import { requireWorkspace } from "@/lib/workspace/queries";

export type UnansweredState = { error?: string; message?: string };

async function ownedQuestion(botId: string, unansweredId: string) {
  const parsedBot = botIdSchema.safeParse(botId);
  const parsedId = z.uuid().safeParse(unansweredId);
  if (!parsedBot.success || !parsedId.success) return null;
  const { active } = await requireWorkspace();
  const supabase = await createClient();
  const row = await supabase
    .from("unanswered_questions")
    .select("id, question, status, bot_id")
    .eq("id", parsedId.data)
    .eq("bot_id", parsedBot.data)
    .eq("workspace_id", active.workspaceId)
    .maybeSingle();
  if (row.error || !row.data) return null;
  return { active, supabase, botId: parsedBot.data, question: row.data };
}

export async function dismissUnanswered(
  _state: UnansweredState,
  formData: FormData,
): Promise<UnansweredState> {
  const owned = await ownedQuestion(String(formData.get("botId") ?? ""), String(formData.get("unansweredId") ?? ""));
  if (!owned) return { error: "That question is not on this bot." };
  if (owned.question.status !== "open") return { error: "That question is no longer open." };
  const saved = await owned.supabase
    .from("unanswered_questions")
    .update({ status: "dismissed" })
    .eq("id", owned.question.id);
  if (saved.error) return { error: "The question could not be dismissed." };
  revalidatePath(`/bots/${owned.botId}/unanswered`);
  return { message: "Question dismissed." };
}

export async function trainUnanswered(
  _state: UnansweredState,
  formData: FormData,
): Promise<UnansweredState> {
  const owned = await ownedQuestion(String(formData.get("botId") ?? ""), String(formData.get("unansweredId") ?? ""));
  if (!owned) return { error: "That question is not on this bot." };
  if (owned.question.status !== "open") return { error: "That question is no longer open." };
  const answer = answerSchema.safeParse(formData.get("answer"));
  if (!answer.success) return { error: answer.error.issues[0]?.message ?? "Enter an answer." };

  const title = owned.question.question.trim().slice(0, 300) || "Question";
  const body = `Question: ${owned.question.question.trim().slice(0, 4000)}\n\nAnswer: ${answer.data}`;
  const inserted = await owned.supabase
    .from("sources")
    .insert({
      workspace_id: owned.active.workspaceId,
      bot_id: owned.botId,
      kind: "qa",
      title,
      body,
      status: "pending",
    })
    .select("id")
    .single();
  if (inserted.error || !inserted.data) {
    if (inserted.error && isSchemaMissing(inserted.error)) return { error: SCHEMA_MISSING_MESSAGE };
    return { error: "The answer could not be saved." };
  }

  try {
    const admin = createAdminClient();
    const queued = await admin.from("jobs").insert({
      workspace_id: owned.active.workspaceId,
      bot_id: owned.botId,
      kind: "embed_source",
      payload: { sourceId: inserted.data.id },
    });
    if (queued.error) throw new Error(queued.error.message);
    const crawling = await owned.supabase.from("bots").update({ status: "crawling" }).eq("id", owned.botId);
    if (crawling.error) throw new Error(crawling.error.message);
  } catch (error) {
    await owned.supabase.from("sources").delete().eq("id", inserted.data.id);
    const message = error instanceof Error ? error.message : "";
    if (message.startsWith("Set ")) return { error: message };
    captureException(error, { action: "train-unanswered" });
    return { error: "The answer was not queued for training." };
  }

  const trained = await owned.supabase
    .from("unanswered_questions")
    .update({ status: "trained", trained_source_id: inserted.data.id })
    .eq("id", owned.question.id);
  if (trained.error) return { error: "The answer was queued, but the question could not be marked trained." };
  revalidatePath(`/bots/${owned.botId}/unanswered`);
  revalidatePath(`/bots/${owned.botId}`);
  return { message: "Answer queued for training." };
}
