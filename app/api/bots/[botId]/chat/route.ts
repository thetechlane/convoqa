import { playgroundResponse } from "@/lib/rag/chat";

export async function POST(
  request: Request,
  context: { params: Promise<{ botId: string }> },
) {
  const { botId } = await context.params;
  return playgroundResponse(request, botId);
}
