import Link from "next/link";
import BackLink from "@/components/common/BackLink";
import { rupees } from "@/lib/format/money";
import { requireScope } from "@/lib/auth/guards";
import { serviceStore, store } from "@/lib/db";
import { explain } from "@/lib/payments/reconciliation";
import RunReconciliation from "./RunReconciliation";

export const dynamic = "force-dynamic";
export const metadata = { title: "Reconciliation" };

/**
 * Does our ledger agree with the aggregator's?
 *
 * ⚠️  THE ENDPOINTS EXISTED AND THIS SCREEN DID NOT, SO THE ANSWER REQUIRED
 *     A TERMINAL AND A SERVICE KEY.
 *
 *     `/api/admin/reconciliation` has been there since 021 and
 *     `unbound_payment_orders` since 183, reachable only by script. An
 *     operator asking "is any money stranded right now?" should not need
 *     either — and the question is asked at 9am by whoever is on, not by
 *     whoever wrote the script.
 *
 * ⚠️  IT REPORTS; IT CORRECTS NOTHING IN BULK. Running a comparison writes
 *     no money state, and each discrepancy is resolved one at a time with a
 *     reason. A dashboard button that "fixes" a ledger is how a reconciliation
 *     tool becomes the thing that needs reconciling.
 */
export default async function ReconciliationPage() {
  const guard = await requireScope("finance");
  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Finance access required</h1>
        <p className="mt-2 text-sm text-muted-foreground">{guard.message}</p>
        <Link href="/admin" className="btn-secondary mt-5 inline-flex">Back to admin</Link>
      </div>
    );
  }

  const data = store();
  const [runs, open, unbound, refundsAttention] = await Promise.all([
    data.finance.runs().catch(() => []),
    data.finance.openDiscrepancies().catch(() => []),
    // Service-role: the view spans every learner, so no user-scoped policy
    // returns it. The scope guard above is the authority.
    serviceStore().payments.unboundOrders().catch(() => []),
    // 267. Through the request client: the RPC checks the finance scope
    // against the signed-in admin (a service client has no auth.uid()).
    data.payments.refundsNeedingAttention().catch(() => []),
  ]);

  const unmatchedCaptures = unbound[0]?.unmatchedCaptureEvents ?? 0;
  const bindingsHealthy = unbound.length === 0 && unmatchedCaptures === 0;

  return (
    <div className="space-y-6 py-6">
      <BackLink href="/admin" label="Back to admin" />
      <div>
        <p className="eyebrow">Finance</p>
        <h1 className="mt-1 text-2xl font-bold">Reconciliation</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Our ledger against the aggregator&apos;s. Comparing changes no money —
          every correction below is a separate, audited action.
        </p>
      </div>

      {/*
        ⚠️  THE BINDING CHECK COMES FIRST, ABOVE THE DAILY LEDGER.

            An unbound order is money that CANNOT arrive: no webhook can find
            it, so it will never appear as a discrepancy in a daily run
            either. It is the one failure that is invisible to the report
            below, which is exactly why it is above it.
      */}
      <section
        className={`card p-5 ${bindingsHealthy ? "" : "border-destructive/40 bg-destructive/5"}`}
      >
        <h2 className="font-bold">
          {bindingsHealthy ? "Every order is reachable by a webhook" : "Orders no webhook can reach"}
        </h2>
        {bindingsHealthy ? (
          <p className="mt-1 text-sm text-muted-foreground">
            No unbound orders, and no signed capture has arrived without a
            matching order.
          </p>
        ) : (
          <>
            <p className="mt-1 text-sm">
              <strong>{unbound.length}</strong>{" "}
              {unbound.length === 1 ? "order has" : "orders have"} no aggregator
              binding, and <strong>{unmatchedCaptures}</strong> signed{" "}
              {unmatchedCaptures === 1 ? "capture" : "captures"} arrived matching
              no order. Money may have moved with nothing on our side to attach
              it to.
            </p>
            <p className="mt-2 text-xs text-muted-foreground">
              Expected on any database that ran before migration 182, when a
              silent RLS no-op left every binding NULL. Re-bind through
              checkout, never by hand.
            </p>
            <ul className="mt-3 space-y-2 text-xs">
              {unbound.slice(0, 20).map((o) => (
                <li key={o.orderId} className="rounded-lg border border-border p-2">
                  <span className="font-mono">{o.orderId.slice(0, 8)}</span>
                  {" · "}{rupees(o.amountPaise)}
                  {" · "}{o.status}
                  {" · "}{new Date(o.createdAt).toLocaleDateString("en-IN")}
                </li>
              ))}
            </ul>
            {unbound.length > 20 && (
              <p className="mt-2 text-xs text-muted-foreground">
                …and {unbound.length - 20} more.
              </p>
            )}
          </>
        )}
      </section>

      {/*
        267. Money owed to a learner that cannot reach them on its own: a
        refund with no payment reference to travel on, or a second charge
        being given back. Beside the binding check because both are the same
        question — is any money stranded right now?
      */}
      <section
        className={`card p-5 ${refundsAttention.length === 0 ? "" : "border-destructive/40 bg-destructive/5"}`}
      >
        <h2 className="font-bold">
          {refundsAttention.length === 0 ? "No refund is stuck" : "Refunds that need finance"}
        </h2>
        {refundsAttention.length === 0 ? (
          <p className="mt-1 text-sm text-muted-foreground">
            Every owed refund has a payment to go back against, and nobody has been charged twice.
          </p>
        ) : (
          <ul className="mt-3 space-y-2 text-xs">
            {refundsAttention.slice(0, 20).map((r) => (
              <li key={r.refundId} className="rounded-lg border border-border p-2">
                <span className="font-semibold">
                  {r.kind === "second_capture"
                    ? "Charged twice — refund on its way"
                    : r.kind === "awaiting_payment_id"
                      ? "Waiting for the payment reference"
                      : "Failed: payment reference missing"}
                </span>
                {" · "}{rupees(r.amountPaise)}
                {" · order "}<span className="font-mono">{r.orderId.slice(0, 8)}</span>
                {" · "}{r.paymentReferenceKnown ? "reference now recorded" : "no reference yet"}
              </li>
            ))}
          </ul>
        )}
        {refundsAttention.length > 20 && (
          <p className="mt-2 text-xs text-muted-foreground">
            …and {refundsAttention.length - 20} more.
          </p>
        )}
      </section>

      {/* Yesterday, computed HERE so the client's first render cannot disagree
          across UTC midnight. A gateway's settlement file for today is
          incomplete until the day closes, which is why it is not today. */}
      <RunReconciliation
        defaultRunDate={new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)}
      />

      <section className="card p-5">
        <h2 className="font-bold">Open discrepancies</h2>
        {open.length === 0 ? (
          <p className="mt-1 text-sm text-muted-foreground">
            Nothing open. Either the ledgers agree or nothing has been compared
            yet — the runs below say which.
          </p>
        ) : (
          <ul className="mt-3 space-y-3">
            {open.map((d) => {
              const { headline, action } = explain(d);
              return (
                <li key={d.id} className="rounded-xl border border-border p-4 text-sm">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="font-bold">{headline}</p>
                    <span className="text-xs font-medium text-muted-foreground">
                      {d.status === "escalated" ? "Escalated" : "Open"}
                    </span>
                  </div>
                  {/* The action, not the code. `unrecorded_refund` tells the
                      person reading this at 9am nothing about what to do. */}
                  <p className="mt-1 text-muted-foreground">{action}</p>
                  <p className="mt-2 text-xs text-muted-foreground">
                    ours {d.ourState ?? "—"}
                    {d.ourAmountPaise !== null && ` (${rupees(d.ourAmountPaise)})`}
                    {" · theirs "}{d.theirState ?? "—"}
                    {d.theirAmountPaise !== null && ` (${rupees(d.theirAmountPaise)})`}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="card p-5">
        <h2 className="font-bold">Recent runs</h2>
        {runs.length === 0 ? (
          <p className="mt-1 text-sm text-muted-foreground">
            Nothing has been compared yet.
          </p>
        ) : (
          <ul className="mt-3 space-y-2 text-sm">
            {runs.slice(0, 14).map((r) => (
              <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-2 rounded-lg border border-border p-3">
                <span className="font-semibold">{r.runDate}</span>
                <span className="text-muted-foreground">
                  {r.matched} of {r.compared} matched
                  {r.discrepancies > 0 && ` · ${r.discrepancies} differed`}
                </span>
                <span
                  className={`text-xs font-bold ${
                    r.status === "clean" ? "text-success"
                      : r.status === "failed" ? "text-destructive" : "text-urgent"
                  }`}
                >
                  {r.status === "clean" ? "Clean"
                    : r.status === "discrepancies_found" ? "Differences found"
                    : r.status === "failed" ? "Failed" : "Running"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
