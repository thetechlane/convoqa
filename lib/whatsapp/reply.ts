import "server-only";
import { decryptSecret } from "@/lib/crypto/secret";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendWhatsappText } from "@/lib/whatsapp/cloud";

export async function deliverAgentReply(input: { botId: string; to: string; body: string }) {
  const admin = createAdminClient();
  const loaded = await admin
    .from("whatsapp_connections")
    .select("phone_number_id, access_token_ciphertext, access_token_iv, status")
    .eq("bot_id", input.botId)
    .eq("status", "connected")
    .limit(1);
  if (loaded.error) throw new Error(loaded.error.message);
  const connection = loaded.data?.[0];
  if (!connection) throw new Error("WhatsApp is not connected for this bot.");
  const accessToken = decryptSecret(connection.access_token_ciphertext, connection.access_token_iv);
  await sendWhatsappText({
    phoneNumberId: connection.phone_number_id,
    accessToken,
    to: input.to,
    body: input.body,
  });
}
