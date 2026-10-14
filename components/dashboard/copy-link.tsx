"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function CopyLink({
  url,
  label = "Invite link",
  multiline = false,
}: {
  url: string;
  label?: string;
  multiline?: boolean;
}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="flex gap-2">
      {multiline ? (
        <textarea
          readOnly
          value={url}
          aria-label={label}
          rows={3}
          className="min-h-20 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm"
        />
      ) : (
        <Input readOnly value={url} aria-label={label} className="h-10" />
      )}
      <Button type="button" variant="outline" className="h-10" onClick={copy}>
        {copied ? "Copied" : "Copy"}
      </Button>
    </div>
  );
}
