/**
 * What a learner is told about one milestone's money.
 *
 * ⚠️  EXTRACTED SO IT CAN BE TESTED. The rule lived inside a page component,
 *     and the only way to exercise it was to manufacture a failed gateway
 *     payout — which needs a gateway that fails on demand. So it was never
 *     exercised, and it was wrong: any payout row at all rendered
 *     "Released — your partner has been paid for it", including one that was
 *     still `pending` and one that had outright `failed`.
 *
 * ⚠️  `paid` IS THE ONLY STATE THAT MEANS RELEASED.
 *
 *     `payouts.status` is `pending | processing | paid | failed` (019).
 *     Money is with the aggregator until `paid`. Anything looser tells a
 *     learner their partner has been paid when they have not, on the one
 *     screen whose entire purpose is to say truthfully where the money is.
 */
export type PayoutLike = { status: string; amountPaise: number } | undefined;

export type TrancheState =
  | "released" | "on_its_way" | "failed" | "held" | "disputed" | "not_yet";

export const isReleasedPayout = (p: { status: string }): boolean => p.status === "paid";
export const isOnItsWayPayout = (p: { status: string }): boolean =>
  p.status === "pending" || p.status === "processing";

export function trancheStateFor(input: {
  payout: PayoutLike;
  disputed: boolean;
  completedAt: string | null;
}): { state: TrancheState; amountPaise: number | null } {
  // A dispute outranks everything: the money is held whatever the payout
  // row says, and a released-looking row beside an open dispute would be
  // the most alarming thing a learner could read here.
  if (input.disputed) return { state: "disputed", amountPaise: null };

  const p = input.payout;
  if (p && isReleasedPayout(p)) return { state: "released", amountPaise: p.amountPaise };
  if (p && isOnItsWayPayout(p)) return { state: "on_its_way", amountPaise: p.amountPaise };
  if (p && p.status === "failed") return { state: "failed", amountPaise: p.amountPaise };

  if (input.completedAt) return { state: "held", amountPaise: null };
  return { state: "not_yet", amountPaise: null };
}

/**
 * The three summary figures.
 *
 * ⚠️  "STILL HELD" SUBTRACTS BOTH RELEASED AND ON-ITS-WAY.
 *
 *     The original counted pending and processing as released, which got
 *     two numbers wrong from one mistake: it overstated what the partner
 *     had received AND understated what was still in escrow, because held
 *     is computed by subtraction.
 */
export function trancheTotals(input: {
  payouts: readonly { status: string; amountPaise: number }[];
  mentorAmountPaise: number;
  refundedPaise: number;
}): { releasedPaise: number; onItsWayPaise: number; stillHeldPaise: number } {
  const releasedPaise = input.payouts.filter(isReleasedPayout)
    .reduce((sum, p) => sum + p.amountPaise, 0);
  const onItsWayPaise = input.payouts.filter(isOnItsWayPayout)
    .reduce((sum, p) => sum + p.amountPaise, 0);

  return {
    releasedPaise,
    onItsWayPaise,
    // Never negative: a refund and a payout can overlap in flight, and a
    // negative rupee figure on a money screen reads as a debt.
    stillHeldPaise: Math.max(
      input.mentorAmountPaise - releasedPaise - onItsWayPaise - input.refundedPaise, 0
    ),
  };
}
