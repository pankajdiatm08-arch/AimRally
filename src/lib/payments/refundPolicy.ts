/**
 * ═══════════════════════════════════════════════════════════════════════
 *  REFUND POLICY TIERS
 * ═══════════════════════════════════════════════════════════════════════
 *  The learner-initiated side of refunds — the part a mentor chooses and
 *  a learner sees before paying.
 *
 *  ⚠️  THE FLOOR IS NOT IN THIS FILE, AND THAT IS INTENTIONAL.
 *
 *      "If the session did not happen, the money goes back" is enforced
 *      by a CHECK constraint on `refund_policies.non_delivery_bps` and by
 *      the first branch of `compute_refund`. There is no function here
 *      that can weaken it, because the moment one exists somebody will
 *      call it — and keeping payment for an undelivered service is an
 *      unfair trade practice that produces exactly the chargebacks
 *      migration 020 exists to clean up after.
 *
 *  ⚠️  THE FLAG FAILS TOWARD THE LEARNER.
 *
 *      `enableRefundPolicies` off means every session behaves as
 *      FLEXIBLE — the most generous tier. Everywhere else in this
 *      codebase a flag failing closed means "the feature is off". Here,
 *      "off" would mean "no refund rules", and the safe direction for a
 *      rule about withholding somebody's money is to not withhold it.
 */
import { DataError, store, type RefundQuote, type RefundSituation, type RefundTier } from "@/lib/db";
import { isEnabled } from "@/lib/config/flags";
import { requestRefundForSituation } from "./service";

/** Tiers a mentor may actually pick, and the one that applies by default. */
export async function selectableTiers(mentorId: string): Promise<{
  enabled: boolean;
  tiers: { tier: RefundTier; label: string; description: string; allowed: boolean }[];
  defaultTier: RefundTier;
}> {
  const data = store();
  const enabled = await isEnabled("enableRefundPolicies");

  const [all, settings, allowed] = await Promise.all([
    data.refundPolicies.tiers(),
    data.refundPolicies.settings(),
    data.refundPolicies.allowedTiersFor(mentorId),
  ]);

  return {
    enabled,
    // ⚠️  EMPTY WHEN OFF, NOT "PRESENT BUT DISALLOWED".
    //
    //     This used to return all three tiers so the UI could describe what
    //     WOULD be available, on the reasoning that a vanishing control
    //     reads as a bug. That is the wrong trade here: describing three
    //     refund tiers a mentor cannot pick is an advertisement for
    //     something we are withholding, and it invites them to price a
    //     class around terms that are not in force. Nothing to choose
    //     means nothing to show.
    tiers: enabled
      ? all.map((p) => ({
          tier: p.tier,
          label: p.label,
          description: p.description,
          allowed: allowed.includes(p.tier),
        }))
      : [],
    defaultTier: enabled ? settings.defaultTier : "flexible",
  };
}

export async function setSessionTier(sessionId: string, tier: RefundTier) {
  if (!(await isEnabled("enableRefundPolicies"))) {
    throw new DataError(
      "FEATURE_DISABLED",
      "Refund tiers are not switched on. Every session is currently Flexible."
    );
  }

  /**
   * Whether a partner may choose their OWN terms (160).
   *
   * ⚠️  A DIFFERENT QUESTION FROM `enableRefundPolicies`, which is whether
   *     tiers exist at all. This is who decides. With tiers on and this off,
   *     terms are set centrally — every class sells under the platform
   *     default and a partner cannot narrow it. That is the configuration an
   *     operator wants during an incident, or for a partner whose choices
   *     have caused disputes, and taking it away must not also remove the
   *     learner's protection.
   *
   * ⚠️  IT WAS MARKED CONNECTED AND READ NOWHERE, so switching it off did
   *     nothing — `verify:flag-truth` found it alongside
   *     `enableLearnerWithdrawalRefunds`. This is the only place a partner
   *     sets a tier, so it is the only place the rung belongs.
   *
   *     Admin overrides do NOT come through here — they go through
   *     `refund_grants` and stay available, which is deliberate: the switch
   *     moves the decision to staff rather than freezing it.
   */
  if (!(await isEnabled("enablePartnerRefundRuleSetting"))) {
    throw new DataError(
      "FEATURE_DISABLED",
      "Refund terms for your classes are set centrally at the moment, so this cannot be changed here."
    );
  }

  return store().refundPolicies.setForSession(sessionId, tier);
}

