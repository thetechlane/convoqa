import { WorkspaceNameForm } from "@/components/dashboard/workspace-form";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { requireWorkspace } from "@/lib/workspace/queries";

export const metadata = { title: "Workspace" };

export default async function WorkspaceSettingsPage() {
  const { active } = await requireWorkspace();

  return (
    <div className="grid max-w-lg gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Workspace</h1>
        <p className="text-sm text-muted-foreground">
          Address: {active.workspace.slug}
        </p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Name</CardTitle>
          <CardDescription>
            {active.role === "owner"
              ? "Owners can rename the workspace. The address stays the same."
              : "Only an owner can rename this workspace."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {active.role === "owner" ? (
            <WorkspaceNameForm mode="rename" defaultName={active.workspace.name} />
          ) : (
            <p className="text-sm">{active.workspace.name}</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
