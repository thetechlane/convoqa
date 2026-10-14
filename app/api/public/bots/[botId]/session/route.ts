import { widgetSessionResponse } from "@/lib/widget/config";

export async function GET(request: Request, context: { params: Promise<{ botId: string }> }) {
  const { botId } = await context.params;
  return widgetSessionResponse(request, botId);
}
