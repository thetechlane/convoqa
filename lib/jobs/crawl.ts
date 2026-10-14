import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { isPlanId, PLANS } from "@/lib/billing/plans";
import { extractDocx, extractPdf } from "@/lib/crawl/documents";
import { extractPage } from "@/lib/crawl/extract";
import { hashText } from "@/lib/crawl/hash";
import { PermanentFetchError, assertPublicHttpUrl, fetchHtml, fetchRobots } from "@/lib/crawl/http";
import { parseRobots, robotsAllows } from "@/lib/crawl/robots";
import { chunkText, trainingText } from "@/lib/crawl/chunk";
import {
  BODY_CHAR_LIMIT,
  MAX_NEW_LINKS_PER_PAGE,
  STORAGE_BUCKET,
} from "@/lib/crawl/constants";
import { isSkippedPath, normalizePageUrl, sameSite } from "@/lib/crawl/url";
import { sweepExpiredDemos } from "@/lib/demo/expire";
import { embedTexts } from "@/lib/openai/embeddings";
import type { Database, Json, SourceStatus } from "@/lib/supabase/database.types";

type Admin = SupabaseClient<Database>;
type JobRow = Database["public"]["Tables"]["jobs"]["Row"];
type SourceRow = Database["public"]["Tables"]["sources"]["Row"];
type TrainableSource = Pick<
  SourceRow,
  | "id"
  | "workspace_id"
  | "bot_id"
  | "kind"
  | "url"
  | "title"
  | "storage_path"
  | "content_hash"
  | "body"
>;

export class PermanentJobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PermanentJobError";
  }
}

const discoverSchema = z.object({
  rootUrl: z.string().min(1),
});

const fetchSchema = z.object({
  url: z.string().min(1),
  discoverJobId: z.uuid(),
  force: z.boolean().optional(),
});

const sourceSchema = z.object({
  sourceId: z.uuid(),
  discoverJobId: z.uuid().optional(),
});

function asJson(value: unknown): Json {
  return JSON.parse(JSON.stringify(value)) as Json;
}

function clipError(error: unknown) {
  const message = error instanceof Error ? error.message : "The job failed.";
  return message.slice(0, 500);
}

function requireIds(job: JobRow) {
  if (!job.workspace_id || !job.bot_id) {
    throw new PermanentJobError("This job is missing its bot.");
  }
  return { workspaceId: job.workspace_id, botId: job.bot_id };
}

async function bump(
  admin: Admin,
  jobId: string,
  found: number,
  done: number,
  failed: number,
  currentUrl: string | null,
) {
  const { error } = await admin.rpc("bump_crawl_progress", {
    p_job_id: jobId,
    p_found: found,
    p_done: done,
    p_failed: failed,
    p_current_url: currentUrl,
  });
  if (error) throw new Error(error.message);
}

async function remainingPageSlots(admin: Admin, workspaceId: string) {
  const workspace = await admin
    .from("workspaces")
    .select("plan")
    .eq("id", workspaceId)
    .single();
  if (workspace.error) throw new Error(workspace.error.message);
  const plan = isPlanId(workspace.data.plan) ? workspace.data.plan : "free";
  const used = await admin
    .from("sources")
    .select("id", { count: "exact", head: true })
    .eq("workspace_id", workspaceId)
    .eq("kind", "url")
    .in("status", ["pending", "fetching", "ready"]);
  if (used.error) throw new Error(used.error.message);
  return Math.max(0, PLANS[plan].pages - (used.count ?? 0));
}

function shouldQueueExisting(
  existing: { status: SourceStatus; updated_at: string },
  force: boolean,
  discoverCreatedAt: string,
) {
  if (force) {
    return !(existing.status === "ready" && existing.updated_at >= discoverCreatedAt);
  }
  return existing.status === "pending";
}

