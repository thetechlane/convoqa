import "server-only";
import { clientIp } from "@/lib/http/client-ip";
import { DEFAULT_LEAD_FIELDS, readLeadFields } from "@/lib/leads/fields";
import { captureException } from "@/lib/observability/errors";
import { takeWidgetSlot } from "@/lib/rag/limits";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSchemaMissing, SCHEMA_MISSING_MESSAGE } from "@/lib/supabase/errors";
import { botIdSchema, readSuggestedQuestions } from "@/lib/validators/bot";
import { readAppUrl } from "@/lib/widget/app-url";
import { hostFromHeader, originAllowed } from "@/lib/widget/allowlist";
import { readAvatar, readColor, readLauncher, readPosition } from "@/lib/widget/appearance";
import { signWidgetToken, verifyWidgetToken, widgetTokenExpiry } from "@/lib/widget/token";
import { bearerToken } from "@/lib/widget/visitor";

const CONFIG_COLUMNS =
  "id, workspace_id, name, is_demo, primary_color, position, avatar_url, launcher_text, show_branding, allowed_domains";
const SESSION_COLUMNS =
  "id, workspace_id, name, status, is_demo, welcome_message, suggested_questions, primary_color, position, avatar_url, launcher_text, show_branding, lead_capture_enabled, lead_fields";

function json(status: number, error: string) {
  return Response.json({ error }, { status, headers: { "Cache-Control": "private, no-store" } });
}

function reflectOrigin(header: string | null) {
  if (!header) return null;
  if (header === "null") return "null";
  try {
    return new URL(header).origin;
  } catch {
    return null;
  }
}

function withCors(response: Response, origin: string | null, methods: string) {
  const headers = new Headers(response.headers);
  headers.set("Vary", "Origin");
  headers.set("Cache-Control", "private, no-store");
  headers.set("Access-Control-Allow-Methods", methods);
  headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
  if (origin) headers.set("Access-Control-Allow-Origin", origin);
  return new Response(response.body, { status: response.status, headers });
}

function publicMessage(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  if (message.startsWith("Set ")) return message;
  if (message === SCHEMA_MISSING_MESSAGE) return message;
  if (isSchemaMissing({ message })) return SCHEMA_MISSING_MESSAGE;
  return "The widget could not be loaded.";
}

type WidgetAccess =
  | { ok: false; status: number; error: string; cors: null }
  | {
      ok: true;
      cors: string | null;
      originHost: string | null;
      bot: {
        id: string;
        name: string;
        primary_color: string;
        position: "left" | "right";
        avatar_url: string | null;
        launcher_text: string;
        show_branding: boolean;
      };
    };

async function widgetAccess(request: Request, botId: string): Promise<WidgetAccess> {
  const parsed = botIdSchema.safeParse(botId);
  if (!parsed.success) return { ok: false, status: 404, error: "That bot was not found.", cors: null };
  const app = readAppUrl();
  const admin = createAdminClient();
  const loaded = await admin.from("bots").select(CONFIG_COLUMNS).eq("id", parsed.data).maybeSingle();
  if (loaded.error) {
    captureException(loaded.error, { action: "widget-config" });
    return {
      ok: false,
      status: 500,
      error: isSchemaMissing(loaded.error) ? SCHEMA_MISSING_MESSAGE : "The widget could not be loaded.",
      cors: null,
    };
  }
  const bot = loaded.data;
  if (!bot?.workspace_id || bot.is_demo) {
    return { ok: false, status: 404, error: "That bot was not found.", cors: null };
  }
  const originHeader = request.headers.get("origin");
  const allowed = originAllowed({
    originHost: hostFromHeader(originHeader),
    allowlist: bot.allowed_domains ?? [],
    appHost: app.host,
  });
  if (!allowed) {
    return { ok: false, status: 403, error: "This chat is not enabled on this website.", cors: null };
  }
  return {
    ok: true,
    cors: reflectOrigin(originHeader),
    originHost: hostFromHeader(originHeader),
    bot,
  };
}

export async function widgetOptionsResponse(request: Request, botId: string) {
  try {
    const access = await widgetAccess(request, botId);
    if (!access.ok) return json(access.status, access.error);
    return withCors(new Response(null, { status: 204 }), access.cors, "GET, OPTIONS");
  } catch (error) {
    captureException(error, { action: "widget-options" });
    return json(500, publicMessage(error));
  }
}

export async function widgetConfigResponse(request: Request, botId: string) {
  try {
    const access = await widgetAccess(request, botId);
    if (!access.ok) return json(access.status, access.error);
    if (!(await takeWidgetSlot(clientIp(request)))) {
      return withCors(json(429, "Too many requests. Wait a minute and try again."), access.cors, "GET, OPTIONS");
    }
    const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!secret) return withCors(json(500, "Set SUPABASE_SERVICE_ROLE_KEY."), access.cors, "GET, OPTIONS");
    const token = signWidgetToken(
      {
        botId: access.bot.id,
        originHost: access.originHost ?? "",
        exp: widgetTokenExpiry(),
      },
      secret,
    );
    return withCors(
      Response.json({
        botId: access.bot.id,
        name: access.bot.name,
        token,
        color: readColor(access.bot.primary_color),
        position: readPosition(access.bot.position),
        launcherText: readLauncher(access.bot.launcher_text),
        avatarUrl: readAvatar(access.bot.avatar_url),
        showBranding: access.bot.show_branding,
      }),
      access.cors,
      "GET, OPTIONS",
    );
  } catch (error) {
    captureException(error, { action: "widget-config" });
    return json(500, publicMessage(error));
  }
}

export async function widgetSessionResponse(request: Request, botId: string) {
  try {
    const parsed = botIdSchema.safeParse(botId);
    if (!parsed.success) return json(404, "That bot was not found.");
    const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!secret) return json(500, "Set SUPABASE_SERVICE_ROLE_KEY.");
    const verified = verifyWidgetToken(bearerToken(request.headers.get("authorization")) ?? "", secret);
    if (!verified || verified.botId !== parsed.data) {
      return json(401, "Open the chat from the site widget.");
    }
    const admin = createAdminClient();
    const loaded = await admin.from("bots").select(SESSION_COLUMNS).eq("id", parsed.data).maybeSingle();
    if (loaded.error) {
      captureException(loaded.error, { action: "widget-session" });
      return json(
        500,
        isSchemaMissing(loaded.error) ? SCHEMA_MISSING_MESSAGE : "The widget could not be loaded.",
      );
    }
    const bot = loaded.data;
    if (!bot?.workspace_id || bot.is_demo) return json(404, "That bot was not found.");
    return Response.json({
      name: bot.name,
      welcome: bot.welcome_message,
      suggestions: readSuggestedQuestions(bot.suggested_questions),
      color: readColor(bot.primary_color),
      position: readPosition(bot.position),
      launcherText: readLauncher(bot.launcher_text),
      avatarUrl: readAvatar(bot.avatar_url),
      showBranding: bot.show_branding,
      paused: bot.status === "paused",
      leadFields: bot.lead_capture_enabled ? readLeadFields(bot.lead_fields) : null,
      limitFields: DEFAULT_LEAD_FIELDS,
    });
  } catch (error) {
    captureException(error, { action: "widget-session" });
    return json(500, publicMessage(error));
  }
}
