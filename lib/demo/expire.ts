import "server-only";
import type { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;

/** Deletes demo bots whose expiry has passed. Sources, chunks, and chats cascade. */
export async function sweepExpiredDemos(admin: Admin) {
  const now = new Date().toISOString();
  const deleted = await admin
    .from("bots")
    .delete()
    .eq("is_demo", true)
    .lte("demo_expires_at", now)
    .select("id");
  if (deleted.error) throw new Error(deleted.error.message);
  return deleted.data?.length ?? 0;
}
