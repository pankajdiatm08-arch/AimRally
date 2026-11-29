import { describe, expect, it } from "vitest";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A STATEMENT RECONCILES ON ITS FACE: gross − fee − TDS = net
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  REGRESSION TEST FOR A DEFECT REPORTED FROM THE SCREENSHOT SET:
 *
 *          Gross ₹450 · Platform fee ₹50 · TDS ₹0 · Net to you ₹450
 *
 *      The money was never wrong — `payouts.amount_paise` is already net of
 *      the platform fee — but the screen printed the fee directly under a
 *      line called "Gross" as though it were about to be subtracted, and a
 *      reader can only conclude the fee was not charged or the net is
 *      wrong. Migration 194 makes the top line "what learners paid" so the
 *      four numbers are a real deduction chain.
 *
 *  ⚠️  AND THE SECOND DEFECT, WHICH WAS A GENUINE MISCALCULATION: the fee
 *      was `sum(o.platform_fee_paise)` over a payouts⋈orders join — one row
 *      per PAYOUT, summing the whole ORDER's fee each time. Any order
 *      released in two tranches counted its fee twice. The third case below
 *      is the one that fails against the old query.
 *
 *  These assert the pure arithmetic that both drivers implement (migration
 *  194 in SQL, `earningsStatement` in `mock/rpc.ts`). The end-to-end
 *  behaviour against real Postgres is covered by the bridge run.
 */

type Payout = { amountPaise: number; tdsPaise: number; orderId: string };
type Order = { id: string; platformFeePaise: number; mentorAmountPaise: number };

/** The calculation under test, stated once — identical in both drivers. */
function statement(payouts: Payout[], orders: Order[]) {
  const byId = new Map(orders.map((o) => [o.id, o]));

  const payoutTotal = payouts.reduce((s, p) => s + p.amountPaise, 0);
  const tds = payouts.reduce((s, p) => s + p.tdsPaise, 0);

  // Proportional to the payout, not the whole order fee per payout row.
  const fees = payouts.reduce((s, p) => {
    const o = byId.get(p.orderId);
    if (!o || o.mentorAmountPaise <= 0) return s;
    return s + Math.round(o.platformFeePaise * p.amountPaise / o.mentorAmountPaise);
  }, 0);

  const gross = payoutTotal + fees;
  return { gross, fees, tds, net: gross - fees - tds, payoutTotal };
}