async function queuePages(
  admin: Admin,
  input: {
    workspaceId: string;
    botId: string;
    discoverJobId: string;
    discoverCreatedAt: string;
    rootHost: string;
    robotsText: string;
    force: boolean;
    urls: string[];
  },
) {
  const robots = parseRobots(input.robotsText);
  const accepted: string[] = [];
  const seen = new Set<string>();
  for (const raw of input.urls) {
    const url = normalizePageUrl(raw);
    if (!url || seen.has(url.href)) continue;
    seen.add(url.href);
    if (!sameSite(url.hostname, input.rootHost)) continue;
    if (isSkippedPath(url.pathname)) continue;
    if (!robotsAllows(robots, `${url.pathname}${url.search}`)) continue;
    accepted.push(url.href);
  }
  accepted.sort();

  const existingResult = await admin
    .from("sources")
    .select("id, url, status, updated_at")
    .eq("bot_id", input.botId)
    .eq("kind", "url");
  if (existingResult.error) throw new Error(existingResult.error.message);
  const existingByUrl = new Map(
    (existingResult.data ?? [])
      .filter((row): row is typeof row & { url: string } => Boolean(row.url))
      .map((row) => [row.url, row]),
  );

  const queuedResult = await admin
    .from("jobs")
    .select("payload")
    .eq("bot_id", input.botId)
    .eq("kind", "fetch_page")
    .in("status", ["queued", "running"]);
  if (queuedResult.error) throw new Error(queuedResult.error.message);
  const queuedUrls = new Set<string>();
  for (const job of queuedResult.data ?? []) {
    const payload = job.payload;
    if (payload && typeof payload === "object" && !Array.isArray(payload)) {
      const url = payload.url;
      if (typeof url === "string") queuedUrls.add(url);
    }
  }

  let room = await remainingPageSlots(admin, input.workspaceId);
  let added = 0;
  let capped = false;

  for (const href of accepted) {
    if (added >= MAX_NEW_LINKS_PER_PAGE) break;
    if (queuedUrls.has(href)) continue;
    const existing = existingByUrl.get(href);
    if (existing && !shouldQueueExisting(existing, input.force, input.discoverCreatedAt)) {
      continue;
    }
    if (!existing) {
      if (room <= 0) {
        capped = true;
        break;
      }
      const inserted = await admin
        .from("sources")
        .insert({
          workspace_id: input.workspaceId,
          bot_id: input.botId,
          kind: "url",
          url: href,
          title: href.slice(0, 300),
          status: "pending",
        })
        .select("id")
        .single();
      if (inserted.error) {
        const message = inserted.error.message.toLowerCase();
        if (message.includes("page limit reached")) {
          capped = true;
          break;
        }
        if (inserted.error.code === "23505") continue;
        throw new Error(inserted.error.message);
      }
      room -= 1;
    }

    const job = await admin.from("jobs").insert({
      workspace_id: input.workspaceId,
      bot_id: input.botId,
      kind: "fetch_page",
      payload: asJson({
        url: href,
        discoverJobId: input.discoverJobId,
        force: input.force,
      }),
    });
    if (job.error) throw new Error(job.error.message);
    queuedUrls.add(href);
    added += 1;
  }

  if (added > 0) {
    await bump(admin, input.discoverJobId, added, 0, 0, accepted[0] ?? null);
  }
  return { queued: added, capped };
}

async function loadSource(admin: Admin, sourceId: string, botId: string) {
  const result = await admin
    .from("sources")
    .select(
      "id, workspace_id, bot_id, kind, url, title, storage_path, status, error, content_hash, body, updated_at",
    )
    .eq("id", sourceId)
    .eq("bot_id", botId)
    .maybeSingle();
  if (result.error) throw new Error(result.error.message);
  if (!result.data || !result.data.workspace_id) {
    throw new PermanentJobError("That source is no longer on the bot.");
  }
  return result.data;
}

async function saveSource(
  admin: Admin,
  sourceId: string,
  patch: Database["public"]["Tables"]["sources"]["Update"],
) {
  const { error } = await admin.from("sources").update(patch).eq("id", sourceId);
  if (error) throw new Error(error.message);
}

