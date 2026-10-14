import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <div className="mx-auto flex min-h-[60vh] max-w-lg flex-col justify-center gap-4 px-6">
      <h1 className="text-xl font-semibold">Page not found</h1>
      <p className="text-sm text-muted-foreground">
        That link does not match a Convoqa page.
      </p>
      <Button asChild className="h-10 w-fit">
        <Link href="/">Back home</Link>
      </Button>
    </div>
  );
}
