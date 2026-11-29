import Link from "next/link";
import { credentialForTrack } from "@/lib/mentors/credentialForTrack";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { Skeleton, LoadingAnnouncement } from "@/components/common/Skeleton";
import SessionTime from "@/components/common/SessionTime";
import { rupees } from "@/lib/format/money";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import ApplyCredit from "@/components/money/ApplyCredit";
import { MoneyPositionDetail } from "@/components/money/Money";
import CheckoutButton from "./CheckoutButton";
import { ShieldCheck } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";

import { terms } from "@/config/terminology";
export const metadata = { title: "Checkout" };
export const dynamic = "force-dynamic";

/**
 * Phase C, Journey 1 — the buy path.
 *
 * The spec's rule is that a learner agrees to the refund terms **at
 * checkout**, and that those terms are then frozen against the order. So
 * the terms are shown here in full rather than linked: a policy nobody
 * read is not a policy anybody agreed to.
 *
 * Everything money-related is computed server-side. The client component
 * below sends a session id and nothing else.
 */
export default async function CheckoutPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const identity = await getIdentity();

  if (!identity) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Sign in required</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          You need an account so your seat and any refund can be traced back to you.
        </p>
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }

  const data = store();
  const session = await data.sessions.summary(id);
  if (!session) notFound();

  // Free sessions have no checkout at all — not a checkout showing ₹0.
  if (session.free || session.pricePaise === 0) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">This class is free</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          There is nothing to pay. Join it from the class page.
        </p>
        <Link href={`/sessions/${id}`} className="btn-primary mt-5 inline-flex">
          Back to the class
        </Link>
      </div>
    );
  }

  // Fails closed: with payments off there is no way to reach the gateway,
  // so offering a pay button would be a dead end with a charge-shaped hole.
  if (!(await isEnabled("enablePayments"))) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        {/* ⚠️  "NOTHING WAS CHARGED" IS THE WHOLE POINT AND STAYS. Somebody
            arrived here intending to pay; silence about their money is the
            one thing worse than mentioning a switch. Only the switch goes. */}
        <h1 className="text-xl font-bold">This class cannot be paid for right now</h1>
        {/* Its own line, in the foreground colour: the reassurance is the point (UI review). */}
        <p className="mt-3 text-base font-semibold text-foreground">Nothing was charged.</p>
        <p className="mt-1 text-sm text-muted-foreground">Free classes are open as usual.</p>
        <Link href="/discover" className="btn-primary mt-5 inline-flex">Find a free class</Link>
      </div>
    );
  }

  /**
   * ⚠️  `attempted` IS STILL PAYABLE, AND GETTING THIS WRONG TOLD LEARNERS
   *     THEY HAD PAID WHEN THEY HAD NOT.
   *
   *     This read `status !== "created" && status !== "failed"` and rendered
   *     "You have already paid for this. Nothing further is due."
   *
   *     That was harmless only because of a bug. Before 182 the gateway
   *     binding silently failed, so `attachGatewayOrder` never moved an order
   *     off `created` and this branch was unreachable for a fresh order. The
   *     moment binding actually worked, opening a checkout set the order to
   *     `attempted` — and a learner who opened the sheet, closed it without
   *     paying, and came back was told they had already paid.
   *
   *     Two costs, both bad: a false statement about their money, and a dead
   *     end — they could never complete the payment, and the partner never
   *     got paid for a seat that stays reserved.
   *
   *     So the test is an explicit ALLOWLIST of unpaid states rather than a
   *     denylist of two. `attempted` means "we asked the aggregator and do
   *     not yet know" — the one status where showing checkout matters most,
   *     because it is exactly the abandoned-payment case.
   *
   *     `paid_held` onwards is genuinely paid and still returns early.
   */
  const PAYABLE = new Set(["created", "attempted", "failed"]);
  const existing = await data.payments.orderForSession(id, identity.userId);
  if (existing && !PAYABLE.has(existing.status)) {
    /*
     * ⚠️  THIS SAID "You have already paid for this. Nothing further is due."
     *     AND SHOWED NO FIGURES AT ALL.
     *
     *     Reported from a screenshot: no amount, no date, no class name, no
     *     reference. A receipt with no numbers on it is not a receipt — it
     *     is an assertion about somebody's money that they cannot check,
     *     on the one screen they land on when they are asking "did that go
     *     through, and for how much?".
     *
     *     Everything below is already on the order that was just read, so
     *     this costs no extra query. It is the same principle as the
     *     parts-vs-whole disclosure and the series total: state the figures
     *     and let the reader verify them.
     *
     * ⚠️  IT NAMES A REFUND IF THERE HAS BEEN ONE. `refundedPaise` is on
     *     the order, and "you paid ₹1,299" is false once ₹1,299 has gone
     *     back. A partial refund is exactly the case where a learner needs
     *     the arithmetic spelled out rather than implied.
     */
    const refunded = existing.refundedPaise > 0;
    /*
     * ⚠️  WHO HOLDS THE MONEY, IN THE SAME WORDS AS "YOUR PAYMENTS", BUT ONLY
     *     WHERE THAT SENTENCE AGREES WITH THE HEADLINE ABOVE IT.
     *
     *     "Your payment went through" pairs with `paid_held` (held by the
     *     provider, not by us) and `released` (delivered, partner paid).
     *     "This seat has been refunded" pairs with `refunded` (back to the
     *     card). Not shown for the other states that reach here:
     *     `partially_refunded` would print a dangling "Of ₹999…", and
     *     `charged_back`/`cancelled` would sit under "Your payment went
     *     through" and contradict it, one message making two claims about
     *     the same payment.
     */
    const showPosition = refunded
      ? existing.status === "refunded"
      : existing.status === "paid_held" || existing.status === "released";
    /*
     * ⚠️  THE ONE SCREEN MARIGOLD FILLS (8 Oct 2026, the design-system brief).
     *
     *     Paying is a decision the learner worked up to; landing on a small
     *     receipt floating in white space made it feel like filing a form.
     *     So a seat that is paid and still ahead (`paid_held`) opens on
     *     "You're in." on marigold, ink text throughout (8.26:1 — white on
     *     marigold is 2.15:1 and never used). Checkout itself stays calm;
     *     this is the arrival after it.
     *
     *     Not for a refund, a chargeback or a class already delivered
     *     (`released`): none of those is an arrival, and celebrating any of
     *     them would be a false note about somebody's money. The figures
     *     below stay on a plain white card in every case — the celebration
     *     never replaces the receipt.
     */
    const arrived = !refunded && existing.status === "paid_held";
    return (
      <div className="mx-auto max-w-md py-16">
        {arrived ? (
          <div className="rounded-3xl bg-forming px-6 py-8 text-forming-foreground shadow-[var(--shadow-2)] sm:px-8" data-moment="paid">
            <h1 className="text-4xl font-extrabold leading-none tracking-tight sm:text-5xl">You&rsquo;re in.</h1>
            <p className="mt-3 text-base font-medium">
              {session.title}
            </p>
            <p className="mt-1 text-sm">
              <SessionTime utc={session.scheduledAt} canonicalTz={session.timezone} />
            </p>
            {/* "Your payment went through" stays word for word: it is the
                plain statement under the celebration, and probe:paid-receipt
                keys its idempotent arrangement on it. */}
            <p className="mt-3 text-sm font-semibold">
              Your payment went through. One seat, one payment. Nothing further is due.
            </p>
          </div>
        ) : (
        <div className="text-center">
          <h1 className="text-xl font-bold">
            {refunded ? "This seat has been refunded" : "Your payment went through"}
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {refunded
              ? "The money has been returned. Nothing further is due."
              : "One seat, one payment. Nothing further is due."}
          </p>
        </div>
        )}

        <div className="card mt-6 p-5 text-left">
          <p className="eyebrow">What you paid for</p>
          <p className="mt-1 font-bold">{session.title}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            <SessionTime utc={session.scheduledAt} canonicalTz={session.timezone} />
          </p>

          <dl className="mt-4 space-y-2 border-t border-border pt-4 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Amount paid</dt>
              <dd className="font-bold">{rupees(existing.amountPaise)}</dd>
            </div>
            {refunded && (
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Refunded</dt>
                <dd className="font-bold text-success">
                  −{rupees(existing.refundedPaise)}
                </dd>
              </div>
            )}
            {existing.paidAt && (
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Paid on</dt>
                <dd className="font-semibold">
                  <SessionTime utc={existing.paidAt} canonicalTz={session.timezone} />
                </dd>
              </div>
            )}
            <div className="flex justify-between gap-3 border-t border-border pt-2">
              <dt className="text-muted-foreground">Reference</dt>
              {/*
                The OUR-SIDE id, not the gateway's. It is what support can
                look up, it exists whatever the gateway did, and `break-all`
                because a uuid overflows a phone otherwise.
              */}
              <dd className="break-all font-mono text-xs">{existing.id}</dd>
            </div>
          </dl>
          {showPosition && (
            <MoneyPositionDetail order={existing} className="mt-3 border-t border-border pt-3 text-sm text-muted-foreground" />
          )}
        </div>

        <div className="mt-5 flex flex-wrap justify-center gap-3">
          <Link href="/orders" className="btn-primary inline-flex">Your payments</Link>
          <Link href={`/sessions/${id}`} className="btn-ghost inline-flex">Back to the class</Link>
        </div>
      </div>
    );
  }

  /**
   * ⚠️  EVERYTHING ABOVE THIS LINE MUST STAY IN THE SHELL. IT IS WHAT MAKES
   *     A MISSING CLASS A REAL 404.
   *
   *     A `loading.tsx` here would have been the obvious way to cover this
   *     page's six reads, and it is forbidden — `src/app/loadingBoundaries.test.ts`
   *     fails the build for it, having measured the consequence: a loading
   *     boundary wraps the segment in Suspense, Suspense FLUSHES THE RESPONSE
   *     so the fallback can paint, and the 200 is committed before the body
   *     runs. `notFound()` underneath can then never set the status. This app
   *     once answered **200 for all six** of its `notFound()` routes that way.
   *
   *     So the boundary goes BELOW the gates instead of above them. The
   *     shell awaits only what a refusal depends on — identity, the session,
   *     free, the payments flag, an existing paid order — and every early
   *     return above is reached before anything is flushed.
   *
   *     What follows is presentation-only: refund tiers, the partner, the
   *     credit balance and the frozen quote. None of it can 404, so it is
   *     safe to stream, and it is the slow half.
   */
  return (
    <Suspense fallback={<CheckoutSkeleton title={session.title} />}>
      <CheckoutDetails id={id} learnerId={identity.userId} existingOrderId={existing?.id ?? null} />
    </Suspense>
  );
}

