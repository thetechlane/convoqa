import { widgetConfigResponse, widgetOptionsResponse } from "@/lib/widget/config";

export async function OPTIONS(request: Request, context: { params: Promise<{ botId: string }> }) {
  const { botId } = await context.params;
  return widgetOptionsResponse(request, botId);
}

export async function GET(request: Request, context: { params: Promise<{ botId: string }> }) {
  const { botId } = await context.params;
  return widgetConfigResponse(request, botId);
}
