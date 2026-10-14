import Link from "next/link";
import { signOut } from "@/server/actions/auth";
import { switchWorkspace } from "@/server/actions/workspace";
import type { SessionUser } from "@/lib/auth/session";
import type { Membership } from "@/lib/workspace/membership";
import { DashboardNav } from "@/components/dashboard/nav";
import { MobileNav } from "@/components/dashboard/mobile-nav";
import { Button } from "@/components/ui/button";

export function DashboardShell({
  user,
  memberships,
  active,
  children,
}: {
  user: SessionUser;
  memberships: Membership[];
  active: Membership | null;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <header className="border-b bg-card">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4">
          <MobileNav />
          <Link href="/bots" className="font-semibold tracking-tight">
            Convoqa
          </Link>
          {active ? (
            <p className="hidden text-sm text-muted-foreground sm:block">
              {active.workspace.name}
            </p>
          ) : null}
          <div className="ml-auto flex items-center gap-3">
            {memberships.length > 1 ? (
              <form action={switchWorkspace} className="flex items-center gap-2">
                <label className="sr-only" htmlFor="workspaceId">
                  Workspace
                </label>
                <select
                  id="workspaceId"
                  name="workspaceId"
                  defaultValue={active?.workspaceId}
                  className="h-8 rounded-lg border border-input bg-background px-2 text-sm"
                >
                  {memberships.map((membership) => (
                    <option key={membership.workspaceId} value={membership.workspaceId}>
                      {membership.workspace.name}
                    </option>
                  ))}
                </select>
                <Button type="submit" variant="outline" size="sm">
                  Switch
                </Button>
              </form>
            ) : null}
            <p className="hidden max-w-40 truncate text-sm text-muted-foreground md:block">
              {user.email}
            </p>
            <form action={signOut}>
              <Button type="submit" variant="outline" size="sm">
                Sign out
              </Button>
            </form>
          </div>
        </div>
      </header>
      <div className="mx-auto grid w-full max-w-6xl flex-1 gap-6 px-4 py-6 md:grid-cols-[200px_1fr]">
        <aside className="hidden md:block">
          {active ? <DashboardNav /> : null}
        </aside>
        <div className="min-w-0">{children}</div>
      </div>
    </div>
  );
}
