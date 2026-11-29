"use client";
import { terms } from "@/config/terminology";
import { useTerms } from "@/components/terminology/TerminologyProvider";
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  MONEY, IN PLAIN WORDS
 * ═══════════════════════════════════════════════════════════════════════
 *  Sprint 7's first UI rule: **money screens state the position plainly.**
 *  A learner should never have to work out what `paid_held` means, and a
 *  badge reading `partially_refunded` tells them nothing they can act on.
 *
 *  Everything here turns a state name into a sentence about their money.
 *  It is deliberately one shared component rather than per-screen copy —
 *  the same order shows on the session page, the order list and the
 *  invoice, and three descriptions of one state is three chances to
 *  contradict ourselves.
 */
import type { PaymentOrder } from "@/lib/db";
import { rupees } from "@/lib/format/money";

type Position = {
  headline: string;
  detail: string;
  tone: "held" | "settled" | "returned" | "failed" | "pending";
};

/**
 * Where this learner's money actually is.
 *
 * Written from the LEARNER's point of view, not the ledger's. "Released to
 * your mentor" is the same event as `status = released`, but only one of
 * them answers the question the learner is asking.
 */
export function positionOf(order: PaymentOrder, partnerLower=terms.partnerLower): Position {
  const paid = rupees(order.amountPaise);
  const back = rupees(order.refundedPaise);

  switch (order.status) {
    case "created":
      return {
        headline: "Not paid yet",
        detail: `${paid} due. Your seat is reserved but not confirmed until you pay.`,
        tone: "pending",
      };
    case "attempted":
      return {
        headline: "Payment started",
        detail: `${paid} — we are waiting for your bank. This usually takes a few seconds.`,
        tone: "pending",
      };
    case "paid_held":
      return {
        headline: `${paid} held`,
        // The single most important sentence on the screen: the partner is
        // not paid yet, and a class that does not run is refunded.
        // ⚠️  284: it no longer says WHO holds the money. "By our payment
        //     provider … Not held by us" is false under the seller model
        //     (`enableSellerModel`), where the platform is the merchant.
        detail: `Kept safe until the class. Your ${partnerLower} is paid after it, and if it does not go ahead you get a full refund.`,
        tone: "held",
      };
    case "released":
      return {
        headline: `${paid} released`,
        detail: `The class was delivered and your ${partnerLower} has been paid.`,
        tone: "settled",
      };
    case "partially_refunded":
      return {
        headline: `${back} returned`,
        detail: `Of ${paid}. The rest covers what was delivered.`,
        tone: "returned",
      };
    case "refunded":
      return {
        headline: `${paid} returned in full`,
        detail: "Back to the card or account you paid from. Banks usually take 5–7 working days.",
        tone: "returned",
      };
    case "charged_back":
      return {
        headline: "Payment reversed by your bank",
        detail: "Your bank pulled this payment back. Your seat has been released.",
        tone: "failed",
      };
    case "failed":
      return {
        headline: "Payment failed",
        detail: `${paid} was not taken. Nothing has left your account.`,
        tone: "failed",
      };
    case "cancelled":
      return {
        headline: "Cancelled",
        detail: "This order was cancelled and nothing was charged.",
        tone: "failed",
      };
    default:
      return { headline: paid, detail: "", tone: "pending" };
  }
}

