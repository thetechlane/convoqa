import { answerDemo } from "@/lib/demo/chat";
import { clientIp } from "@/lib/http/client-ip";
import { takeRateSlot, PUBLIC_CHAT_LIMIT } from "@/lib/rag/limits";
import { captureException } from "@/lib/observability/errors";
import { isSchemaMissing, SCHEMA_MISSING_MESSAGE } from "@/lib/supabase/errors";
import { botIdSchema, chatMessageSchema, conversationIdSchema } from "@/lib/validators/bot";
import { readVisitorToken } from "@/lib/widget/visitor";

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status });
}

export async function POST(request: Request) {
  try {
    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      return jsonError("Enter a message.", 400);
    }
    const record = payload && typeof payload === "object" ? (payload as { message?: unknown; conversationId?: unknown; botId?: unknown }) : {};
    const botId = botIdSchema.safeParse(record.botId);
    if (!botId.success) return jsonError("That demo was not found.", 404);
    const message = chatMessageSchema.safeParse(record.message);
    if (!message.success) return jsonError(message.error.issues[0]?.message ?? "Enter a message.", 400);
    let conversationId: string | null = null;
    if (record.conversationId != null) {
      const parsedId = conversationIdSchema.safeParse(record.conversationId);
      if (!parsedId.success) return jsonError("That conversation was not found.", 400);
      conversationId = parsedId.data;
    }
    const visitor = readVisitorToken(request.headers.get("x-convoqa-visitor"));
    if (!visitor) return jsonError("Open the demo from this page.", 400);
    if (!(await takeRateSlot(`demo:${botId.data}:${clientIp(request)}`, PUBLIC_CHAT_LIMIT))) {
      return jsonError("Too many messages. Wait a minute and try again.", 429);
    }
    const result = await answerDemo({
      botId: botId.data,
      visitorToken: visitor,
      message: message.data,
      conversationId,
    });
    if (!result.ok) return jsonError(result.error, result.status);
    return Response.json({ conversationId: result.conversationId, answer: result.answer });
  } catch (error) {
    captureException(error, { action: "demo-chat" });
    const message = error instanceof Error ? error.message : "";
    if (message.startsWith("Set ")) return jsonError(message, 500);
    if (isSchemaMissing({ message })) return jsonError(SCHEMA_MISSING_MESSAGE, 500);
    return jsonError("The chat could not be completed.", 500);
  }
}