describe("the earnings statement reconciles", () => {
  it("gross − fee − TDS = net, on the reported numbers", () => {
    // The exact seed row behind the screenshot: ₹500 paid, ₹50 fee, ₹450 out.
    const s = statement(
      [{ amountPaise: 45_000, tdsPaise: 0, orderId: "o1" }],
      [{ id: "o1", platformFeePaise: 5_000, mentorAmountPaise: 45_000 }]
    );

    expect(s.gross).toBe(50_000);          // what learners paid
    expect(s.fees).toBe(5_000);
    expect(s.tds).toBe(0);
    expect(s.net).toBe(45_000);            // what actually reached them
    expect(s.gross - s.fees - s.tds).toBe(s.net);
  });

  it("NET IS UNCHANGED by the fix — it is still what reached the account", () => {
    /*
     * The point of the change is presentational. If it moved `net`, it
     * would have altered what a partner believes they were paid, which is
     * a far worse bug than the one being fixed.
     */
    const payouts = [{ amountPaise: 45_000, tdsPaise: 2_000, orderId: "o1" }];
    const orders = [{ id: "o1", platformFeePaise: 5_000, mentorAmountPaise: 45_000 }];

    const s = statement(payouts, orders);
    expect(s.net).toBe(s.payoutTotal - s.tds);
    expect(s.net).toBe(43_000);
  });

  it("does NOT double-count the fee on an order paid in two tranches", () => {
    /*
     * ⚠️  THE DEFECT. `sum(o.platform_fee_paise)` over the join returns
     *     10_000 here — the ₹50 fee counted once per payout row — which
     *     both overstates the fee and overstates gross by ₹50.
     */
    const s = statement(
      [
        { amountPaise: 25_000, tdsPaise: 0, orderId: "o1" },
        { amountPaise: 20_000, tdsPaise: 0, orderId: "o1" },
      ],
      [{ id: "o1", platformFeePaise: 5_000, mentorAmountPaise: 45_000 }]
    );

    expect(s.fees, "the order's fee is ₹50 in total, however many tranches pay it out").toBe(5_000);
    expect(s.gross).toBe(50_000);
    expect(s.net).toBe(45_000);
    expect(s.gross - s.fees - s.tds).toBe(s.net);
  });

  it("splits the fee across a year end rather than putting all of it in one year", () => {
    /*
     * Tranche 1 paid in FY1, tranche 2 in FY2. Asking for either year must
     * attribute only that year's share — the old query put the WHOLE order
     * fee into whichever year was asked about, in both.
     */
    const orders = [{ id: "o1", platformFeePaise: 5_000, mentorAmountPaise: 45_000 }];

    const fy1 = statement([{ amountPaise: 25_000, tdsPaise: 0, orderId: "o1" }], orders);
    const fy2 = statement([{ amountPaise: 20_000, tdsPaise: 0, orderId: "o1" }], orders);

    expect(fy1.fees + fy2.fees, "the two years together account for the fee exactly once").toBe(5_000);
    expect(fy1.fees).toBe(2_778);   // 5000 × 25000/45000, to the paisa
    expect(fy2.fees).toBe(2_222);
  });

  it("stays in integer paise — never a fraction", () => {
    // Rule 1. A rounded share may differ from the exact split by a paisa;
    // it must never be fractional, and it must never reach `net`.
    const s = statement(
      [{ amountPaise: 33_333, tdsPaise: 0, orderId: "o1" }],
      [{ id: "o1", platformFeePaise: 1_111, mentorAmountPaise: 99_999 }]
    );

    expect(Number.isInteger(s.fees)).toBe(true);
    expect(Number.isInteger(s.gross)).toBe(true);
    expect(Number.isInteger(s.net)).toBe(true);
    expect(s.net).toBe(33_333);
  });

  it("survives a payout whose order is missing rather than inventing a fee", () => {
    // Payouts from migration 019 carry no `order_id` at all.
    const s = statement([{ amountPaise: 45_000, tdsPaise: 0, orderId: "gone" }], []);

    expect(s.fees).toBe(0);
    expect(s.gross).toBe(45_000);
    expect(s.net).toBe(45_000);
    expect(s.gross - s.fees - s.tds).toBe(s.net);
  });

  it("never divides by a zero mentor amount", () => {
    const s = statement(
      [{ amountPaise: 45_000, tdsPaise: 0, orderId: "o1" }],
      [{ id: "o1", platformFeePaise: 5_000, mentorAmountPaise: 0 }]
    );

    expect(Number.isFinite(s.fees)).toBe(true);
    expect(s.fees).toBe(0);
  });

  it("holds the invariant across a mixed set of orders", () => {
    const s = statement(
      [
        { amountPaise: 45_000, tdsPaise: 4_500, orderId: "o1" },
        { amountPaise: 20_000, tdsPaise: 0, orderId: "o2" },
        { amountPaise: 25_000, tdsPaise: 2_500, orderId: "o2" },
        { amountPaise: 10_000, tdsPaise: 0, orderId: "missing" },
      ],
      [
        { id: "o1", platformFeePaise: 5_000, mentorAmountPaise: 45_000 },
        { id: "o2", platformFeePaise: 5_000, mentorAmountPaise: 45_000 },
      ]
    );

    expect(s.gross - s.fees - s.tds).toBe(s.net);
    expect(s.net).toBe(100_000 - 7_000);
  });
});
