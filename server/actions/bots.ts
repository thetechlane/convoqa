"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/session";
import { MAX_UPLOAD_BYTES, STORAGE_BUCKET } from "@/lib/crawl/constants";
import { normalizePageUrl } from "@/lib/crawl/url";
import { runWorker } from "@/lib/jobs/worker";
import { captureException } from "@/lib/observability/errors";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  friendlyDatabaseError,
  isGenericDatabaseError,
  isSchemaMissing,
  SCHEMA_MISSING_MESSAGE,
} from "@/lib/supabase/errors";
import { createClient } from "@/lib/supabase/server";
import {
  answerSchema,
  assistantSettingsSchema,
  botIdSchema,
  botNameSchema,
  optionalWebsiteSchema,
  questionSchema,
  sourceIdSchema,
  websiteUrlSchema,
} from "@/lib/validators/bot";
import { requireWorkspace } from "@/lib/workspace/queries";

export type BotFormState = {
  error?: string;
  message?: string;
  fieldErrors?: {
    name?: string[];
    websiteUrl?: string[];
    question?: string[];
    answer?: string[];
    file?: string[];
    persona?: string[];
    tone?: string[];
    welcomeMessage?: string[];
    fallbackMessage?: string[];
    suggestedQuestions?: string[];
  };
};

const PDF_TYPE = "application/pdf";
const DOCX_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

function issues(error: { issues: { message: string }[] }) {
  return error.issues.map((issue) => issue.message);
}

function reportDatabaseError(error: { message: string; code?: string }, action: string) {
  if (isSchemaMissing(error)) return SCHEMA_MISSING_MESSAGE;
  if (isGenericDatabaseError(error)) {
    captureException(new Error(error.message), { action, code: error.code });
  }
  return friendlyDatabaseError(error);
}

function workerMessage(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  if (message.startsWith("Set ")) return message;
  const lower = message.toLowerCase();
  if (
    lower.includes("claim_jobs") ||
    lower.includes("schema cache") ||
    lower.includes("bump_crawl_progress") ||
    lower.includes("bot-sources")
  ) {
    return "Run supabase/migrations/0002_crawl.sql in the Supabase SQL editor, then reload this page.";
  }
  return "";
}

async function ownedBot(botId: string) {
  const parsed = botIdSchema.safeParse(botId);
  if (!parsed.success) return null;
  const { user, active } = await requireWorkspace();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("bots")
    .select("id, workspace_id, website_url")
    .eq("id", parsed.data)
    .eq("workspace_id", active.workspaceId)
    .maybeSingle();
  if (error || !data) return null;
  return { user, active, bot: data, supabase };
}

async function queueJob(
  workspaceId: string,
  botId: string,
  kind: "discover" | "embed_source" | "resync_source" | "recrawl_all",
  payload: Record<string, unknown>,
) {
  const admin = createAdminClient();
  const { error } = await admin.from("jobs").insert({
    workspace_id: workspaceId,
    bot_id: botId,
    kind,
    payload: JSON.parse(JSON.stringify(payload)),
  });
  if (error) throw new Error(error.message);
}

async function markCrawling(
  supabase: Awaited<ReturnType<typeof createClient>>,
  botId: string,
) {
  const { error } = await supabase.from("bots").update({ status: "crawling" }).eq("id", botId);
  if (error) throw new Error(error.message);
}

function safeFileName(name: string) {
  const base = name.split(/[/\\]/).pop() ?? "file";
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
  return cleaned || "file";
}

function documentTitle(name: string) {
  const base = safeFileName(name).replace(/\.(pdf|docx)$/i, "");
  const title = base.replace(/[_-]+/g, " ").trim();
  return (title || "Document").slice(0, 300);
}

