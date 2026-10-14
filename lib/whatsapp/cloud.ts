import "server-only";

const GRAPH_BASE = "https://graph.facebook.com/v21.0";

function graphError(body: unknown, status: number) {
  if (body && typeof body === "object") {
    const message = (body as { error?: { message?: unknown } }).error?.message;
    if (typeof message === "string" && message.trim()) {
      return `WhatsApp ${message.trim().slice(0, 240)}`;
    }
  }
  return `WhatsApp returned ${status}.`;
}

export async function sendWhatsappText(input: {
  phoneNumberId: string;
  accessToken: string;
  to: string;
  body: string;
}) {
  const response = await fetch(`${GRAPH_BASE}/${encodeURIComponent(input.phoneNumberId)}/messages`, {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
    headers: {
      Authorization: `Bearer ${input.accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: input.to,
      type: "text",
      text: { preview_url: false, body: input.body.slice(0, 4000) },
    }),
  });
  const text = await response.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      parsed = null;
    }
  }
  if (!response.ok) throw new Error(graphError(parsed, response.status));
}
