import Link from "next/link";
import { rupees } from "@/lib/format/money";
import { requireRole, myScopes } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import type { AutomaticPayoutQueueItem, ManualPayoutRecord, PayoutMethodSettings, PayoutToPay } from "@/lib/db";
import { PAYOUT_METHOD_LABEL, indiaToday } from "@/lib/payments/payoutMethods";
import { payoutProvider } from "@/lib/payments/payoutProvider";
import ReleaseControls from "./ReleaseControls";
import PayoutMethodPanel from "./PayoutMethodPanel";
import RecordPaymentForm from "./RecordPaymentForm";

const IST_DAY = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const istDay = (iso: string) => (iso ? IST_DAY.format(new Date(iso.length === 10 ? `${iso}T12:00:00+05:30` : iso)) : "");

export const metadata = { title: "Release payouts" };
export const dynamic = "force-dynamic";

/**
 * The release console (migration 038, app layer).
 *
 * ⚠️  RELEASING A MENTOR'S MONEY HAD NO SCREEN. `release_payout` has existed
 *     since 019 and the endpoint since Sprint 5, both requiring an ORDER ID —
 *     and nothing listed held orders, so paying a mentor meant reading an id
 *     out of the database by hand.
 *
 *     `/admin/queue` did not cover it on purpose: that queue is exceptions.
 *     Releasing a delivered milestone is ROUTINE, and routine work with no
 *     console is how mentors end up waiting on money nobody is tracking.
 *
 * ⚠️  THE PAGE OFFERS NO BUTTON IT EXPECTS TO FAIL. Where a release is
 *     blocked — KYC not cleared, a recovery case, a dispute, an unanswered
 *     co-mentor invitation — it says which, in place of the control. A button
 *     that returns a code an operator has to decode is worse than no button.
 */
