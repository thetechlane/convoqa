import { Suspense } from "react";
import Link from "next/link";
import { AcceptInviteForm } from "@/app/invite/[token]/accept-form";
import { getCurrentUser } from "@/lib/auth/session";
import { signOut } from "@/server/actions/auth";
import { hasPublicSupabaseEnv } from "@/lib/supabase/env";
import { inviteTokenSchema } from "@/lib/validators/auth";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export const metadata = { title: "Invite" };

export default function InvitePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  return (
    <Suspense fallback={<div className="mx-auto mt-16 h-40 max-w-md" />}>
      <InviteContent params={params} />
    </Suspense>
  );
}

async function InviteContent({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const valid = inviteTokenSchema.safeParse(token);
  const user =
    valid.success && hasPublicSupabaseEnv() ? await getCurrentUser() : null;
  const next = `/invite/${token}`;

  return (
    <main className="mx-auto flex min-h-full w-full max-w-md flex-1 flex-col justify-center px-6 py-16">
      <Card>
        <CardHeader>
          <CardTitle>Workspace invite</CardTitle>
          <CardDescription>
            {valid.success
              ? "Accept with the email address the invite was sent to."
              : "This invite link is not valid."}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {!valid.success ? (
            <Button asChild className="h-10">
              <Link href="/">Back home</Link>
            </Button>
          ) : user ? (
            <>
              <p className="text-sm text-muted-foreground">
                Signed in as {user.email}.
              </p>
              <AcceptInviteForm token={token} />
              <form action={signOut}>
                <input
                  type="hidden"
                  name="next"
                  value={`/login?next=${encodeURIComponent(next)}`}
                />
                <Button type="submit" variant="outline" className="h-10 w-full">
                  Use a different account
                </Button>
              </form>
            </>
          ) : (
            <div className="flex flex-col gap-2">
              <Button asChild className="h-10">
                <Link href={`/login?next=${encodeURIComponent(next)}`}>Sign in</Link>
              </Button>
              <Button asChild variant="outline" className="h-10">
                <Link href={`/signup?next=${encodeURIComponent(next)}`}>
                  Create an account
                </Link>
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
