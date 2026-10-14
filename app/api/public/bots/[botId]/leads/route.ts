import { savePublicLead } from "@/lib/leads/save";
import { captureException } from "@/lib/observability/errors";
import { isSchemaMissing, SCHEMA_MISSING_MESSAGE } from "@/lib/supabase/errors";
import { botIdSchema, conversationIdSchema } from "@/lib/validators/bot";
import { verifyWidgetToken } from "@/lib/widget/token";
import { bearerToken, readVisitorToken } from "@/lib/widget/visitor";

function json(status: number, error: string) {
  return Response.json({ error }, { status });
}

export async function POST(request: Request, context: { params: Promise<{ botId: string }> }) {
  try {
    const { botId } = await context.params;
    const parsedBot = botIdSchema.safeParse(botId);
    if (!parsedBot.success) return json(404, "That bot was not found.");
    const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!secret) return json(500, "Set SUPABASE_SERVICE_ROLE_KEY.");
    const verified = verifyWidgetToken(bearerToken(request.headers.get("authorization")) ?? "", secret);
    if (!verified || verified.botId !== parsedBot.data) {
      return json(401, "Open the chat from the site widget.");
    }
    const visitor = readVisitorToken(request.headers.get("x-convoqa-visitor"));
    if (!visitor) return json(400, "Open the chat from the site widget.");

    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      return json(400, "Enter your details.");
    }
    const record =
      payload && typeof payload === "object"
        ? (payload as { conversationId?: unknown; trigger?: unknown; values?: unknown })
        : {};
    const conversationId = conversationIdSchema.safeParse(record.conversationId);
    if (!conversationId.success) return json(400, "That conversation was not found.");

    const result = await savePublicLead({
      botId: parsedBot.data,
      conversationId: conversationId.data,
      visitorToken: visitor,
      trigger: typeof record.trigger === "string" ? record.trigger : "",
      values: record.values,
    });
    if (!result.ok) return json(result.status, result.error);
    return Response.json({ ok: true });
  } catch (error) {
    captureException(error, { action: "public-lead" });
    const message = error instanceof Error ? error.message : "";
    if (message.startsWith("Set ")) return json(500, message);
    if (message === SCHEMA_MISSING_MESSAGE || isSchemaMissing({ message })) {
      return json(500, SCHEMA_MISSING_MESSAGE);
    }
    return json(500, "The lead could not be saved.");
  }
}
