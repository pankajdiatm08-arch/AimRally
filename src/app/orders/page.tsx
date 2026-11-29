import Link from "next/link";
import BackLink from "@/components/common/BackLink";
import { BadgeCheck, CreditCard, ReceiptText, Wallet } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import MoneyPosition from "@/components/money/Money";
import { rupees } from "@/lib/format/money";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import { withdrawalBlockedBySwitch } from "@/lib/payments/refundPolicy";
import { PendingSettlementWatch } from "./PendingSettlementWatch";

export const metadata = { title: "Your payments" };
export const dynamic = "force-dynamic";

/**
 * Phase C, Journey 1 — order status and invoices in one place.
 *
 * Two rules from the spec, applied:
 *
 *   · **Money screens state the position plainly.** Every order renders
 *     through `MoneyPosition`, which never shows a raw state name.
 *   · **Credit notes sit against their original invoice**, not as
 *     separate rows. A refund is a correction to an invoice, and listing
 *     it alongside reads as a second charge.
 */
export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<{ justPaid?: string }>;
}) {
  const { justPaid } = await searchParams;
  const identity = await getIdentity();

  if (!identity) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Sign in required</h1>
        <p className="mt-2 text-sm text-muted-foreground">Your payments are private to you.</p>
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }

  const data = store();
  const orders = await data.payments.myOrders(identity.userId);
  const invoices = await data.payments.myInvoices(identity.userId);
  /**
   * Zero when the rail is switched off, so the tile below simply does not
   * render — no separate flag check, and no chance of a link to a page that
   * 404s. `catch` because a balance is a nicety on a page whose job is
   * showing orders: rule 7 says fail open on cosmetics.
   */
  const creditBalance = (await isEnabled("enableStoreCreditRail"))
    ? await data.payments.creditBalance(identity.userId).catch(() => 0)
    : 0;

  const invoiceFor = new Map(invoices.map((i) => [i.orderId, i]));

  /**
   * An order the aggregator has not settled yet. `created` and `attempted`
   * are the two states between "the bank said yes" and the webhook writing
   * `paid_held` — the exact window the banner below describes and the page
   * previously never re-read.
   */
  const awaitingSettlement = orders.some(
    (o) => o.status === "created" || o.status === "attempted"
  );

  // "Withdraw from this class" only where withdrawing can actually be done:
  // the withdraw page itself refuses while the switches are off (264's
  // follow-up), so offering the link there was a door to a "not now".
  const [refundsOn, learnerWithdrawalRefundsOn] = await Promise.all([
    isEnabled("enableRefunds"),
    isEnabled("enableLearnerWithdrawalRefunds"),
  ]);
  const withdrawalPaused = withdrawalBlockedBySwitch({ refundsOn, learnerWithdrawalRefundsOn, reasonCode: "policy_withdrawal" });

  // Resolved BEFORE the JSX. `orders.map(async …)` produces an array of
  // promises, which React cannot render — it silently yields nothing
  // useful rather than failing loudly.
  const rows = await Promise.all(
    orders.map(async (order) => {
      const session = order.sessionId
        ? await data.sessions.summary(order.sessionId)
        : null;
      return {
        order,
        session,
        invoice: invoiceFor.get(order.id) ?? null,
        refunds: await data.payments.refundsFor(order.id),
        policy: await data.refundPolicies.forOrder(order.id),
        canWithdraw:
          !withdrawalPaused &&
          order.status === "paid_held" &&
          !!session &&
          (session.status === "scheduled" || session.status === "confirmed"),
      };
    })
  );

  return (
    <div className="mx-auto max-w-3xl py-6">
      <PageHeader
        back={<BackLink href="/progress" label="Back to your progress" />}
        tone="calm"
        icon={ReceiptText}
        eyebrow="Payments"
        title="Your payments"
        description="Every class you have paid for, where that money is now, and its invoice."
      />

      {/* ⚠️  ONLY WHEN THERE IS A BALANCE. Somebody who has never had credit
          is not told the feature exists — the instruction was to keep this
          low-profile, and an empty "₹0 credit" tile is an advertisement.
          Somebody who HAS credit needs to find it, so the tile appears the
          moment there is something in it. */}
      {/* 9 Oct: a coloured money box, not a white card. Credit is money that
          came back to the learner, so it is the leaf "returned" box — and
          never `card-interactive`, which this money page must not carry. */}
      {creditBalance > 0 && (
        <Link
          href="/credit"
          className="money-returned group mt-4 flex flex-wrap items-center justify-between gap-3 transition hover:border-success focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          <span className="flex min-w-0 items-center gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-success text-success-foreground" aria-hidden>
              <Wallet className="h-5 w-5" />
            </span>
            <span>
              <span className="block text-sm font-bold"><span className="amount">{rupees(creditBalance)}</span> in credit</span>
              <span className="block text-xs text-foreground">
                Used automatically on your next seat
              </span>
            </span>
          </span>
          <span className="text-sm font-semibold text-success group-hover:underline">See the detail</span>
        </Link>
      )}

      {/* Leaf, the colour of "confirmed": the bank has said yes. The wait
          that follows is described in words and by the watcher, never in
          marigold — marigold means a group forming, not money pending. */}
      {justPaid === "1" && (
        <div role="status" className="mt-4">
          <SectionPanel tone="success" icon={BadgeCheck} title="Your bank confirmed the payment.">
            <p className="text-sm text-foreground">
              Our payment provider&rsquo;s final confirmation is usually instant. The order
              below then moves to &ldquo;Held&rdquo;.
            </p>
            {/*
              The sentence above is a promise this page did not keep: it is a
              server component and nothing ever re-read the status, so the
              ledger settled while the open tab showed the old value. The
              watcher is bounded and stops with a button rather than polling
              forever.
            */}
            <PendingSettlementWatch pending={awaitingSettlement} />
          </SectionPanel>
        </div>
      )}

      <SectionPanel tone="brand" icon={CreditCard} title="Classes you have paid for" className="mt-6">
      {orders.length === 0 ? (
        <div className="card p-6">
          <p className="text-sm">
            Nothing yet. Free classes never appear here — there is nothing to pay.
          </p>
          <Link href="/discover" className="btn-primary mt-4 inline-flex">Find a class</Link>
        </div>
      ) : (
        <div className="space-y-4">
          {rows.map(({ order, session, invoice, refunds, policy, canWithdraw }) => (
              <article key={order.id} className="card p-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <h3 className="break-words font-bold leading-snug">
                      {session ? (
                        <Link href={`/sessions/${session.id}`} className="hover:text-primary">
                          {session.title}
                        </Link>
                      ) : (
                        "A class"
                      )}
                    </h3>
                    {policy && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        Sold under the <strong className="capitalize">{policy.tier}</strong> refund policy
                      </p>
                    )}
                  </div>
                </div>

                <div className="mt-3">
                  <MoneyPosition order={order} />
                </div>

                {refunds.length > 0 && (
                  <ul className="mt-3 space-y-1 text-sm">
                    {/* "refunded" only once the refund is processed. A pending
                        refund leaves the order `paid_held`, so the card above
                        rightly says the whole amount is still held. Printing
                        "refunded" beside it told the learner money had come
                        back when it had not (or had failed). */}
                    {/* Full-strength text, not muted grey: what came back is the
                        sentence somebody opens this page to read (COLOUR_DECISIONS
                        #41). Neutral, never green — green is "released to your
                        partner", the opposite outcome. */}
                    {refunds.map((r) => (
                      <li key={r.id} className="text-foreground">
                        <span className="amount">{rupees(r.amountPaise)}</span> {r.status === "processed" ? "refunded" : r.status === "failed" ? "refund did not go through" : "being refunded"} — {r.reason}
                      </li>
                    ))}
                  </ul>
                )}

                <div className="mt-4 flex flex-wrap gap-2">
                  {invoice && (
                    <Link href={`/orders/${order.id}/invoice`} className="btn-ghost text-sm">
                      Invoice {invoice.invoiceNumber}
                    </Link>
                  )}
                  {/* F5. Offered whenever there is money in flight — the
                      milestone-by-milestone view is the answer to "where is
                      my money", which is the question this page raises. */}
                  {order.sessionId &&
                    (order.status === "paid_held" ||
                      order.status === "released" ||
                      order.status === "partially_refunded") && (
                      <Link href={`/orders/${order.id}/tranches`} className="btn-ghost text-sm">
                        Where your money is
                      </Link>
                    )}
                  {canWithdraw && (
                    <Link href={`/orders/${order.id}/withdraw`} className="btn-ghost text-sm">
                      Withdraw from this class
                    </Link>
                  )}
                  {/* Offered once the class is actually over — rebooking
                      something still in flight is what "Where your money
                      is"/"Withdraw" already cover. */}
                  {session && session.status === "completed" && (
                    <Link href={`/mentors/${session.mentorId}`} className="btn-ghost text-sm">
                      Book again
                    </Link>
                  )}
                </div>
              </article>
          ))}
        </div>
      )}
      </SectionPanel>
    </div>
  );
}