/*
 * ⚠️  `held` WAS PAINTED IN `urgent`, AND `urgent` MEANS "ACT NOW".
 *
 *     `paid_held` is the NORMAL, SAFE, EXPECTED state of every active
 *     order — the money is kept until the class and will reach the
 *     partner after it. The card's own copy says so: "Kept safe until the
 *     class. Your partner is paid after it …"
 *
 *     Rendering it in the warning colour contradicted that sentence. A
 *     learner opening "Your payments" saw two orange blocks and read "two
 *     problems", and on the tranche view 2 of 3 milestones on a perfectly
 *     healthy order looked broken. Meanwhile `urgent` also carries "4 of
 *     your classes will not run" on the partner demand feed — so one token
 *     was doing "nothing to do, you are safe" and "act immediately" at the
 *     same time. That is the failure the semantic palette exists to stop.
 *
 *     `held` is now a calm primary tint: informational, in-progress,
 *     unmistakably not an alarm. `success` is NOT reused for it — that
 *     stays for money which has actually reached the partner.
 *
 * ⚠️  AND `returned` WAS AN UNDOCUMENTED HARDCODED BLUE.
 *
 *     `border-sky-200 bg-sky-50 text-sky-900` is not in the token table at
 *     all, so on the product's main money screen held was orange, refunded
 *     was a blue that exists nowhere else, and cancelled was grey — none of
 *     them the documented tokens. It also could not follow a runtime
 *     rebrand, because hardcoded palette classes do not read `--primary`.
 *
 *     A completed refund is a factual, unremarkable outcome, so it is
 *     neutral rather than celebratory — and green is already carrying too
 *     many meanings elsewhere to be spent here.
 *
 * ⚠️  8 Oct 2026: THE DESIGN-SYSTEM BRIEF ASKED FOR REFUNDS IN GREEN —
 *     DECLINED, FOR THE REASON JUST ABOVE MADE CONCRETE: `settled` is green,
 *     so "your money came back" and "your money went to the partner" would
 *     share one colour while meaning opposite things. What WAS wrong is that
 *     the refund's text was the muted grey, so the one sentence a learner
 *     opens this screen to read looked faded. Full-strength text now, on
 *     the same neutral surface.
 */
/*
 * ⚠️  9 Oct 2026, THE OWNER: "everything looks faded" — the money screen was
 *     the plainest page in the product (a 6% indigo wash and a grey box).
 *     Every state is now a COLOURED object with a solid edge, and the states
 *     stay apart by fill as well as by words:
 *       held      indigo panel  — in safe keeping, nothing to do
 *       settled   leaf EDGE on white — reached your partner, done
 *       returned  leaf FILL     — came back to you, good news for the reader
 *       failed    sindoor
 *     The headline always names the state, so colour never carries it alone
 *     (the reason green was once withheld from refunds). Amounts stay ink.
 */
const TONE: Record<Position["tone"], string> = {
  held: "border-primary/25 border-l-4 border-l-primary bg-accent text-foreground",
  settled: "border-success/30 border-l-4 border-l-success bg-card text-success",
  returned: "border-success/30 border-l-4 border-l-success bg-success/10 text-foreground",
  failed: "border-destructive/30 border-l-4 border-l-destructive bg-destructive/10 text-destructive",
  pending: "border-border border-l-4 border-l-input bg-card text-foreground",
};

/**
 * The position's sentence alone, for a screen that already says the headline
 * in its own words: the paid checkout confirmation says "Your payment went
 * through" and needs only where the money is now. It uses the card's copy, so
 * the two screens cannot drift apart.
 *
 * ⚠️  A COMPONENT, NOT A CALL TO `positionOf`. This file is "use client", so a
 *     server component calling `positionOf()` throws at runtime (the reason
 *     `rupees` moved to lib/format/money.ts). Rendering this is allowed.
 *
 * ⚠️  NOT EVERY `detail` STANDS ALONE. `partially_refunded` reads "Of ₹999…",
 *     which continues its headline. The caller decides which states to show.
 */
export function MoneyPositionDetail({ order, className }: { order: PaymentOrder; className?: string }) {
  const runtimeTerms=useTerms();
  const { detail } = positionOf(order, runtimeTerms.partnerLower);
  return detail ? <p className={className}>{detail}</p> : null;
}

/** The whole position, as a card. Never a raw status string. */
export default function MoneyPosition({ order }: { order: PaymentOrder }) {
  const runtimeTerms=useTerms();
  const p = positionOf(order,runtimeTerms.partnerLower);
  return (
    <div className={`rounded-xl border p-4 ${TONE[p.tone]}`}>
      <p className="text-lg font-bold">{p.headline}</p>
      <p className="mt-1 text-sm">{p.detail}</p>
    </div>
  );
}
