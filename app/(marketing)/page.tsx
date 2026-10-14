import { Suspense } from "react";
import { headers } from "next/headers";
import Link from "next/link";
import { PricingTable } from "@/components/marketing/pricing";
import { SiteHeader } from "@/components/site-header";
import { Button } from "@/components/ui/button";
import { defaultBillingCurrency } from "@/lib/billing/geo";

export default function HomePage() {
  return (
    <div className="flex flex-1 flex-col">
      <Suspense fallback={<div className="h-14 border-b" />}>
        <SiteHeader />
      </Suspense>
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-12 px-6 py-16">
        <div className="grid gap-8">
          <p className="text-sm font-medium text-primary">Convoqa</p>
          <div className="grid gap-4">
            <h1 className="max-w-xl text-4xl font-semibold tracking-tight sm:text-5xl">
              Answers from your own website.
            </h1>
            <p className="max-w-xl text-lg leading-8 text-muted-foreground">
              Train a chatbot on the pages you choose, put it on your site, and
              use the same answers in WhatsApp. Visitors who need a person leave
              their contact details.
            </p>
          </div>
          <div className="flex flex-col gap-3 sm:flex-row">
            <Button asChild className="h-10">
              <Link href="/signup">Create a workspace</Link>
            </Button>
            <Button asChild variant="outline" className="h-10">
              <Link href="/demo">Try the demo</Link>
            </Button>
            <Button asChild variant="outline" className="h-10">
              <Link href="/login">Sign in</Link>
            </Button>
          </div>
        </div>
        <Suspense fallback={<p className="text-sm text-muted-foreground">Loading plans…</p>}>
          <PricingSection />
        </Suspense>
      </main>
    </div>
  );
}

async function PricingSection() {
  const headerStore = await headers();
  return <PricingTable initialCurrency={defaultBillingCurrency(headerStore.get("x-vercel-ip-country"))} />;
}
