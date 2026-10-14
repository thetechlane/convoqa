import { redirect } from "next/navigation";
import { WorkspaceNameForm } from "@/components/dashboard/workspace-form";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { requireUser } from "@/lib/auth/session";
import { getMemberships } from "@/lib/workspace/queries";

export const metadata = { title: "Create workspace" };

export default async function OnboardingPage() {
  await requireUser();
  const memberships = await getMemberships();
  if (memberships.length > 0) redirect("/bots");

  return (
    <Card className="max-w-lg">
      <CardHeader>
        <CardTitle>Name your workspace</CardTitle>
        <CardDescription>
          A workspace holds the bots, teammates, and plan for one company. You
          start on the Free plan.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <WorkspaceNameForm mode="create" />
      </CardContent>
    </Card>
  );
}