async function chunksFor(admin: Admin, sourceId: string) {
  const result = await admin
    .from("chunks")
    .select("id, chunk_index, content, embedding")
    .eq("source_id", sourceId)
    .order("chunk_index", { ascending: true });
  if (result.error) throw new Error(result.error.message);
  return result.data ?? [];
}

function fullyEmbedded(chunks: { embedding: number[] | null }[]) {
  return chunks.length > 0 && chunks.every((chunk) => chunk.embedding !== null);
}

async function replaceChunks(
  admin: Admin,
  source: Pick<SourceRow, "id" | "workspace_id" | "bot_id" | "url" | "title">,
  parts: { content: string; tokenCount: number }[],
) {
  const removed = await admin.from("chunks").delete().eq("source_id", source.id);
  if (removed.error) throw new Error(removed.error.message);
  if (!source.workspace_id) throw new PermanentJobError("That source is no longer on the bot.");

  const rows = parts.map((part, index) => ({
    workspace_id: source.workspace_id as string,
    bot_id: source.bot_id,
    source_id: source.id,
    chunk_index: index,
    content: part.content,
    token_count: part.tokenCount,
    source_url: source.url,
    title: source.title,
  }));

  for (let index = 0; index < rows.length; index += 100) {
    const inserted = await admin.from("chunks").insert(rows.slice(index, index + 100));
    if (inserted.error) throw new Error(inserted.error.message);
  }
}

async function writeEmbeddings(
  admin: Admin,
  chunks: { id: string; content: string; embedding: number[] | null }[],
  workspaceId: string,
  botId: string,
) {
  const missing = chunks.filter((chunk) => chunk.embedding === null);
  if (missing.length === 0) return;
  const vectors = await embedTexts({
    texts: missing.map((chunk) => chunk.content),
    workspaceId,
    botId,
  });
  for (let index = 0; index < missing.length; index += 1) {
    const vector = vectors[index];
    if (!vector) throw new Error("The embedding response did not match the input.");
    const updated = await admin
      .from("chunks")
      .update({ embedding: vector })
      .eq("id", missing[index].id);
    if (updated.error) throw new Error(updated.error.message);
  }
}

async function embedSource(admin: Admin, source: TrainableSource, discoverJobId?: string) {
  if (!source.workspace_id) throw new PermanentJobError("That source is no longer on the bot.");
  let body = source.body;
  let title = source.title;

  if (!body && source.storage_path) {
    const downloaded = await admin.storage.from(STORAGE_BUCKET).download(source.storage_path);
    if (downloaded.error || !downloaded.data) {
      throw new Error(downloaded.error?.message || "Could not read the uploaded file.");
    }
    const bytes = new Uint8Array(await downloaded.data.arrayBuffer());
    body = source.kind === "pdf" ? await extractPdf(bytes) : await extractDocx(bytes);
    if (!body) {
      await saveSource(admin, source.id, {
        status: "error",
        error: "This file has no readable text.",
      });
      if (discoverJobId) await bump(admin, discoverJobId, 0, 0, 1, source.url);
      return;
    }
    title = source.title;
  }

  if (!body) {
    await saveSource(admin, source.id, {
      status: "error",
      error: "This source has no text to train on.",
    });
    if (discoverJobId) await bump(admin, discoverJobId, 0, 0, 1, source.url);
    return;
  }

  if (body.length > BODY_CHAR_LIMIT) body = body.slice(0, BODY_CHAR_LIMIT);
  const trained = trainingText(source.kind, title, body);
  const hash = hashText(trained);
  let chunks = await chunksFor(admin, source.id);

  if (source.content_hash !== hash || chunks.length === 0) {
    const parts = chunkText(trained);
    if (parts.length === 0) {
      await saveSource(admin, source.id, {
        status: "error",
        error: "This source has no readable text.",
        body,
        content_hash: hash,
      });
      if (discoverJobId) await bump(admin, discoverJobId, 0, 0, 1, source.url);
      return;
    }
    await saveSource(admin, source.id, {
      body,
      title,
      content_hash: hash,
      status: "fetching",
      error: null,
    });
    await replaceChunks(admin, { ...source, title }, parts);
    chunks = await chunksFor(admin, source.id);
  }

  await writeEmbeddings(admin, chunks, source.workspace_id, source.bot_id);
  await saveSource(admin, source.id, {
    status: "ready",
    error: null,
    last_synced_at: new Date().toISOString(),
  });
  if (discoverJobId) await bump(admin, discoverJobId, 0, 1, 0, source.url);
}

