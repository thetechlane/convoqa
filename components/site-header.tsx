import Link from "next/link";
import { getCurrentUser } from "@/lib/auth/session";
import { hasPublicSupabaseEnv } from "@/lib/supabase/env";
import { Button } from "@/components/ui/button";

export async function SiteHeader() {
  const user = hasPublicSupabaseEnv() ? await getCurrentUser() : null;

  return (
    <header className="border-b">
      <div className="mx-auto flex h-14 w-full max-w-5xl items-center px-6">
        <Link href="/" className="font-semibold tracking-tight">
          Convoqa
        </Link>
        <div className="ml-auto flex items-center gap-2">
          {user ? (
            <Button asChild size="sm">
              <Link href="/bots">Open workspace</Link>
            </Button>
          ) : (
            <>
              <Button asChild variant="ghost" size="sm">
                <Link href="/login">Sign in</Link>
              </Button>
              <Button asChild size="sm">
                <Link href="/signup">Sign up</Link>
              </Button>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