/**
 * What a learner would get back, and why.
 *
 * The withdrawal screen must show this BEFORE the confirm button. "A
 * partial refund may apply" tells somebody nothing; "₹499 of ₹999, because
 * you are inside 48 hours on a Standard policy" tells them everything.
 */
export async function quoteRefund(
  orderId: string,
  situation: RefundSituation
): Promise<RefundQuote> {
  const data = store();
  const quote = await data.refundPolicies.quote(orderId, situation);

  // Flag off → the most generous terms, whatever was frozen on the order.
  // Non-delivery and partial delivery never consulted the tier anyway, so
  // this can only ever increase a learner-initiated refund.
  //
  // ⚠️  `tierConsulted` IS LOAD-BEARING HERE, AND ONLY BECAUSE OF 126.
  //     A withdrawal against a delivered class now returns
  //     `tier_consulted: false`, so it never reaches this branch and cannot
  //     be lifted back to a full refund. Widen this condition to "any
  //     learner-initiated quote" and you reopen the hole: attend the whole
  //     class, withdraw, get everything back.
  if (quote.tierConsulted && !(await isEnabled("enableRefundPolicies"))) {
    /**
     * ⚠️  264: LIFT TO WHAT IS STILL OWED, NOT TO WHAT WAS PAID. A pending
     *     refund is money already promised, and `refunded_paise` only moves
     *     on the signed webhook — so `amount - refunded` showed the whole
     *     price again to somebody whose withdrawal was already on its way.
     *     `room_paise` is the database's own figure, and the learner's money
     *     path (`learner_refund_quote`) lifts to exactly it, so the amount
     *     shown is the amount paid.
     */
    const order = quote.roomPaise === null ? await data.payments.order(orderId) : null;
    const refundable = quote.roomPaise
      ?? (order ? order.amountPaise - order.refundedPaise : quote.refundPaise);
    return {
      ...quote,
      refundPaise: refundable,
      refundBps: 10000,
      tierConsulted: false,
      tier: null,
      // ⚠️  RENDERED VERBATIM to the learner on /orders/[id]/withdraw. It
      //     said "refund tiers are switched off", which explains our
      //     configuration to somebody who only wants to know what they get
      //     back. State the outcome.
      basis: "this withdrawal is refunded in full",
    };
  }

  return quote;
}

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  IS A LEARNER'S OWN WITHDRAWAL REFUSED BY A SWITCH? ONE ANSWER, USED BY
 *  THE WITHDRAWAL SCREEN AND BY `refundForSituation` ALIKE.
 * ═══════════════════════════════════════════════════════════════════════
 *  The screen used to quote "You would get back ₹999" above a "Withdraw and
 *  get ₹999 back" button and a list promising "Your seat is released",
 *  whatever the switches said — then every press was refused. A page and an
 *  API that decide this separately will disagree again, so they share it.
 *
 *  · `enableRefunds` off: refused, every situation. Fail closed on money.
 *  · `enableLearnerWithdrawalRefunds` off: refused, UNLESS the policy files
 *    this withdrawal as `non_delivery` — leaving a class that did not go
 *    ahead (264), which no switch may withhold (see `refundForSituation`).
 *    Anything else, including an unknown code, is refused.
 *
 *  ⚠️  REFUSED MEANS NOTHING HAPPENS — NOT "THE SEAT IS GIVEN UP FOR
 *      NOTHING". Releasing the seat with no refund while a switch is off was
 *      considered and rejected: no path can release a paid seat without
 *      paying what the policy owes (`request_refund_for_situation` queues
 *      the refund it computes, and queuing one while refunds are off is the
 *      write that rule 7 forbids), and building one would let a platform
 *      switch take money the learner's agreed terms owe them — irreversibly,
 *      since rejoining means paying again, and the tier band shrinks the
 *      longer they wait. So the learner keeps the seat and the payment, and
 *      is told so, and told to contact support.
 */
