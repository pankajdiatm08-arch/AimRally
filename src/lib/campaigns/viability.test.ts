import { describe, expect, it } from "vitest";
import { poolGate } from "./viability";

/**
 * The case that motivated the helper: a paid pool whose money target is met
 * but whose learner floor is not. The card used to render the money gap
 * alone and told the learner "Needs ₹0 more pooled" on a pool that could
 * not open.
 */
describe("pool gate", () => {
  it("reports the learner floor when money is already met", () => {
    // ₹100 each, ₹500 viability → money needs 5, but the floor wants 8.
    const gate = poolGate({
      learnerCount: 5,
      perLearnerPaise: 10_000,
      viabilityPaise: 50_000,
      floorLearners: 8,
    });
    expect(gate.required).toBe(8);
    expect(gate.shortfall).toBe(3);
    expect(gate.percent).toBe(63);
  });

  it("reports the money target when it binds harder than the floor", () => {
    // ₹100 each, ₹1000 viability → money needs 10, floor only 3.
    const gate = poolGate({
      learnerCount: 4,
      perLearnerPaise: 10_000,
      viabilityPaise: 100_000,
      floorLearners: 3,
    });
    expect(gate.required).toBe(10);
    expect(gate.shortfall).toBe(6);
  });

  it("rounds a part-funded seat up, because a fraction of a learner cannot join", () => {
    // ₹300 each against ₹1000 → 3.33 learners' worth, so 4 people.
    const gate = poolGate({
      learnerCount: 0,
      perLearnerPaise: 30_000,
      viabilityPaise: 100_000,
      floorLearners: 1,
    });
    expect(gate.required).toBe(4);
  });

  it("ignores the money gate entirely for a free pool", () => {
    // `viability_paise > 0` by CHECK even when the pool is free, so a naive
    // comparison would make every free pool permanently unviable.
    const gate = poolGate({
      learnerCount: 2,
      perLearnerPaise: 0,
      viabilityPaise: 50_000,
      floorLearners: 3,
    });
    expect(gate.required).toBe(3);
    expect(gate.shortfall).toBe(1);
  });

  it("clamps a full pool at 100% rather than overflowing the bar", () => {
    const gate = poolGate({
      learnerCount: 20,
      perLearnerPaise: 10_000,
      viabilityPaise: 50_000,
      floorLearners: 3,
    });
    expect(gate.percent).toBe(100);
    expect(gate.shortfall).toBe(0);
  });

  it("never divides by zero on a malformed floor", () => {
    const gate = poolGate({
      learnerCount: 0,
      perLearnerPaise: 0,
      viabilityPaise: 1,
      floorLearners: 0,
    });
    expect(gate.required).toBe(1);
    expect(Number.isFinite(gate.percent)).toBe(true);
    expect(gate.percent).toBe(0);
  });
});
