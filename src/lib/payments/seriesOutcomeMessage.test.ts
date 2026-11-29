import { describe, it, expect } from "vitest";
import { seriesStopMessage, type SeriesOutcome } from "./seriesOutcomeMessage";

/**
 * The invariant is the point. Enumerating three happy strings would pass
 * against the defective version too — it produced perfectly reasonable
 * sentences in every case except the one that mattered.
 */
const LOST_CONFIRMATION: SeriesOutcome = {
  error: "Your payment went through, but we lost the connection while recording it.",
  moneyMayHaveMoved: true,
};

const GATEWAY_REFUSED: SeriesOutcome = { error: "Your card was declined." };

/** Every shape the component can hand this function. */
const ALL_OUTCOMES: SeriesOutcome[] = ["dismissed", GATEWAY_REFUSED, LOST_CONFIRMATION];

describe("seriesStopMessage", () => {
  describe("the invariant: never claim and deny a charge in one breath", () => {
    for (const outcome of ALL_OUTCOMES) {
      for (const paidTitles of [[], ["Polity 1"], ["Polity 1", "Polity 2"]]) {
        const label = typeof outcome === "string" ? outcome : outcome.error.slice(0, 28);
        it(`holds for "${label}" with ${paidTitles.length} already booked`, () => {
          const msg = seriesStopMessage({ outcome, paidTitles, totalPayable: 3 });
          /**
           * Only POSITIVE claims. An earlier version of this matched
           * `has been charged`, which is a substring of "Nothing has been
           * charged" — so it reported a contradiction in the two messages
           * that were correct. A test that fires on good output is worse
           * than no test: it trains you to ignore it.
           */
          const claimsPaid = /went through|payment was taken|we have your payment/i.test(msg);
          const deniesPaid = /Nothing has been charged/i.test(msg);
          expect(
            claimsPaid && deniesPaid,
            `contradictory message produced:\n  ${msg}`
          ).toBe(false);
        });
      }
    }
  });

  it("REPRODUCES THE ORIGINAL DEFECT'S INPUTS and no longer contradicts itself", () => {
    // The exact situation that produced the reported string: the very first
    // class of the series, confirmation lost, nothing yet booked.
    const msg = seriesStopMessage({
      outcome: LOST_CONFIRMATION,
      paidTitles: [],
      totalPayable: 1,
    });
    expect(msg).not.toMatch(/Nothing has been charged/i);
    expect(msg).toContain("went through");
    expect(msg).toMatch(/do not pay again/i);
  });

  it("never invites another attempt while the money is uncertain", () => {
    for (const paidTitles of [[], ["Polity 1"]]) {
      const msg = seriesStopMessage({ outcome: LOST_CONFIRMATION, paidTitles, totalPayable: 2 });
      expect(msg, msg).not.toMatch(/press Pay again|before retrying|try again/i);
    }
  });

  it("does not quote a 'still to pay' count it cannot stand behind", () => {
    // That figure includes the class we have just failed to confirm, so
    // stating it would be asserting the class is unpaid.
    const msg = seriesStopMessage({ outcome: LOST_CONFIRMATION, paidTitles: [], totalPayable: 3 });
    expect(msg).not.toMatch(/still to pay/i);
  });

  it("still reassures, and still invites a retry, when the sheet was dismissed", () => {
    const msg = seriesStopMessage({ outcome: "dismissed", paidTitles: [], totalPayable: 2 });
    expect(msg).toContain("Nothing has been charged.");
    expect(msg).toContain("2 still to pay");
    expect(msg).toMatch(/press Pay again/i);
  });

  it("reports what IS booked rather than a blanket reassurance, once some classes are paid", () => {
    const msg = seriesStopMessage({
      outcome: "dismissed",
      paidTitles: ["Polity 1", "Polity 2"],
      totalPayable: 3,
    });
    expect(msg).toContain("2 of 3 class(es) are paid for and booked: Polity 1, Polity 2.");
    expect(msg).not.toMatch(/Nothing has been charged/i);
    expect(msg).toContain("1 still to pay");
  });

  it("keeps the gateway's own refusal wording, with the reassurance it has earned", () => {
    const msg = seriesStopMessage({ outcome: GATEWAY_REFUSED, paidTitles: [], totalPayable: 2 });
    expect(msg).toContain("Your card was declined.");
    expect(msg).toContain("Nothing has been charged.");
    expect(msg).toContain("2 still to pay");
  });
});
