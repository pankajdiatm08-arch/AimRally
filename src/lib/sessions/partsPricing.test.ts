import { describe, expect, it } from "vitest";
import { partsDisclosure, reconcileParts } from "./partsPricing";

/**
 * ⚠️  THE SEED CASES ARE FIRST AND ARE NOT DECORATION. The defect was found
 *     by a human adding up a screenshot, so the two classes that human could
 *     have been looking at are asserted with their real numbers. If somebody
 *     reprices a part in `mock-data/session_milestones.csv`, one of these
 *     fails and the disclosure copy gets re-checked — which is the point.
 */
describe("reconcileParts — the seed classes", () => {
  // …0015, "SSC foundation — 5 parts, take what you need", whole ₹1,899.
  // Part 5 is priced ₹403 precisely so the five parts land on the whole.
  it("SSC …0015 sums exactly, so there is nothing to disclose", () => {
    const r = reconcileParts(189_900, [29_900, 39_900, 39_900, 39_900, 40_300]);
    expect(r.partsTotalPaise).toBe(189_900);
    expect(r.deltaPaise).toBe(0);
    expect(r.verdict).toBe("matches");
    expect(partsDisclosure(r)).toBeNull();
  });

  // …0009, "BPSC GS foundation — 4 chapters", whole ₹1,299, one chapter free.
  it("BPSC …0009 is ₹98 over, and says so with all three figures", () => {
    const r = reconcileParts(129_900, [0, 49_900, 49_900, 39_900]);
    expect(r.partsTotalPaise).toBe(139_700);
    expect(r.deltaPaise).toBe(9_800);
    expect(r.verdict).toBe("whole_cheaper");

    const text = partsDisclosure(r);
    expect(text).toContain("₹1,299"); // the whole
    expect(text).toContain("₹1,397"); // the parts added up
    expect(text).toContain("₹98");    // the difference
    expect(text).toContain("4 parts");
  });
});

describe("reconcileParts — the verdicts", () => {
  it("calls it parts_cheaper when the parts total less than the whole", () => {
    const r = reconcileParts(100_000, [30_000, 30_000, 30_000]);
    expect(r.deltaPaise).toBe(-10_000);
    expect(r.verdict).toBe("parts_cheaper");
    expect(partsDisclosure(r)).toContain("₹100");
  });

  it("stays silent about a free class — there is no arithmetic to explain", () => {
    const r = reconcileParts(0, [0, 0]);
    expect(r.verdict).toBe("unknown");
    expect(partsDisclosure(r)).toBeNull();
  });

  it("stays silent when the class has no parts", () => {
    const r = reconcileParts(129_900, []);
    expect(r.verdict).toBe("unknown");
    expect(r.partsTotalPaise).toBe(0);
    expect(partsDisclosure(r)).toBeNull();
  });

  it("never treats a negative whole price as a comparison", () => {
    expect(reconcileParts(-1, [100]).verdict).toBe("unknown");
  });

  it("singularises one part", () => {
    const r = reconcileParts(50_000, [60_000]);
    expect(partsDisclosure(r)).toContain("1 part ");
    expect(partsDisclosure(r)).not.toContain("1 parts");
  });

  /*
   * A one-paisa gap is still a gap. Rounding it away would reintroduce the
   * defect in miniature: a page whose numbers do not add up and no sentence
   * saying why. Money is integer paise (rule 1) and this is where that shows.
   */
  it("discloses a one-paisa difference rather than rounding it away", () => {
    const r = reconcileParts(129_900, [129_901]);
    expect(r.verdict).toBe("whole_cheaper");
    expect(partsDisclosure(r)).toContain("₹0.01");
  });
});

describe("partsDisclosure — direction is never reversed", () => {
  it("tells a learner to take the whole class only when that is cheaper", () => {
    const over = partsDisclosure(reconcileParts(100_000, [60_000, 60_000]));
    const under = partsDisclosure(reconcileParts(100_000, [40_000, 40_000]));
    expect(over).toContain("cheaper way in");
    expect(under).not.toContain("cheaper way in");
    expect(under).toContain("only the parts you want");
  });
});