async function handleDiscover(admin: Admin, job: JobRow) {
  const parsed = discoverSchema.safeParse(job.payload);
  if (!parsed.success) throw new PermanentJobError("The crawl is missing its website.");
  const { workspaceId, botId } = requireIds(job);
  const root = await assertPublicHttpUrl(parsed.data.rootUrl);
  const robotsTxt = await fetchRobots(root.origin);

  const payload = asJson({
    rootUrl: root.href,
    robotsTxt: robotsTxt.slice(0, 100_000),
    pagesFound: 0,
    pagesDone: 0,
    pagesFailed: 0,
    currentUrl: root.href,
  });
  const saved = await admin.from("jobs").update({ payload }).eq("id", job.id);
  if (saved.error) throw new Error(saved.error.message);
  const bot = await admin
    .from("bots")
    .update({ status: "crawling", website_url: root.href })
    .eq("id", botId);
  if (bot.error) throw new Error(bot.error.message);

  const queued = await queuePages(admin, {
    workspaceId,
    botId,
    discoverJobId: job.id,
    discoverCreatedAt: job.created_at,
    rootHost: root.hostname,
    robotsText: robotsTxt,
    force: true,
    urls: [root.href],
  });
  if (queued.queued === 0) {
    throw new PermanentJobError(
      queued.capped
        ? "This plan has no room for another page."
        : "That page cannot be crawled.",
    );
  }
}

async function handleFetch(admin: Admin, job: JobRow) {
  const parsed = fetchSchema.safeParse(job.payload);
  if (!parsed.success) throw new PermanentJobError("The page crawl is missing its address.");
  const { workspaceId, botId } = requireIds(job);
  const parent = await admin
    .from("jobs")
    .select("id, payload, created_at")
    .eq("id", parsed.data.discoverJobId)
    .maybeSingle();
  if (parent.error) throw new Error(parent.error.message);
  if (!parent.data || !parent.data.payload || typeof parent.data.payload !== "object") {
    throw new PermanentJobError("The crawl that queued this page is gone.");
  }
  const parentPayload = parent.data.payload;
  if (Array.isArray(parentPayload)) {
    throw new PermanentJobError("The crawl that queued this page is gone.");
  }
  const rootUrl = typeof parentPayload.rootUrl === "string" ? parentPayload.rootUrl : "";
  const robotsText = typeof parentPayload.robotsTxt === "string" ? parentPayload.robotsTxt : "";
  const root = normalizePageUrl(rootUrl);
  if (!root) throw new PermanentJobError("The crawl is missing its website.");

  const page = await assertPublicHttpUrl(parsed.data.url);
  const sourceResult = await admin
    .from("sources")
    .select("id, url, title, content_hash, body, status")
    .eq("bot_id", botId)
    .eq("kind", "url")
    .eq("url", page.href)
    .maybeSingle();
  if (sourceResult.error) throw new Error(sourceResult.error.message);
  const source = sourceResult.data;
  if (!source) throw new PermanentJobError("That page is no longer queued.");

  const allowed =
    sameSite(page.hostname, root.hostname) &&
    !isSkippedPath(page.pathname) &&
    robotsAllows(parseRobots(robotsText), `${page.pathname}${page.search}`);
  if (!allowed) {
    await saveSource(admin, source.id, {
      status: "skipped",
      error: "Skipped by robots.txt or the page rules.",
    });
    await bump(admin, parent.data.id, 0, 0, 1, page.href);
    return;
  }

  await saveSource(admin, source.id, { status: "fetching", error: null });

  let fetched: { html: string; finalUrl: string };
  try {
    fetched = await fetchHtml(page.href, root.hostname);
  } catch (error) {
    if (error instanceof PermanentFetchError) {
      await saveSource(admin, source.id, { status: "error", error: clipError(error) });
      await bump(admin, parent.data.id, 0, 0, 1, page.href);
      return;
    }
    throw error;
  }

  const extracted = extractPage(fetched.html, fetched.finalUrl);
  if (!extracted.text) {
    await saveSource(admin, source.id, {
      status: "error",
      error: "This page has no readable text.",
    });
    await bump(admin, parent.data.id, 0, 0, 1, page.href);
    return;
  }

  const trained = trainingText("url", extracted.title, extracted.text);
  const hash = hashText(trained);
  const chunks = await chunksFor(admin, source.id);
  if (source.content_hash === hash && fullyEmbedded(chunks)) {
    await saveSource(admin, source.id, {
      status: "ready",
      title: extracted.title,
      error: null,
      last_synced_at: new Date().toISOString(),
    });
    await bump(admin, parent.data.id, 0, 1, 0, page.href);
  } else {
    await saveSource(admin, source.id, {
      title: extracted.title,
      body: extracted.text,
      content_hash: hash,
      status: "pending",
      error: null,
    });
    const embed = await admin.from("jobs").insert({
      workspace_id: workspaceId,
      bot_id: botId,
      kind: "embed_source",
      payload: asJson({ sourceId: source.id, discoverJobId: parent.data.id }),
    });
    if (embed.error) throw new Error(embed.error.message);
  }

  await queuePages(admin, {
    workspaceId,
    botId,
    discoverJobId: parent.data.id,
    discoverCreatedAt: parent.data.created_at,
    rootHost: root.hostname,
    robotsText,
    force: parsed.data.force === true,
    urls: extracted.links,
  });
}

