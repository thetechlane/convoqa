import { hashInviteToken } from "@/lib/auth/invite-token";
import { captureException } from "@/lib/observability/errors";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSchemaMissing, SCHEMA_MISSING_MESSAGE } from "@/lib/supabase/errors";
import { botIdSchema, conversationIdSchema } from "@/lib/validators/bot";
import { bearerToken, readVisitorToken } from "@/lib/widget/visitor";
import { verifyWidgetToken } from "@/lib/widget/token";

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status });
}

export async function GET(request: Request, context: { params: Promise<{ botId: string }> }) {
  try {
    const { botId } = await context.params;
    const parsedBot = botIdSchema.safeParse(botId);
    if (!parsedBot.success) return jsonError("That bot was not found.", 404);
    const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!secret) return jsonError("Set SUPABASE_SERVICE_ROLE_KEY.", 500);
    const verified = verifyWidgetToken(bearerToken(request.headers.get("authorization")) ?? "", secret);
    if (!verified || verified.botId !== parsedBot.data) {
      return jsonError("Open the chat from the site widget.", 401);
    }
    const visitor = readVisitorToken(request.headers.get("x-convoqa-visitor"));
    if (!visitor) return jsonError("Open the chat from the site widget.", 400);
    const conversationId = conversationIdSchema.safeParse(
      new URL(request.url).searchParams.get("conversationId"),
    );
    if (!conversationId.success) return jsonError("That conversation was not found.", 404);

    const admin = createAdminClient();
    const conversation = await admin
      .from("conversations")
      .select("id")
      .eq("id", conversationId.data)
      .eq("bot_id", parsedBot.data)
      .eq("channel", "web")
      .eq("visitor_token_hash", hashInviteToken(visitor))
      .maybeSingle();
    if (conversation.error) throw new Error(conversation.error.message);
    if (!conversation.data) return jsonError("That conversation was not found.", 404);

    const messages = await admin
      .from("messages")
      .select("id, content, created_at")
      .eq("conversation_id", conversation.data.id)
      .eq("role", "agent")
      .order("created_at", { ascending: true })
      .limit(50);
    if (messages.error) throw new Error(messages.error.message);
    return Response.json({
      messages: (messages.data ?? []).map((message) => ({
        id: message.id,
        content: message.content,
      })),
    });
  } catch (error) {
    captureException(error, { action: "widget-thread" });
    const message = error instanceof Error ? error.message : "";
    if (message.startsWith("Set ")) return jsonError(message, 500);
    if (isSchemaMissing({ message })) return jsonError(SCHEMA_MISSING_MESSAGE, 500);
    return jsonError("The chat could not be loaded.", 500);
  }
}
