import { Suspense } from "react";
import { redirect } from "next/navigation";
import { DashboardShell } from "@/components/dashboard/shell";
import { getCurrentUser } from "@/lib/auth/session";
import { getActiveMembership, getMemberships } from "@/lib/workspace/queries";

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <Suspense fallback={<DashboardFallback />}>
      <DashboardFrame>{children}</DashboardFrame>
    </Suspense>
  );
}

async function DashboardFrame({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const memberships = await getMemberships();
  const active = await getActiveMembership(memberships);

  return (
    <DashboardShell user={user} memberships={memberships} active={active}>
      {children}
    </DashboardShell>
  );
}

function DashboardFallback() {
  return (
    <div className="mx-auto grid w-full max-w-6xl gap-6 px-4 py-8">
      <div className="h-8 w-40 rounded-lg bg-muted" />
      <div className="h-40 rounded-xl bg-muted" />
    </div>
  );
}