async function handleEmbed(admin: Admin, job: JobRow) {
  const parsed = sourceSchema.safeParse(job.payload);
  if (!parsed.success) throw new PermanentJobError("The embedding job is missing its source.");
  const { botId } = requireIds(job);
  const source = await loadSource(admin, parsed.data.sourceId, botId);
  await embedSource(admin, source, parsed.data.discoverJobId);
}

async function refreshedBody(admin: Admin, source: TrainableSource) {
  if (source.kind === "qa") return { body: source.body ?? "", title: source.title };
  if (source.kind === "url") {
    if (!source.url) throw new PermanentJobError("This page has no address.");
    const page = normalizePageUrl(source.url);
    if (!page) throw new PermanentJobError("This page has no address.");
    const fetched = await fetchHtml(source.url, page.hostname);
    const extracted = extractPage(fetched.html, fetched.finalUrl);
    return { body: extracted.text, title: extracted.title };
  }
  if (!source.storage_path) throw new PermanentJobError("The uploaded file is missing.");
  const downloaded = await admin.storage.from(STORAGE_BUCKET).download(source.storage_path);
  if (downloaded.error || !downloaded.data) {
    throw new Error(downloaded.error?.message || "Could not read the uploaded file.");
  }
  const bytes = new Uint8Array(await downloaded.data.arrayBuffer());
  const body = source.kind === "pdf" ? await extractPdf(bytes) : await extractDocx(bytes);
  return { body, title: source.title };
}

async function handleResync(admin: Admin, job: JobRow) {
  const parsed = sourceSchema.safeParse(job.payload);
  if (!parsed.success) throw new PermanentJobError("The re-sync is missing its source.");
  const { workspaceId, botId } = requireIds(job);
  const source = await loadSource(admin, parsed.data.sourceId, botId);
  let refreshed: { body: string; title: string };
  try {
    refreshed = await refreshedBody(admin, source);
  } catch (error) {
    if (error instanceof PermanentFetchError) {
      await saveSource(admin, source.id, { status: "error", error: clipError(error) });
      return;
    }
    throw error;
  }
  if (!refreshed.body) {
    await saveSource(admin, source.id, {
      status: "error",
      error: "This source has no readable text.",
    });
    return;
  }
  const hash = hashText(trainingText(source.kind, refreshed.title, refreshed.body));
  const chunks = await chunksFor(admin, source.id);
  if (hash === source.content_hash && fullyEmbedded(chunks)) {
    await saveSource(admin, source.id, {
      status: "ready",
      title: refreshed.title,
      error: null,
      last_synced_at: new Date().toISOString(),
    });
    return;
  }
  await saveSource(admin, source.id, {
    body: refreshed.body,
    title: refreshed.title,
    content_hash: null,
    status: "pending",
    error: null,
  });
  const embed = await admin.from("jobs").insert({
    workspace_id: workspaceId,
    bot_id: botId,
    kind: "embed_source",
    payload: asJson({ sourceId: source.id }),
  });
  if (embed.error) throw new Error(embed.error.message);
}

