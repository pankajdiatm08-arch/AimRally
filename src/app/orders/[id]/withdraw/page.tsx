import Link from "next/link";
import { notFound } from "next/navigation";
import { LogOut, Undo2 } from "lucide-react";
import BackLink from "@/components/common/BackLink";
import SessionTime from "@/components/common/SessionTime";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { rupees } from "@/lib/format/money";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import { store } from "@/lib/db";
import { quoteRefund, withdrawalBlockedBySwitch } from "@/lib/payments/refundPolicy";
import WithdrawConfirm from "./WithdrawConfirm";
import { PAUSED_BODY, PAUSED_NEXT, PAUSED_TITLE } from "./copy";

export const metadata = { title: "Withdraw from a class" };
export const dynamic = "force-dynamic";

/*
 * The quote's `basis` arrives as a lower-case clause written for the ledger
 * (it is also what the refund row records), and is rendered here as the
 * reason. One of them read like an error to a learner (owner's spec A15),
 * so it is restated here — DISPLAY ONLY: the RPC, the mock and the tests
 * that pin its words are untouched. Anything not listed renders as sent,
 * with its first letter raised by CSS.
 */
const BASIS_COPY: Record<string, string> = {
  "no policy was agreed, so the most generous terms apply":
    "Full refund. You can withdraw any time before the class.",
};

/* The quote box by meaning: money coming back is the leaf "returned" box;
   nothing coming back is the warning tint, a consequence nobody may miss. */
const QUOTE_BOX = {
  back: "money-returned p-5",
  nothing: "rounded-xl border border-l-4 border-urgent/30 border-l-urgent bg-urgent/10 p-5",
  /* Paused by a switch: nothing is coming back AND nothing is lost, so
     neither the "returned" leaf nor the warning tint — a plain notice. */
  paused: "rounded-xl border border-l-4 border-primary/30 border-l-primary bg-accent p-5",
} as const;

/**
 * Phase C, Journey 1 — withdrawal.
 *
 * ⚠️  THE SPEC IS UNUSUALLY SPECIFIC ABOUT THIS SCREEN, AND IT IS RIGHT:
 *     **the computed refund figure appears before the confirm button.**
 *
 *     `quoteRefund` already returns the exact amount and a plain-language
 *     basis. Rendering "a partial refund may apply" next to a button that
 *     knows the number is a choice to withhold it. Never describe a
 *     policy where a number is available.
 *
 * The quote is computed on the SERVER, so what the learner reads is what
 * the RPC will produce — not a client-side approximation that can drift.
 */
