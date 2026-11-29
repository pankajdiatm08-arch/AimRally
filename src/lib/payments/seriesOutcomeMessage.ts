/**
 * WHAT A LEARNER IS TOLD WHEN A SERIES PURCHASE STOPS PART-WAY.
 *
 * Extracted from `SeriesCheckoutButton` so the one rule that matters here is
 * testable rather than eyeballed:
 *
 *   ⚠️  A SINGLE MESSAGE MUST NEVER BOTH CLAIM AND DENY THAT MONEY MOVED.
 *
 * It used to do exactly that. The component appended a fixed reassurance —
 * "Nothing has been charged." — whenever no class had been CONFIRMED yet,
 * which includes the case where a class was paid for and only our
 * confirmation request was lost. The learner read:
 *
 *   "The payment went through but we lost the connection confirming it.
 *    Check Your payments before retrying. Nothing has been charged.
 *    1 still to pay."
 *
 * Both halves were produced by the same expression and they cannot both be
 * true. The reassurance was only ever meant to describe the OTHER classes in
 * the series; nothing in the sentence said so, and a reader has no way to
 * tell which clause is about their money.
 *
 * Telling somebody their money is both gone and not gone is worse than
 * telling them nothing: it destroys the one thing a payment screen trades
 * on. So `moneyMayHaveMoved` is now carried explicitly and the uncertain
 * case gets its own sentence, which never borrows the reassurance and never
 * invites another attempt.
 */

export type SeriesOutcome =
  | "dismissed"
  | { error: string; moneyMayHaveMoved?: boolean };

export function seriesStopMessage(input: {
  outcome: SeriesOutcome;
  /** Titles of the classes confirmed paid BEFORE the stop. */
  paidTitles: string[];
  /** How many classes this attempt set out to pay for. */
  totalPayable: number;
}): string {
  const { outcome, paidTitles, totalPayable } = input;
  const remaining = totalPayable - paidTitles.length;

  const bookedNote = paidTitles.length
    ? `${paidTitles.length} of ${totalPayable} class(es) are paid for and booked: ${paidTitles.join(", ")}. `
    : "";

  /**
   * Only safe to say when we KNOW the gateway took nothing — i.e. the sheet
   * was dismissed, or it reported an outright failure. Never on the
   * lost-confirmation path.
   */
  const nothingCharged = bookedNote || "Nothing has been charged. ";

  if (outcome === "dismissed") {
    return `${nothingCharged}${remaining} still to pay — press Pay again to continue where you left off.`;
  }

  if (outcome.moneyMayHaveMoved) {
    // No retry prompt, and no "still to pay" figure: that count would
    // include a class we cannot currently say is unpaid.
    return (
      `${outcome.error} ${bookedNote}` +
      "Open Your payments in a few minutes to see where this landed, " +
      "and please do not pay again until you have."
    );
  }

  return `${outcome.error} ${nothingCharged}${remaining} still to pay.`;
}