export function withdrawalBlockedBySwitch(input: {
  refundsOn: boolean;
  learnerWithdrawalRefundsOn: boolean;
  /** The code the policy files this withdrawal under — the quote's. */
  reasonCode: string | null | undefined;
}): boolean {
  if (!input.refundsOn) return true;
  if (input.learnerWithdrawalRefundsOn) return false;
  return input.reasonCode !== "non_delivery";
}

/** The truth when a switch refuses a withdrawal. Nothing was written. */
export const WITHDRAWAL_PAUSED_MESSAGE =
  "Withdrawing from this class cannot be done here at the moment. " +
  "Your seat is still yours and nothing about your payment has changed. " +
  "If you cannot attend, contact support.";

/**
 * Refund by situation, at the amount the policy computes.
 *
 * The caller says what HAPPENED; this decides what that is worth. A caller
 * that could pass both a situation and an amount would eventually pass a
 * pair that disagree, and the amount would win.
 */
export async function refundForSituation(input: {
  orderId: string;
  situation: RefundSituation;
  /**
   * Optional (263). Absent, the database stores a neutral sentence for the
   * reason code the quote computed — never anything from this file, so the
   * wording has one home.
   */
  reason?: string;
  /** Passed through untouched — the rail is resolved in the service (159). */
  railPreference?: "cash" | "credit";
}) {
  /**
   * ⚠️  BEFORE THE QUOTE, NOT AFTER IT.
   *
   *     `requestRefund` below carries this same check, so this looks
   *     redundant — it is not. Without it the only refusal came from the
   *     very last line, so a call with refunds switched off still read the
   *     order, priced the policy and computed a refund band before saying
   *     no. Nothing was written, but "fail closed" should mean refusing
   *     before doing the work, not after.
   *
   *     It also makes the gate reachable from a unit test:
   *     `moneyFlagGates.test.ts` could not drive this path at all while the
   *     guard sat behind a `store()` call needing a request scope, which is
   *     how the gap survived in the first place.
   */
  if (!(await isEnabled("enableRefunds"))) {
    throw new DataError("FEATURE_DISABLED", "Refunds are switched off.");
  }

  /**
   * The learner-withdrawal rung of the refund family (160).
   *
   * ⚠️  ONLY `learner_withdrawal`. THE OTHER SEVEN SITUATIONS MUST NEVER
   *     REACH THIS BRANCH.
   *
   *     Five of them are non-delivery — the class was cancelled, the pool
   *     never filled, the partner did not show, it was never held, we pulled
   *     it. That refund is the one term nobody on the platform can trade
   *     away, and gating it behind a switch is precisely the "no delivery
   *     and no refund" outcome the product exists to make impossible.
   *     `partial_delivery` is the same promise, pro-rated. So the guard keys
   *     on the situation and not on the flag alone, and it is written as an
   *     equality against one member rather than a list of exclusions: a new
   *     situation added later defaults to REFUNDABLE, which is the safe
   *     direction for the learner.
   *
   *     `learner_no_show` also stays out. A learner who paid and did not turn
   *     up is a tier question, and their tier may legitimately owe them
   *     nothing — but that is the tier's decision, computed below, not a
   *     platform switch silently overriding terms they already agreed to.
   *
   * ⚠️  THE FLAG WAS MARKED CONNECTED AND WAS READ NOWHERE. Switching it off
   *     did nothing at all — found by `npm run verify:flag-truth`, and the
   *     same class of gap as the two initiator flags that were enforced only
   *     in JSX. A hierarchy whose rungs are decorative is not a hierarchy.
   */
  if (
    input.situation === "learner_withdrawal"
    && !(await isEnabled("enableLearnerWithdrawalRefunds"))
  ) {
    /**
     * ⚠️  264 MADE A WITHDRAWAL SOMETIMES A NON-DELIVERY, SO THE RUNG ASKS
     *     THE POLICY WHICH ONE THIS IS — and refuses on any doubt.
     *
     *     Leaving a class that did not go ahead (cancelled, a partner
     *     no-show, or its slot passed unopened) is quoted and paid as
     *     `non_delivery` (264's compute_refund). Gating that behind this
     *     switch is exactly what the comment above forbids. It was also
     *     theatre: the same learner could send `not_held` directly and
     *     Postgres, which checks it is true, would pay it. So only a quote
     *     that says `non_delivery` passes; an unreadable quote is refused.
     *     The quote decides nothing about money — Postgres recomputes the
     *     code and the amount under the order's lock — it only decides
     *     whether this switch applies.
     */
    let reasonCode: string | null;
    try {
      reasonCode = (await store().refundPolicies.quote(input.orderId, "learner_withdrawal")).reasonCode;
    } catch {
      reasonCode = null; // fail closed: an unknown classification is a withdrawal
    }
    if (withdrawalBlockedBySwitch({ refundsOn: true, learnerWithdrawalRefundsOn: false, reasonCode })) {
      // Says what is TRUE. This used to add "You can still give up your
      // seat", and nothing could: no path releases a paid seat without the
      // refund the policy owes, and every press of the button came back to
      // this same refusal. (failFromError shows the learner humanise()'s
      // copy, not this; the withdrawal screen states the same fact itself.)
      throw new DataError("FEATURE_DISABLED", WITHDRAWAL_PAUSED_MESSAGE);
    }
  }

  /**
   * ⚠️  264: NO QUOTE HERE, AND NO "NOTHING IS DUE" REFUSAL EITHER.
   *
   *     This used to price the quote itself and send the amount and reason
   *     code to `request_refund` — which then let the learner's own request
   *     through at whatever amount and code it carried. A situation from the
   *     request body was trusted, so `mentor_cancelled` on a class that ran
   *     refunded it in full, and a second submit on a 50% tier paid again
   *     because the quote could not see the first, still-pending refund.
   *
   *     `request_refund_for_situation` now decides all of it in Postgres —
   *     whether the situation is true, the amount (net of anything pending),
   *     the code, the intent key — under the order's row lock. (The one
   *     quote above, behind the withdrawal switch, only classifies; its
   *     amount is never used.)
   *
   *     And ₹0 is an answer: the screen promises "Your seat is released"
   *     even when nothing comes back, so a withdrawal the policy owes
   *     nothing for gives up the seat rather than throwing CONFLICT. A class
   *     already under way or taught has no seat to give up; Postgres says
   *     so plainly (CONFLICT, with the reason).
   *
   * ⚠️  THROUGH THE SERVICE, NOT STRAIGHT AT THE REPOSITORY.
   *
   *     This used to call `store().payments.requestRefund(...)` — the same
   *     method name as `service.requestRefund`, but the raw repository one,
   *     which is where every guard was NOT. An exploratory drive found that
   *     `PUT /api/payments/refund-quote` wrote a ₹999 refund row and issued
   *     a credit note with `enablePayments`, `enableRefunds`, `enableEscrow`
   *     and `enableInvoices` all false. Its sibling
   *     `POST /api/payments/refund` refused correctly, because that one goes
   *     through the service. Rule 7 is fail closed on payments, and this was
   *     the learner-facing withdrawal button.
   *
   *     The missing flag check was not even the worst of it: the repository
   *     call never submits anything to the gateway. It recorded the refund
   *     intent and stopped, so the row sat `pending` with no
   *     `gateway_refund_id` and the money never actually went back. The
   *     service does the order lookup, submits with the immutable refund id
   *     as the provider idempotency key, and owns the bounded-retry path on
   *     failure.
   *
   *     Two functions with the same name, one wrapping the other, is how
   *     this happened. Nothing here may bypass the wrapper.
   */
  return requestRefundForSituation({
    orderId: input.orderId,
    situation: input.situation,
    reason: input.reason,
    railPreference: input.railPreference,
  });
}

/** Basis points as a percentage, for display. 5000 → "50%". */
export function formatBps(bps: number): string {
  const pct = bps / 100;
  return `${Number.isInteger(pct) ? pct : pct.toFixed(2)}%`;
}