/**
 * What the learner sees while the slow half resolves.
 *
 * ⚠️  THE TITLE IS REAL; EVERY NUMBER IS ABSENT.
 *
 *     The shell already knows which class this is, so showing the title
 *     costs nothing and makes the wait legible rather than anonymous. The
 *     PRICE is deliberately a grey block and not a zero, a dash or a cached
 *     figure: a wrong amount on a checkout screen, even for 300ms, is the one
 *     thing this page must never do. Somebody deciding to spend ₹1,299 is
 *     looking at one number, and it must be right the first time it appears.
 *
 *     Geometry matches the real layout below, so the pay button does not move
 *     when the data lands — a finger already travelling towards it would
 *     otherwise hit whatever replaced it.
 */
function CheckoutSkeleton({ title }: { title: string }) {
  return (
    <div className="mx-auto max-w-lg space-y-5 py-6">
      <LoadingAnnouncement label="Preparing your payment" />
      <p className="eyebrow">Checkout</p>
      <h1 className="mt-2 text-3xl font-bold leading-tight">{title}</h1>
      <Skeleton className="h-4 w-1/2" />

      <div className="card space-y-4 p-5">
        <Skeleton className="h-5 w-48" />
        <div className="space-y-2 border-t border-border pt-4">
          <div className="flex justify-between">
            <Skeleton className="h-5 w-24" />
            <Skeleton className="h-5 w-20" />
          </div>
          <div className="flex justify-between">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-4 w-24" />
          </div>
        </div>
      </div>

      {/* Refund terms — agreed here, so the block is reserved at full height. */}
      <Skeleton className="h-28 w-full rounded-xl" />
      <Skeleton className="h-12 w-full rounded-xl" />
    </div>
  );
}

