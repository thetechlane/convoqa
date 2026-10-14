import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

export const PLAYGROUND_MESSAGE_LIMIT = 20;
const WINDOW_MS = 60_000;

function minuteWindow(now = Date.now()) {
  const start = new Date(Math.floor(now / WINDOW_MS) * WINDOW_MS);
  return {
    start: start.toISOString(),
    end: new Date(start.getTime() + WINDOW_MS).toISOString(),
  };
}

export const PUBLIC_CHAT_LIMIT = 20;

/** About 20 messages per bucket per minute. Service role only. */
export async function takeRateSlot(bucketKey: string, limit: number) {
  const admin = createAdminClient();
  const window = minuteWindow();

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const existing = await admin
      .from("rate_limits")
      .select("count, window_start")
      .eq("bucket_key", bucketKey)
      .gte("window_start", window.start)
      .lt("window_start", window.end)
      .order("window_start", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (existing.error) throw new Error(existing.error.message);

    if (!existing.data) {
      const inserted = await admin.from("rate_limits").insert({
        bucket_key: bucketKey,
        window_start: window.start,
        count: 1,
      });
      if (!inserted.error) return true;
      if (inserted.error.code !== "23505") throw new Error(inserted.error.message);
      continue;
    }

    if (existing.data.count >= limit) return false;
    const updated = await admin
      .from("rate_limits")
      .update({ count: existing.data.count + 1 })
      .eq("bucket_key", bucketKey)
      .eq("window_start", existing.data.window_start)
      .eq("count", existing.data.count)
      .select("count");
    if (updated.error) throw new Error(updated.error.message);
    if (updated.data && updated.data.length > 0) return true;
  }

  return false;
}

export function takePlaygroundSlot(userId: string) {
  return takeRateSlot(`playground:${userId}`, PLAYGROUND_MESSAGE_LIMIT);
}

export function takePublicChatSlot(botId: string, ip: string) {
  return takeRateSlot(`public:${botId}:${ip}`, PUBLIC_CHAT_LIMIT);
}

export const WIDGET_CONFIG_LIMIT = 60;

export function takeWidgetSlot(ip: string) {
  return takeRateSlot(`widget:${ip}`, WIDGET_CONFIG_LIMIT);
}
