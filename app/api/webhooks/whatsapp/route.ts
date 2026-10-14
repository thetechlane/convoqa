import { captureException } from "@/lib/observability/errors";
import { verifyWhatsappSignature } from "@/lib/whatsapp/sign";
import { readInboundWhatsapp } from "@/lib/whatsapp/payload";
import { answerWhatsappMessage } from "@/lib/whatsapp/turn";

export async function GET(request: Request) {
  const secret = process.env.WHATSAPP_VERIFY_TOKEN?.trim();
  if (!secret) return new Response("Set WHATSAPP_VERIFY_TOKEN.", { status: 500 });
  const url = new URL(request.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");
  if (mode !== "subscribe" || token !== secret || !challenge) {
    return new Response("Invalid WhatsApp verification.", { status: 403 });
  }
  return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

export async function POST(request: Request) {
  const secret = process.env.WHATSAPP_APP_SECRET?.trim();
  if (!secret) return new Response("Set WHATSAPP_APP_SECRET.", { status: 500 });
  const raw = await request.text();
  if (!verifyWhatsappSignature(raw, request.headers.get("x-hub-signature-256"), secret)) {
    return new Response("Invalid WhatsApp signature.", { status: 400 });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw) as unknown;
  } catch {
    return new Response("Invalid WhatsApp payload.", { status: 400 });
  }

  try {
    const messages = readInboundWhatsapp(body);
    for (const message of messages) {
      await answerWhatsappMessage(message);
    }
    return Response.json({ received: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.startsWith("Set ") || message.startsWith("TOKEN_ENCRYPTION_KEY")) {
      return new Response(message, { status: 500 });
    }
    captureException(error, { action: "whatsapp-webhook" });
    return new Response("The WhatsApp reply failed.", { status: 500 });
  }
}
