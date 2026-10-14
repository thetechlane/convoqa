import { publicChatResponse } from "@/lib/rag/chat";

export async function POST(request: Request, context: { params: Promise<{ botId: string }> }) {
  const { botId } = await context.params;
  return publicChatResponse(request, botId);
}