async function handleRecrawl(admin: Admin, job: JobRow) {
  const { workspaceId, botId } = requireIds(job);
  const bot = await admin
    .from("bots")
    .select("id, website_url")
    .eq("id", botId)
    .maybeSingle();
  if (bot.error) throw new Error(bot.error.message);
  if (!bot.data) throw new PermanentJobError("That bot is gone.");

  const sources = await admin
    .from("sources")
    .select("id, kind")
    .eq("bot_id", botId)
    .in("kind", ["pdf", "docx", "qa"]);
  if (sources.error) throw new Error(sources.error.message);

  if (!bot.data.website_url && (sources.data ?? []).length === 0) {
    throw new PermanentJobError("Add a website or a document before re-crawling.");
  }

  if (bot.data.website_url) {
    const discover = await admin.from("jobs").insert({
      workspace_id: workspaceId,
      bot_id: botId,
      kind: "discover",
      payload: asJson({ rootUrl: bot.data.website_url }),
    });
    if (discover.error) throw new Error(discover.error.message);
  }

  for (const source of sources.data ?? []) {
    const resync = await admin.from("jobs").insert({
      workspace_id: workspaceId,
      bot_id: botId,
      kind: "resync_source",
      payload: asJson({ sourceId: source.id }),
    });
    if (resync.error) throw new Error(resync.error.message);
  }

  const status = await admin.from("bots").update({ status: "crawling" }).eq("id", botId);
  if (status.error) throw new Error(status.error.message);
}

export async function runJob(admin: Admin, job: JobRow) {
  switch (job.kind) {
    case "discover":
      await handleDiscover(admin, job);
      return;
    case "fetch_page":
      await handleFetch(admin, job);
      return;
    case "embed_source":
      await handleEmbed(admin, job);
      return;
    case "resync_source":
      await handleResync(admin, job);
      return;
    case "recrawl_all":
      await handleRecrawl(admin, job);
      return;
    case "demo_expire":
      await sweepExpiredDemos(admin);
      return;
    default:
      throw new PermanentJobError("Unknown job.");
  }
}

/** Move a bot out of "crawling" once nothing is queued and no source is still waiting. */
export async function settleBot(admin: Admin, botId: string) {
  const jobs = await admin
    .from("jobs")
    .select("id", { count: "exact", head: true })
    .eq("bot_id", botId)
    .in("status", ["queued", "running"]);
  if (jobs.error) throw new Error(jobs.error.message);
  if ((jobs.count ?? 0) > 0) return;

  const waiting = await admin
    .from("sources")
    .update({
      status: "error",
      error: "The crawl stopped before this page was trained.",
    })
    .eq("bot_id", botId)
    .in("status", ["pending", "fetching"])
    .select("id");
  if (waiting.error) throw new Error(waiting.error.message);

  const sources = await admin.from("sources").select("status").eq("bot_id", botId);
  if (sources.error) throw new Error(sources.error.message);
  const rows = sources.data ?? [];
  const status = rows.some((row) => row.status === "ready")
    ? "ready"
    : rows.some((row) => row.status === "error")
      ? "error"
      : "draft";
  const updated = await admin.from("bots").update({ status }).eq("id", botId);
  if (updated.error) throw new Error(updated.error.message);
}