export async function createBot(
  _state: BotFormState,
  formData: FormData,
): Promise<BotFormState> {
  const { user, active } = await requireWorkspace();
  const parsed = {
    name: botNameSchema.safeParse(formData.get("name")),
    websiteUrl: optionalWebsiteSchema.safeParse(formData.get("websiteUrl") ?? ""),
  };
  const fieldErrors: BotFormState["fieldErrors"] = {};
  if (!parsed.name.success) fieldErrors.name = issues(parsed.name.error);
  if (!parsed.websiteUrl.success) fieldErrors.websiteUrl = issues(parsed.websiteUrl.error);
  if (!parsed.name.success || !parsed.websiteUrl.success) return { fieldErrors };

  const website = parsed.websiteUrl.data
    ? normalizePageUrl(parsed.websiteUrl.data)
    : null;
  const supabase = await createClient();
  const inserted = await supabase
    .from("bots")
    .insert({
      workspace_id: active.workspaceId,
      name: parsed.name.data,
      website_url: website?.href ?? null,
      status: website ? "crawling" : "draft",
    })
    .select("id")
    .single();
  if (inserted.error || !inserted.data) {
    return {
      error: reportDatabaseError(
        inserted.error ?? { message: "missing bot" },
        "create-bot",
      ),
    };
  }

  const audit = await supabase.from("audit_log").insert({
    workspace_id: active.workspaceId,
    actor_id: user.id,
    action: "bot.created",
    entity_type: "bot",
    entity_id: inserted.data.id,
  });
  if (audit.error) captureException(new Error(audit.error.message), { action: "audit-bot" });

  if (website) {
    try {
      await queueJob(active.workspaceId, inserted.data.id, "discover", {
        rootUrl: website.href,
      });
    } catch (error) {
      captureException(error, { action: "queue-discover" });
      revalidatePath("/bots");
      redirect(`/bots/${inserted.data.id}?error=crawl`);
    }
  }

  revalidatePath("/bots");
  redirect(`/bots/${inserted.data.id}`);
}

export async function startCrawl(
  _state: BotFormState,
  formData: FormData,
): Promise<BotFormState> {
  const owned = await ownedBot(String(formData.get("botId") ?? ""));
  if (!owned) return { error: "That bot is not in this workspace." };
  const parsed = websiteUrlSchema.safeParse(formData.get("websiteUrl"));
  if (!parsed.success) return { fieldErrors: { websiteUrl: issues(parsed.error) } };
  const website = normalizePageUrl(parsed.data);
  if (!website) return { fieldErrors: { websiteUrl: ["Use a public http or https address."] } };

  const saved = await owned.supabase
    .from("bots")
    .update({ website_url: website.href, status: "crawling" })
    .eq("id", owned.bot.id);
  if (saved.error) return { error: reportDatabaseError(saved.error, "start-crawl") };

  try {
    await queueJob(owned.active.workspaceId, owned.bot.id, "discover", {
      rootUrl: website.href,
    });
  } catch (error) {
    const known = workerMessage(error);
    if (!known) captureException(error, { action: "queue-discover" });
    return { error: known || "The crawl did not start." };
  }

  revalidatePath(`/bots/${owned.bot.id}`);
  return { message: "Crawl queued. Training starts on this page." };
}

export async function addAnswer(
  _state: BotFormState,
  formData: FormData,
): Promise<BotFormState> {
  const owned = await ownedBot(String(formData.get("botId") ?? ""));
  if (!owned) return { error: "That bot is not in this workspace." };
  const question = questionSchema.safeParse(formData.get("question"));
  const answer = answerSchema.safeParse(formData.get("answer"));
  const fieldErrors: BotFormState["fieldErrors"] = {};
  if (!question.success) fieldErrors.question = issues(question.error);
  if (!answer.success) fieldErrors.answer = issues(answer.error);
  if (!question.success || !answer.success) return { fieldErrors };

  const inserted = await owned.supabase
    .from("sources")
    .insert({
      workspace_id: owned.active.workspaceId,
      bot_id: owned.bot.id,
      kind: "qa",
      title: question.data,
      body: answer.data,
      status: "pending",
    })
    .select("id")
    .single();
  if (inserted.error || !inserted.data) {
    return {
      error: reportDatabaseError(
        inserted.error ?? { message: "missing source" },
        "add-answer",
      ),
    };
  }

  try {
    await queueJob(owned.active.workspaceId, owned.bot.id, "embed_source", {
      sourceId: inserted.data.id,
    });
    await markCrawling(owned.supabase, owned.bot.id);
  } catch (error) {
    await owned.supabase.from("sources").delete().eq("id", inserted.data.id);
    const known = workerMessage(error);
    if (!known) captureException(error, { action: "queue-answer" });
    return { error: known || "The answer was not queued for training." };
  }

  revalidatePath(`/bots/${owned.bot.id}`);
  return { message: "Answer queued for training." };
}

