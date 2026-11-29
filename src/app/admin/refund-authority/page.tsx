import BackLink from "@/components/common/BackLink";
import { requireScope } from "@/lib/auth/guards";
import AuthorityQueues from "./AuthorityQueues";

export const metadata = { title: "Refund authority" };
export const dynamic = "force-dynamic";

/**
 * The two queues staff work about who decides refund terms (158).
 *
 * ⚠️  SEPARATE FROM `/admin/refunds`, WHICH IS THE MATRIX. That page sets
 *     capability directly and applies to everybody at once; this one answers
 *     requests that other people raised, one at a time, with a reason they
 *     will read. Same scope, different job — putting a queue inside a
 *     settings screen is how items sit unworked because nobody thinks of a
 *     settings page as having an inbox.
 *
 * ⚠️  `finance`, not merely `admin`. Both decisions are about who may keep or
 *     return a learner's money.
 */
export default async function RefundAuthorityPage() {
  const guard = await requireScope("finance");
  if (!guard.ok) {
    return (
      <div className="card mx-auto max-w-md p-6 text-center">
        <h1 className="text-xl font-bold">Finance access needed</h1>
        <p className="mt-2 text-sm text-muted-foreground">{guard.message}</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl py-6">
      <BackLink href="/admin/refunds" label="Back to refund controls" />
      <p className="eyebrow mt-2">Money</p>
      <h1 className="mt-2 text-3xl font-bold leading-tight">Refund authority</h1>
      <p className="mt-3 max-w-2xl text-sm text-muted-foreground">
        Requests from institutions, and disagreements the two sides asked us to
        settle. Nothing here is something we decided to look at — every item was
        sent to us, and every answer carries a reason they read.
      </p>

      <AuthorityQueues />
    </div>
  );
}