/**
 * The slow half. Split out solely so it can suspend — there is no other
 * reason for it to be a separate component, and inlining it back would
 * silently remove the streaming.
 */
async function CheckoutDetails({
  id,
  learnerId,
  existingOrderId,
}: {
  id: string;
  learnerId: string;
  existingOrderId: string | null;
}) {
  const data = store();
  const session = await data.sessions.summary(id);
  // Cannot happen — the shell already refused a missing session — but the
  // type says it can, and inventing a fallback price would be worse.
  if (!session) notFound();

  // `forSession` returns only the tier name and id, so the bands come from
  // the tier table. Resolved here rather than in the JSX: the learner is
  // agreeing to these numbers, and a missing tier must show as no terms
  // rather than as a silently empty block.
  const chosen = await data.refundPolicies.forSession(id);
  const allTiers = await data.refundPolicies.tiers();
  const policy = chosen ? allTiers.find((t) => t.tier === chosen.tier) ?? null : null;

  const mentor = await data.mentors.publicProfile(session.mentorId);
  const partnerCredential = credentialForTrack(mentor, session.verticalKey);
  // A pool member's seat is HELD for them (265: 48 hours from confirmation).
  // Say until when, beside the seat count, or "Full" reads as if they lost it.
  const hold = await data.sessions.myHold(id, learnerId).catch(() => null);
  const heldUntil = hold?.seatStatus === "reserved" && hold.reservedUntil && Date.parse(hold.reservedUntil) > Date.now() ? hold.reservedUntil : null;

  /**
   * Store credit (159), if there is any and the rail is on.
   *
   * `existing` is only reached here when the order is `created` or `failed`
   * — anything further along returned above — so it is exactly the case
   * where credit may still be applied. A learner arriving before any order
   * exists sees the balance and is told it becomes available once they start
   * the payment, rather than a control that silently does nothing.
   *
   * Failures swallow to zero: rule 7 says fail open on cosmetics, and a
   * checkout that 500s because a balance lookup hiccuped would cost a sale
   * over a nicety.
   */
  const creditOn = await isEnabled("enableStoreCreditRail");
  const creditBalance = creditOn
    ? await data.payments.creditBalance(learnerId).catch(() => 0)
    : 0;
  

  /**
   * ⚠️  THE FROZEN MILESTONE QUOTE, WHICH THIS PAGE USED TO IGNORE.
   *
   *     A learner joining part-way through asks for a quote for the
   *     REMAINING chapters, and `create_payment_order` charges that frozen
   *     amount (119). This page rendered `session.pricePaise` in all three
   *     places — the line item, the credit widget and the pay button — so
   *     somebody quoted ₹400 for two remaining chapters was shown ₹1,299,
   *     and then charged ₹400.
   *
   *     A price shown that is not the price charged is the worst defect a
   *     checkout can have, in either direction. On a trust-led product it is
   *     worse than being unable to buy at all.
   *
   *     Read from the SAME row the database prices from, and only while it is
   *     genuinely live: `status = 'quoted'` and not expired. An expired quote
   *     falls back to the full price, which is exactly what the SQL's
   *     `coalesce(v_quote.amount_paise, v_session.price_paise)` does — the two
   *     must agree, so the condition is written to match it rather than to
   *     read nicely.
   */
  const chapterRequest = await data.liveDelivery
    .myChapterRequest(id, learnerId)
    .catch(() => null);
  const liveQuote =
    chapterRequest
    && chapterRequest.status === "quoted"
    && chapterRequest.expiresAt !== null
    && Date.parse(chapterRequest.expiresAt) > Date.now()
      ? chapterRequest
      : null;

  /** What will actually be charged. Everything on this page reads this. */
  const payablePaise = liveQuote?.amountPaise ?? session.pricePaise;

  return (
    <div className="mx-auto max-w-lg py-6">
      {/* A calm band: money, calm but coloured (9 Oct, owner). */}
      <PageHeader
        tone="calm"
        icon={ShieldCheck}
        eyebrow="Checkout"
        title={session.title}
        // The class page's credential rule, at the moment of paying (outside
        // review, 9 Oct): a Bank PO class said "BPSC 2024 Mains Qualifier"
        // here while the class page said "Verified elsewhere: …".
        description={mentor ? <>with {mentor.fullName ?? `your ${terms.partnerLower}`}{partnerCredential.label ? `. ${partnerCredential.label}` : ""}</> : undefined}
      />

      <div className="card mt-5 p-5">
        <SessionTime utc={session.scheduledAt} canonicalTz={session.timezone} />

        <dl className="mt-4 space-y-2 border-t border-border pt-4 text-sm">
          <div className="flex justify-between">
            <dt className="text-muted-foreground">
              {liveQuote
                ? `Remaining content (${liveQuote.chapterIds.length} part${liveQuote.chapterIds.length === 1 ? "" : "s"})`
                : "Your seat"}
            </dt>
            <dd className="font-bold">{rupees(payablePaise)}</dd>
          </div>
          {liveQuote && (
            /*
              The full price is still shown, struck through, and the saving
              stated. A learner who has only ever seen ₹1,299 advertised and
              is now asked for ₹400 needs to know WHY, or the lower number
              reads as a mistake — or worse, as a different class.
            */
            <div className="flex justify-between text-xs text-muted-foreground">
              <dt>Full class price</dt>
              <dd>
                <span className="line-through">{rupees(session.pricePaise)}</span>
                {session.pricePaise > payablePaise && (
                  <span className="ml-2 font-semibold text-success">
                    you save {rupees(session.pricePaise - payablePaise)}
                  </span>
                )}
              </dd>
            </div>
          )}
          {/* Two facts, two rows: "0 · 15 seats left" read as one number
              (outside review, 9 Oct). */}
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Learners joined</dt>
            <dd>{session.enrolledCount}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Seats left</dt>
            <dd>{session.seatsLeft > 0 ? session.seatsLeft : heldUntil ? "Full, yours is held" : "Full"}</dd>
          </div>
        </dl>

        {heldUntil && (
          <p className="notice-info mt-4" data-seat-held-until={heldUntil}>
            Your seat is held for you until <SessionTime utc={heldUntil} canonicalTz={session.timezone} />. Pay by then to keep it.
          </p>
        )}

        {/* The pooling promise, stated where the money decision is made. */}
        {!session.meetsFloor && (
          // Forming, so the forming wash (marigold means "still gathering");
          // ink at full strength. Was a raw sky-blue box off the token table.
          <p className="mt-4 rounded-lg border border-forming-deep/40 bg-forming-tint p-3 text-sm text-foreground">
            This class still needs more learners to run. If it never reaches
            the minimum, you get <strong>all of it back</strong>.
          </p>
        )}
      </div>

      {/* ⚠️  RENDERED UNCONDITIONALLY, outside the tier block below.
          The non-delivery floor is enforced by a CHECK constraint and by
          the first branch of compute_refund — it is true whether or not a
          tier row exists for this session. Nesting it inside `policy &&`
          meant a session with no tier showed NO refund promise at all,
          which understates the learner's rights at the exact moment they
          are deciding to pay. Caught by smoke-testing seeded data. */}
      <div className="notice-success mt-4 p-4">
        <p className="font-bold">If the class does not happen, you get 100% back.</p>
        <p className="mt-1">
          This holds for every class, whatever its other terms.
        </p>
      </div>

      {policy ? (
        <div className="card mt-4 p-5">
          <h2 className="font-bold capitalize">{policy.tier} refund terms</h2>
          <p className="mt-1 text-sm text-muted-foreground">{policy.description}</p>

          <p className="mt-3 text-sm">If you change your mind and pull out:</p>
          <ul className="mt-1 space-y-1 text-sm">
            <li>
              More than {policy.farHours}h before:{" "}
              <strong>{policy.refundBpsFar / 100}% back</strong>
            </li>
            <li>
              Between {policy.nearHours}h and {policy.farHours}h before:{" "}
              <strong>{policy.refundBpsMid / 100}% back</strong>
            </li>
            <li>
              Less than {policy.nearHours}h before:{" "}
              <strong>{policy.refundBpsNear / 100}% back</strong>
            </li>
          </ul>

          <p className="mt-3 text-xs text-muted-foreground">
            These terms are fixed to your order when you pay. Later changes to
            the {terms.partnerLower}&apos;s policy do not apply to it.
          </p>
        </div>
      ) : (
        <p className="mt-4 text-sm text-muted-foreground">
          {/* Plain words (outside review, 9 Oct): no tier means the most
              generous terms, i.e. a full refund until the class starts. */}
          You can withdraw for a full refund any time before the class starts.
        </p>
      )}

      {/* Offered only when there is a balance — see the note in the
          component on why it is never applied silently. */}
      <ApplyCredit
        orderId={existingOrderId}
        balancePaise={creditBalance}
        orderAmountPaise={payablePaise}
      />

      <CheckoutButton sessionId={id} sessionTitle={session.title} amountLabel={rupees(payablePaise)} />
    </div>
  );
}