export default async function WithdrawPage({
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
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }

  const data = store();
  const order = await data.payments.order(id);
  if (!order) notFound();

  // The payer and the learner both have a claim on this transaction.
  if (order.learnerId !== identity.userId && order.payerUserId !== identity.userId) {
    notFound();
  }

  const session = order.sessionId ? await data.sessions.summary(order.sessionId) : null;
  const policy = await data.refundPolicies.forOrder(id);
  const quote = await quoteRefund(id, "learner_withdrawal");

  const nothingBack = quote.refundPaise === 0;
  /**
   * 264. A class under way or already taught has no seat left to give up,
   * so there is nothing to withdraw from — the database answers a CONFLICT
   * if asked. Say so here instead of offering a button that cannot work and
   * promising a seat release that cannot happen. (Before 264 no withdrawal
   * released a seat at all; now one from a class still ahead always does,
   * ₹0 included.)
   */
  const begun = session?.status === "live" || session?.status === "completed";

  /**
   * ⚠️  A SWITCH THAT REFUSES THE WITHDRAWAL MUST CHANGE THE PAGE, NOT JUST
   *     THE ANSWER TO THE BUTTON.
   *
   *     With `enableRefunds` or `enableLearnerWithdrawalRefunds` off this
   *     page still said "You would get back ₹999", listed "Your seat is
   *     released", and offered "Withdraw and get ₹999 back" — and every
   *     press was refused (the learner saw only "This is not available right
   *     now."). Three statements about their money and their seat, none of
   *     them true. The SAME rule `refundForSituation` applies decides it here
   *     (`withdrawalBlockedBySwitch`), so the page cannot offer what the API
   *     will refuse. Withdrawing from a class that did not go ahead is
   *     non-delivery and is never paused by the withdrawal switch.
   *
   *     Paused, nothing is offered and nothing is promised: no figure "you
   *     would get back", no button, no consequences list — only what is
   *     true (nothing has changed) and what they can do (contact support).
   */
  const paused = !begun && withdrawalBlockedBySwitch({
    refundsOn: await isEnabled("enableRefunds"),
    learnerWithdrawalRefundsOn: await isEnabled("enableLearnerWithdrawalRefunds"),
    reasonCode: quote.reasonCode,
  });

  /**
   * Cash or credit, resolved on the server (159).
   *
   * ⚠️  NULL WHEN THE RAIL IS OFF, and null when the lookup fails. Both mean
   *     "no choice to offer", which renders nothing and refunds to the card
   *     — the behaviour that existed before the rail. Failing toward money is
   *     the only safe direction here: a control that offers a balance the
   *     server will refuse to grant is worse than no control at all.
   *
   *     Resolved through the same function the settlement uses, so the
   *     screen cannot offer something the write path would reject.
   */
  const railChoice = paused || nothingBack || !(await isEnabled("enableStoreCreditRail"))
    ? null
    : await data.payments
      .refundRail({
        learnerId: order.learnerId,
        mentorId: order.mentorId,
        reasonCode: quote.reasonCode ?? "policy_withdrawal",
      })
      .then((r) => ({ defaultRail: r.defaultRail, mayChoose: r.learnerMayChoose }))
      .catch(() => null);

  const terms = await getRuntimeTerms();
  const basisText = BASIS_COPY[quote.basis] ?? quote.basis;

  return (
    <div className="mx-auto max-w-lg py-8">
      <PageHeader
        back={<BackLink href="/orders" label="Back to your payments" />}
        tone="calm"
        icon={LogOut}
        eyebrow="Withdraw"
        title={session?.title ?? "This class"}
        description={session ? <SessionTime utc={session.scheduledAt} canonicalTz={session.timezone} /> : undefined}
      />

      {paused ? (
        /* Paused: no figure "you would get back", because nothing can come
           back from here right now — only what is true and what to do. */
        <div className={QUOTE_BOX.paused} role="status">
          <p className="text-lg font-bold">{PAUSED_TITLE}</p>
          <p className="mt-2 text-sm">{PAUSED_BODY}</p>
          <p className="mt-2 text-sm">{PAUSED_NEXT}</p>
        </div>
      ) : (
      /* THE NUMBER, before anything else on the page — never `card-
         interactive` or track decoration on a money page. */
      <div className={nothingBack ? QUOTE_BOX.nothing : QUOTE_BOX.back}>
        <p className="eyebrow">You would get back</p>
        <p className="amount mt-1 text-3xl font-bold">{rupees(quote.refundPaise)}</p>
        <p className="mt-1 text-sm">
          of <span className="amount">{rupees(order.amountPaise)}</span> paid
          {quote.refundBps < 10000 && quote.refundBps > 0
            ? ` · ${quote.refundBps / 100}%`
            : ""}
        </p>

        {/* Why, in the policy's own words. */}
        <p className="mt-3 text-sm first-letter:uppercase">{basisText}</p>

        {nothingBack && !begun && (
          <p className="mt-3 text-sm font-semibold">
            Withdrawing now returns nothing. Your seat is released and the{" "}
            {terms.partnerLower} keeps the fee, as the policy you agreed to at checkout says.
          </p>
        )}
        {nothingBack && begun && (
          <p className="mt-3 text-sm font-semibold">
            This class has already begun, so there is no seat to give up and nothing to withdraw from.
          </p>
        )}
      </div>
      )}

      {policy && (
        <p className="mt-3 text-xs text-foreground">
          You agreed to the <strong className="capitalize">{policy.tier}</strong> policy
          when you paid. Later changes to the class&rsquo;s policy do not change yours.
        </p>
      )}

      {/* 264: nothing to confirm on a class that has begun — only the way back. */}
      {begun ? (
        <Link href="/orders" className="btn-ghost mt-6 w-full bg-card">
          Back to your payments
        </Link>
      ) : paused ? (
        /* The way forward first, then the way back. No confirm button: it
           could only be refused, and a button that cannot work is a promise. */
        <>
          <Link href="/support" className="btn-primary mt-6 w-full">
            Contact support
          </Link>
          <Link href="/orders" className="btn-ghost mt-3 w-full bg-card">
            Back to your payments
          </Link>
        </>
      ) : (
      <>
      {/* ⚠️  Rule 2: a destructive action shows its consequence BEFORE the
              button, not after. */}
      {/* Real list bullets rather than typed "·" characters, and full ink:
          these are the consequences of an action that cannot be undone. */}
      <SectionPanel tone="brand" icon={Undo2} title="What happens if you confirm" className="mt-6">
      <div className="card p-5">
        <ul className="list-disc space-y-1 pl-5 text-sm text-foreground marker:text-primary">
          <li>Your seat is released and someone on the waitlist may take it.</li>
          {/* ⚠️  DO NOT PROMISE THE CARD WHEN A CHOICE IS ON OFFER. This line
                  said "returned to the method that paid" unconditionally, and
                  once the rail could send it elsewhere that became a
                  statement the page might not honour. */}
          <li>
            {railChoice?.mayChoose
              ? `${rupees(quote.refundPaise)} goes wherever you choose below.`
              : railChoice?.defaultRail === "credit"
                ? `${rupees(quote.refundPaise)} is added to your balance here.`
                : `${rupees(quote.refundPaise)} is returned to the method that paid.`}
          </li>
          {order.payerUserId !== identity.userId && (
            <li>The refund goes to whoever paid, not to you.</li>
          )}
          <li>This cannot be undone — rejoining means paying again.</li>
        </ul>
      </div>

      {/* Renders "Keep my seat" itself, under its button: once a press has
          gone unanswered, "Keep my seat" would be a claim about a seat whose
          state we no longer know, so the component withdraws it. */}
      <WithdrawConfirm
        orderId={id}
        refundLabel={rupees(quote.refundPaise)}
        nothingBack={nothingBack}
        railChoice={railChoice}
      />
      </SectionPanel>
      </>
      )}
    </div>
  );
}