export async function uploadSource(
  _state: BotFormState,
  formData: FormData,
): Promise<BotFormState> {
  const owned = await ownedBot(String(formData.get("botId") ?? ""));
  if (!owned) return { error: "That bot is not in this workspace." };
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return { fieldErrors: { file: ["Choose a PDF or DOCX file."] } };
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return { fieldErrors: { file: ["Files can be up to 10 MB."] } };
  }

  const lowerName = file.name.toLowerCase();
  const kind = lowerName.endsWith(".pdf") ? "pdf" : lowerName.endsWith(".docx") ? "docx" : null;
  const mimeOk =
    !file.type ||
    file.type === "application/octet-stream" ||
    (kind === "pdf" && file.type === PDF_TYPE) ||
    (kind === "docx" && file.type === DOCX_TYPE);
  if (!kind || !mimeOk) {
    return { fieldErrors: { file: ["Upload a PDF or DOCX file."] } };
  }

  const inserted = await owned.supabase
    .from("sources")
    .insert({
      workspace_id: owned.active.workspaceId,
      bot_id: owned.bot.id,
      kind,
      title: documentTitle(file.name),
      status: "pending",
    })
    .select("id")
    .single();
  if (inserted.error || !inserted.data) {
    return {
      error: reportDatabaseError(
        inserted.error ?? { message: "missing source" },
        "upload-source",
      ),
    };
  }

  const storagePath = `${owned.active.workspaceId}/${owned.bot.id}/${inserted.data.id}/${safeFileName(file.name)}`;
  try {
    const admin = createAdminClient();
    const bytes = new Uint8Array(await file.arrayBuffer());
    const uploaded = await admin.storage.from(STORAGE_BUCKET).upload(storagePath, bytes, {
      contentType: kind === "pdf" ? PDF_TYPE : DOCX_TYPE,
      upsert: false,
    });
    if (uploaded.error) throw new Error(uploaded.error.message);

    const saved = await owned.supabase
      .from("sources")
      .update({ storage_path: storagePath })
      .eq("id", inserted.data.id);
    if (saved.error) throw new Error(saved.error.message);

    await queueJob(owned.active.workspaceId, owned.bot.id, "embed_source", {
      sourceId: inserted.data.id,
    });
    await markCrawling(owned.supabase, owned.bot.id);
  } catch (error) {
    await owned.supabase.from("sources").delete().eq("id", inserted.data.id);
    try {
      const admin = createAdminClient();
      await admin.storage.from(STORAGE_BUCKET).remove([storagePath]);
    } catch (cleanup) {
      captureException(cleanup, { action: "upload-cleanup" });
    }
    const known = workerMessage(error);
    if (!known) captureException(error, { action: "upload-source" });
    return { error: known || "The file was not queued for training." };
  }

  revalidatePath(`/bots/${owned.bot.id}`);
  return { message: "File queued for training." };
}

export async function resyncSource(formData: FormData) {
  const owned = await ownedBot(String(formData.get("botId") ?? ""));
  const sourceId = sourceIdSchema.safeParse(formData.get("sourceId"));
  if (!owned || !sourceId.success) redirect("/bots?error=bot");
  const source = await owned.supabase
    .from("sources")
    .select("id")
    .eq("id", sourceId.data)
    .eq("bot_id", owned.bot.id)
    .maybeSingle();
  if (source.error || !source.data) redirect(`/bots/${owned.bot.id}?error=source`);

  try {
    await queueJob(owned.active.workspaceId, owned.bot.id, "resync_source", {
      sourceId: source.data.id,
    });
    await markCrawling(owned.supabase, owned.bot.id);
  } catch (error) {
    captureException(error, { action: "resync-source" });
    redirect(`/bots/${owned.bot.id}?error=queue`);
  }
  revalidatePath(`/bots/${owned.bot.id}`);
  redirect(`/bots/${owned.bot.id}?message=resync`);
}

export async function recrawlBot(formData: FormData) {
  const owned = await ownedBot(String(formData.get("botId") ?? ""));
  if (!owned) redirect("/bots?error=bot");
  try {
    await queueJob(owned.active.workspaceId, owned.bot.id, "recrawl_all", {});
    await markCrawling(owned.supabase, owned.bot.id);
  } catch (error) {
    captureException(error, { action: "recrawl-bot" });
    redirect(`/bots/${owned.bot.id}?error=queue`);
  }
  revalidatePath(`/bots/${owned.bot.id}`);
  redirect(`/bots/${owned.bot.id}?message=recrawl`);
}

export async function deleteSource(formData: FormData) {
  const owned = await ownedBot(String(formData.get("botId") ?? ""));
  const sourceId = sourceIdSchema.safeParse(formData.get("sourceId"));
  if (!owned || !sourceId.success) redirect("/bots?error=bot");
  const source = await owned.supabase
    .from("sources")
    .select("id, storage_path")
    .eq("id", sourceId.data)
    .eq("bot_id", owned.bot.id)
    .maybeSingle();
  if (source.error || !source.data) redirect(`/bots/${owned.bot.id}?error=source`);

  const removed = await owned.supabase.from("sources").delete().eq("id", source.data.id);
  if (removed.error) redirect(`/bots/${owned.bot.id}?error=delete`);
  if (source.data.storage_path) {
    try {
      const admin = createAdminClient();
      await admin.storage.from(STORAGE_BUCKET).remove([source.data.storage_path]);
    } catch (error) {
      captureException(error, { action: "delete-source-file" });
    }
  }
  revalidatePath(`/bots/${owned.bot.id}`);
  redirect(`/bots/${owned.bot.id}?message=deleted`);
}

