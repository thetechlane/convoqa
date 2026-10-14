"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { advanceCrawl } from "@/server/actions/bots";
import { Alert, AlertDescription } from "@/components/ui/alert";

/** Keeps a training bot moving while this page is open. Vercel cron does the same once a minute. */
export function CrawlRunner({ botId, active }: { botId: string; active: boolean }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!active || error) return;
    let stopped = false;
    let running = false;

    async function tick() {
      if (stopped || running) return;
      running = true;
      const result = await advanceCrawl(botId);
      running = false;
      if (stopped) return;
      if (result.error) {
        setError(result.error);
        return;
      }
      router.refresh();
      if (result.status !== "crawling") stopped = true;
    }

    void tick();
    const timer = setInterval(() => void tick(), 4000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [active, botId, error, router]);

  if (!error) return null;
  return (
    <Alert variant="destructive">
      <AlertDescription>{error}</AlertDescription>
    </Alert>
  );
}
