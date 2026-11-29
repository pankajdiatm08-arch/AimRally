import Link from "next/link";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import MediaBudgetControl from "./MediaBudgetControl";

export const metadata = { title: "Live media budget" };
export const dynamic = "force-dynamic";

export default async function MediaBudgetPage() {
  const guard = await requireScope("platform");
  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Platform scope required</h1>
        <p className="mt-2 text-sm text-muted-foreground">Only platform administrators may change the monthly live-media ceiling.</p>
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }

  const snapshot = await store().liveDelivery.mediaBudgetSnapshot();
  return (
    <div className="mx-auto max-w-5xl py-6">
      <p className="eyebrow">Cost guardrail</p>
      <h1 className="mt-2 text-3xl font-bold">Live media budget</h1>
      <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
        The platform conservatively reserves a participant&apos;s full scheduled class duration before issuing a metered Cloudflare RealtimeKit token. When the video allowance is tight, the room moves to audio and then to the in-product text experience instead of creating an uncontrolled bill.
      </p>
      <MediaBudgetControl initial={snapshot} />
    </div>
  );
}