export async function deleteBot(formData: FormData) {
  const owned = await ownedBot(String(formData.get("botId") ?? ""));
  if (!owned) redirect("/bots?error=bot");
  const sources = await owned.supabase
    .from("sources")
    .select("storage_path")
    .eq("bot_id", owned.bot.id);
  const paths = (sources.data ?? []).flatMap((row) =>
    row.storage_path ? [row.storage_path] : [],
  );
  const removed = await owned.supabase.from("bots").delete().eq("id", owned.bot.id);
  if (removed.error) redirect(`/bots/${owned.bot.id}?error=delete`);
  if (paths.length > 0) {
    try {
      const admin = createAdminClient();
      await admin.storage.from(STORAGE_BUCKET).remove(paths);
    } catch (error) {
      captureException(error, { action: "delete-bot-files" });
    }
  }
  revalidatePath("/bots");
  redirect("/bots");
}

function messagesFor(
  error: { issues: { path: PropertyKey[]; message: string }[] },
  field: string,
) {
  const messages = error.issues
    .filter((issue) => String(issue.path[0] ?? "") === field)
    .map((issue) => issue.message);
  return messages.length > 0 ? messages : undefined;
}

export async function updateAssistant(
  _state: BotFormState,
  formData: FormData,
): Promise<BotFormState> {
  const owned = await ownedBot(String(formData.get("botId") ?? ""));
  if (!owned) return { error: "That bot is not in this workspace." };
  const suggestedQuestions = [0, 1, 2, 3]
    .map((index) => String(formData.get(`suggestion${index}`) ?? "").trim())
    .filter((value) => value.length > 0);
  const parsed = assistantSettingsSchema.safeParse({
    persona: formData.get("persona") ?? "",
    tone: formData.get("tone") ?? "",
    welcomeMessage: formData.get("welcomeMessage") ?? "",
    fallbackMessage: formData.get("fallbackMessage") ?? "",
    suggestedQuestions,
  });
  if (!parsed.success) {
    const fieldErrors: BotFormState["fieldErrors"] = {
      persona: messagesFor(parsed.error, "persona"),
      tone: messagesFor(parsed.error, "tone"),
      welcomeMessage: messagesFor(parsed.error, "welcomeMessage"),
      fallbackMessage: messagesFor(parsed.error, "fallbackMessage"),
      suggestedQuestions: messagesFor(parsed.error, "suggestedQuestions"),
    };
    const hasField = Object.values(fieldErrors).some((items) => items && items.length > 0);
    if (!hasField) {
      return { error: parsed.error.issues[0]?.message ?? "Check the assistant settings." };
    }
    return { fieldErrors };
  }

  const saved = await owned.supabase
    .from("bots")
    .update({
      persona: parsed.data.persona,
      tone: parsed.data.tone,
      welcome_message: parsed.data.welcomeMessage,
      fallback_message: parsed.data.fallbackMessage,
      suggested_questions: parsed.data.suggestedQuestions,
    })
    .eq("id", owned.bot.id);
  if (saved.error) return { error: reportDatabaseError(saved.error, "update-assistant") };
  revalidatePath(`/bots/${owned.bot.id}`);
  revalidatePath(`/bots/${owned.bot.id}/chat`);
  return { message: "Assistant settings saved." };
}

export async function advanceCrawl(botId: string) {
  await requireUser();
  const owned = await ownedBot(botId);
  if (!owned) return { error: "That bot is not in this workspace.", claimed: 0, status: "draft" };
  try {
    const result = await runWorker({
      workspaceId: owned.active.workspaceId,
      limit: 3,
    });
    revalidatePath(`/bots/${owned.bot.id}`);
    const refreshed = await owned.supabase
      .from("bots")
      .select("status")
      .eq("id", owned.bot.id)
      .maybeSingle();
    return {
      claimed: result.claimed,
      status: refreshed.data?.status ?? "draft",
    };
  } catch (error) {
    const known = workerMessage(error);
    if (!known) captureException(error, { action: "advance-crawl" });
    return {
      error: known || "The crawl could not run.",
      claimed: 0,
      status: "crawling",
    };
  }
}