export default async function AdminPayoutsPage() {
  const guard = await requireRole(["admin"]);
  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">
          {guard.status === 401 ? "Sign in required" : "Admin access needed"}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">{guard.message}</p>
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }

  const scopes = await myScopes();
  if (!scopes.includes("finance")) {
    // Named rather than shown empty: "you are not permitted" and "there is
    // nothing to do" are different messages, and 023 exists for the
    // difference.
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">You need the finance scope</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Releasing money is a financial act. Ask a platform admin — this is
          refused rather than shown empty.
        </p>
        <Link href="/admin/queue" className="btn-ghost mt-5 inline-flex">The main queue</Link>
      </div>
    );
  }

  const payoutsOn = await isEnabled("enablePayouts");
  const orders = await store().payments.releasableOrders(200).catch(() => []);

  /*
   * 283. The method is read fail-closed: if it cannot be read the page says
   * so and offers no release button, exactly as the release function itself
   * refuses. The lists below it are informational and fail open to empty.
   */
  const data = store();
  const settings: PayoutMethodSettings | null = await data.payoutMethods.settings().catch(() => null);
  const [toPay, history, automatic] = await Promise.all([
    data.payoutMethods.toPay(200).catch((): PayoutToPay[] => []),
    data.payoutMethods.history(50).catch((): ManualPayoutRecord[] => []),
    data.payoutMethods.automaticQueue(200).catch((): AutomaticPayoutQueueItem[] => []),
  ]);
  const provider = payoutProvider();
  const method = settings?.method ?? null;
  const today = indiaToday();

  return (
    <div className="mx-auto max-w-4xl py-6">
      <p className="eyebrow">Admin · finance</p>
      <h1 className="mt-2 text-3xl font-bold leading-tight">Release payouts</h1>
      <p className="mb-4 mt-1 text-sm text-muted-foreground">
        Held funds on delivered classes, oldest first. Per milestone, not one
        lump on completion.{" "}
        <Link href="/admin/gst-limit" className="font-semibold text-primary underline underline-offset-4">GST limit tracker</Link>
      </p>

      {settings ? (
        <PayoutMethodPanel settings={settings} automaticReady={provider.ready} automaticNotReadyReason={provider.notReadyReason} />
      ) : (
        <div role="alert" className="card mb-6 border-l-4 border-l-destructive p-4">
          <p className="text-sm font-bold">The payout method cannot be read</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Nothing can be released until it can: the release refuses rather than guess how to pay.
          </p>
        </div>
      )}

      {/* ── Tutors to pay (manual) ── */}
      {(method === "manual" || toPay.length > 0) && (
        <section aria-labelledby="to-pay-heading" className="mb-8">
          <h2 id="to-pay-heading" className="text-xl font-bold">Tutors to pay</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Released to be paid by hand, oldest first. Pay the UPI ID from the business account, then record the reference.
          </p>
          {toPay.length === 0 ? (
            <p className="card mt-3 p-4 text-sm">Nobody is waiting to be paid by hand.</p>
          ) : (
            <ul className="mt-3 space-y-3">
              {toPay.map((p) => (
                <li key={p.payoutId} className="card p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="break-words font-bold">{p.mentorName ?? "A partner"}{p.mentorUsername ? ` (@${p.mentorUsername})` : ""}</p>
                      <p className="mt-1 text-sm text-muted-foreground">
                        {p.sessionTitle ?? "A class"} · payment stage {p.tranche} · released {istDay(p.releasedAt)}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="amount text-lg font-bold">{rupees(p.owedPaise)}</p>
                      <p className="text-xs text-muted-foreground">to pay{p.grossPaise !== p.owedPaise ? ` (${rupees(p.grossPaise)} before TDS)` : ""}</p>
                    </div>
                  </div>
                  {p.holdReasons.length > 0 && (
                    <p className="mt-3 rounded-xl border border-urgent/40 bg-urgent/10 p-3 text-xs text-foreground">
                      <strong>Hold before paying:</strong> {p.holdReasons.join("; ")}.
                    </p>
                  )}
                  <RecordPaymentForm payoutId={p.payoutId} owedPaise={p.owedPaise} vpa={p.vpa} today={today} held={p.holdReasons.length > 0} />
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* ── Automatic queue ── */}
      {(method === "automatic" || automatic.length > 0) && (
        <section aria-labelledby="automatic-heading" className="mb-8">
          <h2 id="automatic-heading" className="text-xl font-bold">Automatic payouts</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {provider.ready ? "Sent on the schedule above unless held." : provider.notReadyReason}
          </p>
          {automatic.length === 0 ? (
            <p className="card mt-3 p-4 text-sm">No automatic payouts are waiting.</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {automatic.map((a) => (
                <li key={a.payoutId} className="card flex flex-wrap items-baseline justify-between gap-2 p-3 text-sm">
                  <span className="min-w-0 flex-1">{a.mentorName ?? "A partner"} · {a.sessionTitle ?? "A class"}</span>
                  <span className="text-muted-foreground">
                    {a.holdReasons.length > 0 ? `Held: ${a.holdReasons.join("; ")}` : !a.hasUpi ? "Needs the partner's UPI ID"
                      : a.dueAt ? `${a.isDue ? "Due since" : "Due"} ${istDay(a.dueAt)}` : ""}
                  </span>
                  <span className="amount">{rupees(a.owedPaise)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <h2 className="mb-3 text-xl font-bold">Release held funds</h2>

      {!payoutsOn && (
        <div className="card mb-6 border-dashed p-4">
          <p className="text-sm font-bold">Payouts are switched off</p>
          <p className="mt-1 text-xs text-muted-foreground">
            The list below is real, and releasing will be refused
            (`FEATURE_DISABLED`) until a platform admin turns{" "}
            <code>enablePayouts</code> on. Shown rather than hidden so the
            backlog is visible before the switch is flipped.
          </p>
        </div>
      )}

      <p className="mb-6">
        <Link href="/admin/queue" className="btn-ghost text-sm">← The main queue</Link>
      </p>

      {orders.length === 0 ? (
        <div className="card p-6">
          <p className="text-sm">
            Nothing held. Money is released after a class completes, so an
            empty list here means every delivered class has been paid out.
          </p>
        </div>
      ) : (
        <ul className="space-y-4">
          {orders.map((o) => {
            const outstanding = o.mentorAmountPaise - o.refundedPaise - o.paidOutPaise;

            // One tranche per declared milestone, which is the model the
            // learner's own timeline uses. Never fewer than one.
            const trancheCount = Math.max(o.milestoneCount, 1);
            const tranches = Array.from({ length: trancheCount }, (_, i) => i + 1);

            return (
              <li key={o.orderId} className="card p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="break-words font-bold leading-snug">
                      {o.sessionTitle ?? "Untitled class"}
                    </p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {o.mentorName} · paid by {o.learnerName}
                      {o.completedAt
                        ? ` · completed ${new Date(o.completedAt).toLocaleDateString("en-IN", {
                            dateStyle: "medium",
                          })}`
                        : " · not completed yet"}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {o.deliveredCount} of {o.milestoneCount}{" "}
                      {o.milestoneCount === 1 ? "milestone" : "milestones"} delivered
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-sm font-bold">{rupees(outstanding)}</p>
                    <p className="text-xs text-muted-foreground">still to release</p>
                    {o.paidOutPaise > 0 && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        {rupees(o.paidOutPaise)} already out
                      </p>
                    )}
                    {o.refundedPaise > 0 && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        {rupees(o.refundedPaise)} refunded
                      </p>
                    )}
                  </div>
                </div>

                {/* Every reason a release will be refused, stated before the
                    controls rather than discovered through them. */}
                {o.pendingCoMentors > 0 && (
                  <p className="mt-3 rounded-xl border border-urgent/40 bg-urgent/10 p-3 text-xs text-urgent">
                    <strong>
                      {o.pendingCoMentors === 1
                        ? "A co-mentor invitation is unanswered."
                        : `${o.pendingCoMentors} co-mentor invitations are unanswered.`}
                    </strong>{" "}
                    Nothing can be released on this class until they accept or
                    the lead withdraws the invitation — while a share is
                    offered and undecided, who the money belongs to is unknown.
                  </p>
                )}
                {o.payoutsHeld && (
                  <p className="mt-3 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
                    <strong>This mentor&apos;s payouts are held</strong> by an open
                    recovery case. Releasing more to somebody who already owes
                    it back is how exposure compounds.
                  </p>
                )}
                {/* 283: a linked account gates Route only. */}
                {!o.kycReady && method === "route" && (
                  <p className="mt-3 rounded-xl border border-border p-3 text-xs text-muted-foreground">
                    <strong>KYC has not cleared</strong> at the gateway, so the
                    aggregator cannot pay them yet. Nothing we can do from here.
                  </p>
                )}
                {o.sessionStatus !== "completed" && (
                  <p className="mt-3 rounded-xl border border-border p-3 text-xs text-muted-foreground">
                    The class is <strong>{o.sessionStatus}</strong>. Nothing is
                    released before delivery.
                  </p>
                )}

                <ReleaseControls
                  orderId={o.orderId}
                  tranches={tranches}
                  released={o.releasedTranches}
                  disputed={o.disputedTranches}
                  deliveredCount={o.deliveredCount}
                  mentorAmountPaise={o.mentorAmountPaise}
                  blocked={
                    method === null
                    || (method === "automatic" && !provider.ready)
                    || o.pendingCoMentors > 0
                    || o.payoutsHeld
                    || (method === "route" && !o.kycReady)
                    || o.sessionStatus !== "completed"
                  }
                  payoutMethodLabel={method ? PAYOUT_METHOD_LABEL[method] : null}
                />

                <p className="mt-3 text-xs text-muted-foreground">
                  <Link href={`/orders/${o.orderId}/tranches`} className="underline">
                    The learner&apos;s view of this ledger
                  </Link>
                </p>
              </li>
            );
          })}
        </ul>
      )}

      {/* ── 283: payments recorded by hand ── */}
      {history.length > 0 && (
        <section aria-labelledby="history-heading" className="mt-10">
          <h2 id="history-heading" className="text-xl font-bold">Recorded payments</h2>
          <p className="mt-1 text-sm text-muted-foreground">Paid by hand, newest first. A record is never edited or deleted.</p>
          <div className="card mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Payments recorded by hand</caption>
              <thead className="text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="p-3 font-semibold">Partner</th>
                  <th scope="col" className="p-3 font-semibold">Paid on</th>
                  <th scope="col" className="p-3 font-semibold">Reference</th>
                  <th scope="col" className="p-3 font-semibold">UPI ID</th>
                  <th scope="col" className="p-3 text-right font-semibold">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {history.map((h) => (
                  <tr key={h.recordId}>
                    <td className="p-3">
                      <span className="block font-medium">{h.mentorName ?? "A partner"}</span>
                      <span className="block text-xs text-muted-foreground">{h.sessionTitle ?? "A class"}{h.recordedByName ? ` · recorded by ${h.recordedByName}` : ""}</span>
                    </td>
                    <td className="p-3">{istDay(h.paidOn)}</td>
                    <td className="p-3 font-mono text-xs">{h.reference}</td>
                    <td className="p-3 font-mono text-xs">{h.paidToVpa}</td>
                    <td className="amount p-3 text-right">{rupees(h.amountPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
