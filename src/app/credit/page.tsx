import Link from "next/link";
import { notFound } from "next/navigation";
import { ListChecks, Wallet } from "lucide-react";
import BackLink from "@/components/common/BackLink";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import { rupees } from "@/lib/format/money";

export const metadata = { title: "Your credit" };
export const dynamic = "force-dynamic";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A LEARNER'S STORE CREDIT
 * ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  THE LEDGER IS SHOWN, NOT JUST THE NUMBER. Credit is the learner's
 *      money held as a balance rather than returned to their card, so
 *      "where did my ₹300 go" has to have an answer on screen. Every entry
 *      is here: what added it, what spent it, and what expired.
 *
 *      This is also why an expiry is a negative ENTRY rather than a
 *      deletion — a balance that quietly shrinks with nothing to point at
 *      is indistinguishable from a bug, and a learner cannot tell which.
 *
 *  ⚠️  NOT ADVERTISED ANYWHERE. Reached from the payments page and from a
 *      refund confirmation, never from discovery. Somebody who has credit
 *      can find it; somebody who does not is not told it exists.
 */
const KIND_COPY: Record<string, string> = {
  refund_credit: "From a refund",
  spend: "Used on a class",
  expiry: "Expired",
  admin_adjustment: "Adjusted by support",
  promotional: "Added by us",
};

/* A ledger row's edge by meaning (9 Oct): money in is leaf, money spent is
   indigo, an expiry is the warning colour. The amount stays ink and the sign
   carries the direction, so the edge is never the only signal. */
const KIND_EDGE: Record<string, string> = {
  refund_credit: "border-l-success",
  promotional: "border-l-success",
  admin_adjustment: "border-l-primary",
  spend: "border-l-primary",
  expiry: "border-l-urgent",
};

export default async function CreditPage() {
  if (!(await isEnabled("enableStoreCreditRail"))) notFound();

  const identity = await getIdentity();
  if (!identity) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Sign in to see your credit</h1>
        <p className="mt-2 text-sm text-muted-foreground">A balance is private to the person who holds it.</p>
        <Link href="/login?next=/credit" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }

  const data = store();
  const [balance, ledger] = await Promise.all([
    data.payments.creditBalance(identity.userId).catch(() => 0),
    data.payments.creditLedger(identity.userId, 50).catch(() => []),
  ]);

  // Only the entries that can still be spent — an expired one is neutralised
  // by its own negative row, so it stays visible in the history below.
  const expiring = ledger
    .filter((e) => e.deltaPaise > 0 && e.expiresAt !== null)
    .sort((a, b) => String(a.expiresAt).localeCompare(String(b.expiresAt)))[0];

  return (
    <div className="mx-auto max-w-2xl py-6">
      <PageHeader
        back={<BackLink href="/orders" label="Back to your payments" />}
        tone="calm"
        icon={Wallet}
        eyebrow="Your account"
        title="Credit"
        description="Your balance, and everything that added to it or used it."
      />

      {/* The leaf "returned" money box: credit is the learner's own money,
          kept as a balance. ⚠️  The balance <p> below is matched by two
          probes as `tracking-tight[^>]*>₹` — keep its classes and content
          exactly, and put no other `tracking-tight` ₹ figure before it. */}
      <div className="money-returned p-6">
        <p className="text-sm text-foreground">Available to use</p>
        <p className="mt-1 text-4xl font-bold tracking-tight">{rupees(balance)}</p>
        <p className="mt-3 text-sm text-foreground">
          Used automatically when you take a seat, before any card payment. You can always
          pay in full instead.
        </p>
        {expiring && (
          /* Said plainly and early — the one thing about credit that can
             cost somebody something without them doing anything. */
          <p className="notice-warning mt-4 text-xs">
            {rupees(expiring.deltaPaise)} of this expires on {String(expiring.expiresAt).slice(0, 10)}.
          </p>
        )}
      </div>

      <SectionPanel tone="brand" icon={ListChecks} title="Every change" className="mt-6">
        {ledger.length === 0 ? (
          <div className="card p-6">
            {/* No "for example, chose to keep as balance" (outside review, 12
                Oct): refunds go back to the original payment method, and an
                example of an option a learner may never be offered misleads. */}
            <p className="text-sm text-foreground">
              Nothing yet. Credit appears here if a class is refunded to your balance.
            </p>
            <Link href="/orders" className="btn-ghost mt-4 inline-flex">See your payments</Link>
          </div>
        ) : (
          <ul className="space-y-2">
            {ledger.map((entry) => {
              const added = entry.deltaPaise > 0;
              return (
                <li key={entry.id} className={`card flex flex-wrap items-start justify-between gap-3 border-l-4 p-4 ${KIND_EDGE[entry.kind] ?? "border-l-input"}`}>
                  <div className="min-w-0">
                    <p className="text-sm font-bold">{KIND_COPY[entry.kind] ?? entry.kind}</p>
                    <p className="mt-0.5 break-words text-xs text-foreground">{entry.reason}</p>
                    {entry.createdAt && (
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {entry.createdAt.slice(0, 10)}
                      </p>
                    )}
                  </div>
                  {/* Ink for both directions, the sign carrying the meaning.
                      Green said "good news" about money that came back from
                      a refund, and grey made a spend look faded; neither is
                      a status (COLOUR_DECISIONS #41). */}
                  <p className="amount shrink-0 text-sm text-foreground">
                    {added ? "+" : "−"}{rupees(Math.abs(entry.deltaPaise))}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </SectionPanel>

      <p className="mt-6 text-xs text-foreground">
        Credit cannot be transferred or withdrawn as cash. If a class you paid for does not go
        ahead, your money goes back to the card you used, not here, unless you ask otherwise.
      </p>
    </div>
  );
}
