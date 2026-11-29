import { describe, expect, it } from "vitest";
import { trancheStateFor, trancheTotals } from "./trancheState";

/**
 * The defect: `if (paid)` on the mere EXISTENCE of a payout row, so a
 * `pending` or `failed` payout rendered "Released — your partner has been
 * paid for it" on the screen whose only job is to say where the money is.
 */
const PAID = { status: "paid", amountPaise: 30_000 };
const PENDING = { status: "pending", amountPaise: 30_000 };
const PROCESSING = { status: "processing", amountPaise: 30_000 };
const FAILED = { status: "failed", amountPaise: 30_000 };

describe("trancheStateFor", () => {
  it("calls it released only when the payout is paid", () => {
    expect(trancheStateFor({ payout: PAID, disputed: false, completedAt: "2026-09-01" }))
      .toEqual({ state: "released", amountPaise: 30_000 });
  });

  it("NEVER calls a pending or processing payout released", () => {
    for (const payout of [PENDING, PROCESSING]) {
      const r = trancheStateFor({ payout, disputed: false, completedAt: "2026-09-01" });
      expect(r.state, `${payout.status} must not read as released`).toBe("on_its_way");
    }
  });

  it("NEVER calls a failed payout released", () => {
    // The worst of the three: money that did not move, described as moved.
    expect(trancheStateFor({ payout: FAILED, disputed: false, completedAt: "2026-09-01" }).state)
      .toBe("failed");
  });

  it("lets a dispute outrank any payout row", () => {
    // A released-looking row beside an open dispute is the most alarming
    // thing a learner could read on this screen.
    expect(trancheStateFor({ payout: PAID, disputed: true, completedAt: "2026-09-01" }).state)
      .toBe("disputed");
  });

  it("holds a delivered milestone with no payout yet", () => {
    expect(trancheStateFor({ payout: undefined, disputed: false, completedAt: "2026-09-01" }).state)
      .toBe("held");
  });

  it("shows an undelivered milestone as outstanding", () => {
    expect(trancheStateFor({ payout: undefined, disputed: false, completedAt: null }).state)
      .toBe("not_yet");
  });

  it("carries the REAL amount whenever a payout exists", () => {
    // The page used to print `mentorAmount / milestoneCount` beside a real
    // payout — an invented number next to a true one, disagreeing whenever
    // the split was uneven or the order bought part of the class.
    for (const payout of [PAID, PENDING, FAILED]) {
      expect(trancheStateFor({ payout, disputed: false, completedAt: null }).amountPaise)
        .toBe(30_000);
    }
    expect(trancheStateFor({ payout: undefined, disputed: false, completedAt: null }).amountPaise)
      .toBeNull();
  });
});

describe("trancheTotals", () => {
  it("counts only paid as released", () => {
    const t = trancheTotals({
      payouts: [PAID, PENDING, FAILED],
      mentorAmountPaise: 120_000,
      refundedPaise: 0,
    });
    expect(t.releasedPaise).toBe(30_000);
    expect(t.onItsWayPaise).toBe(30_000);
  });

  it("does not let a failed payout reduce what is still held", () => {
    // A failed payout is money that never left escrow, so it belongs in
    // "still held" — 120,000 − 30,000 paid − 30,000 in flight = 60,000.
    const t = trancheTotals({
      payouts: [PAID, PENDING, FAILED],
      mentorAmountPaise: 120_000,
      refundedPaise: 0,
    });
    expect(t.stillHeldPaise).toBe(60_000);
  });

  it("would have overstated released and understated held, before", () => {
    /*
     * The original filter was `paid || processing || pending`. Pinned here
     * as the thing that must not come back: one wrong predicate produced
     * two wrong figures, because held is computed by subtracting released.
     */
    const wrongRelease = [PAID, PENDING, PROCESSING]
      .reduce((sum, p) => sum + p.amountPaise, 0);
    const t = trancheTotals({
      payouts: [PAID, PENDING, PROCESSING],
      mentorAmountPaise: 120_000,
      refundedPaise: 0,
    });
    expect(wrongRelease).toBe(90_000);
    expect(t.releasedPaise).toBe(30_000);
    expect(t.releasedPaise).toBeLessThan(wrongRelease);
  });

  it("never reports a negative amount still held", () => {
    // A refund and a payout can overlap in flight; a negative rupee figure
    // on a money screen reads as a debt the learner owes.
    const t = trancheTotals({
      payouts: [PAID],
      mentorAmountPaise: 10_000,
      refundedPaise: 10_000,
    });
    expect(t.stillHeldPaise).toBe(0);
  });

  it("is exact in paise — no floats anywhere", () => {
    const t = trancheTotals({
      payouts: [{ status: "paid", amountPaise: 33_333 }],
      mentorAmountPaise: 99_999,
      refundedPaise: 0,
    });
    expect(Number.isInteger(t.releasedPaise)).toBe(true);
    expect(Number.isInteger(t.stillHeldPaise)).toBe(true);
    expect(t.stillHeldPaise).toBe(66_666);
  });
});
