import { describe, expect, it } from "vitest";
import {
  SCORE_CAVEAT,
  SCORE_LABEL,
  TOTAL_WEIGHT,
  recencyWeight,
  scoreLead,
  topComponents,
} from "./scoring";
import type { ScoreFeatures } from "./types";

const baseline: ScoreFeatures = {
  recencyDays: 1,
  explicitIntent: 1,
  repeatActivity: 1,
  domainMatch: 1,
  contactRoute: 1,
  sourceConfidence: 1,
  priorEngagement: 1,
  languageFit: 1,
  suppressed: false,
};

const nothing: ScoreFeatures = {
  recencyDays: 400,
  explicitIntent: 0,
  repeatActivity: 0,
  domainMatch: 0,
  contactRoute: 0,
  sourceConfidence: 0,
  priorEngagement: 0,
  suppressed: false,
};

describe("the score is a rank, and it is bounded", () => {
  it("cannot exceed 100 even with every component maxed", () => {
    expect(scoreLead(baseline).score).toBe(100);
    expect(TOTAL_WEIGHT).toBe(100);
  });

  it("cannot go below zero", () => {
    expect(scoreLead(nothing).score).toBeGreaterThanOrEqual(0);
  });

  it("clamps an out-of-range input rather than trusting the caller", () => {
    const wild = scoreLead({ ...baseline, explicitIntent: 9, domainMatch: -4 });
    expect(wild.score).toBeLessThanOrEqual(100);
    const intent = wild.components.find((c) => c.key === "explicitIntent");
    expect(intent?.contribution).toBe(24);
    const domain = wild.components.find((c) => c.key === "domainMatch");
    expect(domain?.contribution).toBe(0);
  });

  it("survives NaN and Infinity without emitting one", () => {
    const broken = scoreLead({
      ...baseline,
      explicitIntent: Number.NaN,
      recencyDays: Number.POSITIVE_INFINITY,
    });
    expect(Number.isFinite(broken.score)).toBe(true);
  });
});

describe("language fit only raises the score (leadops-v2 · S3 #98)", () => {
  it("adds points for writing in a language the classes are taught in", () => {
    const fits = scoreLead({ ...baseline, languageFit: 1 });
    const misses = scoreLead({ ...baseline, languageFit: 0 });
    expect(fits.score).toBeGreaterThan(misses.score);
    expect(fits.components.find((c) => c.key === "languageFit")?.contribution).toBe(6);
  });

  it("plays no part when the source declares no teaching language", () => {
    const undeclared = scoreLead({ ...baseline, languageFit: null });
    const c = undeclared.components.find((x) => x.key === "languageFit");
    expect(c?.contribution).toBe(0);
    expect(c?.detail).toMatch(/declares no teaching language/);
    // Undeclared and mismatched score the same: language never subtracts.
    expect(undeclared.score).toBe(scoreLead({ ...baseline, languageFit: 0 }).score);
  });
});

describe("the breakdown adds up to the number beside it", () => {
  /**
   * ⚠️  THIS IS NOT PEDANTRY. The components are rounded individually and
   *     the total is the SUM of the rounded parts. Summing unrounded and
   *     rounding once produces a panel whose column visibly does not add
   *     up, which is the fastest way to make somebody distrust the whole
   *     screen — and the screen's only job is to be believed enough to
   *     argue with.
   */
  it("for a maxed lead", () => {
    const s = scoreLead(baseline);
    const sum = s.components.reduce((a, c) => a + c.contribution, 0);
    expect(sum).toBe(s.score);
  });

  it("for an awkward fractional lead", () => {
    const s = scoreLead({
      ...baseline,
      recencyDays: 9,
      explicitIntent: 0.6,
      repeatActivity: 0.25,
      domainMatch: 0.57,
      contactRoute: 0.55,
      sourceConfidence: 0.75,
      priorEngagement: 0.33,
    });
    const sum = s.components.reduce((a, c) => a + c.contribution, 0);
    expect(sum).toBe(s.score);
  });
});

describe("every score explains itself", () => {
  it("always returns at least one component, so nothing unexplained is storable", () => {
    expect(scoreLead(baseline).components.length).toBeGreaterThan(0);
    expect(scoreLead(nothing).components.length).toBeGreaterThan(0);
    expect(scoreLead({ ...baseline, suppressed: true }).components.length).toBe(1);
  });

  it("shows components that contributed NOTHING, not only the ones that helped", () => {
    // The most useful line is usually "no route we are allowed to use",
    // and a breakdown that hides zeros hides exactly the rows that change
    // a decision.
    const s = scoreLead({ ...baseline, contactRoute: 0 });
    const route = s.components.find((c) => c.key === "contactRoute");
    expect(route).toBeDefined();
    expect(route?.contribution).toBe(0);
    expect(route?.detail).toContain("No route");
  });

  it("gives every component a human-readable label and detail", () => {
    for (const c of scoreLead(baseline).components) {
      expect(c.label.length).toBeGreaterThan(3);
      expect(c.detail.length).toBeGreaterThan(3);
    }
  });
});

describe("suppression short-circuits, it does not penalise", () => {
  /**
   * ⚠️  THE REASON THIS IS NOT A SUBTRACTION. Docking points would leave
   *     somebody who asked to be left alone sitting mid-table in a list
   *     sorted by score, above people it is perfectly fine to call.
   */
  it("scores zero even when every other signal is perfect", () => {
    const s = scoreLead({ ...baseline, suppressed: true });
    expect(s.score).toBe(0);
    expect(s.band).toBe("low");
  });

  it("says why, in one reason, and drops the rest", () => {
    const s = scoreLead({ ...baseline, suppressed: true });
    expect(s.components).toHaveLength(1);
    expect(s.components[0]?.key).toBe("suppressed");
    expect(s.components[0]?.label).toBe("Asked not to be contacted");
  });
});

describe("bands", () => {
  it("70 and above is high, 40 to 69 medium, below 40 low", () => {
    expect(scoreLead(baseline).band).toBe("high");
    expect(scoreLead(nothing).band).toBe("low");
    const middling = scoreLead({
      ...baseline,
      explicitIntent: 0.6,
      repeatActivity: 0,
      priorEngagement: 0,
      contactRoute: 0.55,
    });
    expect(["medium", "high"]).toContain(middling.band);
  });
});

describe("recency is a step, not a curve", () => {
  it("is monotonic and never negative", () => {
    const days = [0, 1, 2, 3, 7, 8, 30, 31, 90, 91, 1000];
    const weights = days.map(recencyWeight);
    for (let i = 1; i < weights.length; i += 1) {
      expect(weights[i]!).toBeLessThanOrEqual(weights[i - 1]!);
      expect(weights[i]!).toBeGreaterThanOrEqual(0);
    }
  });

  it("treats a negative or non-finite age as no evidence at all", () => {
    expect(recencyWeight(-5)).toBe(0);
    expect(recencyWeight(Number.NaN)).toBe(0);
  });
});

describe("the label makes no claim the data cannot support", () => {
  /**
   * ⚠️  GUARDS THE ONE THING THAT WOULD BE A FALSE STATEMENT TO A USER.
   *
   *     The reference implementation rendered the score as `78%` under a
   *     heading of "Likelihood", which reads as "78% likely to buy".
   *     There is no conversion history in this product to calibrate
   *     against, so that number would be fabricated.
   */
  it("is not called a probability or a likelihood", () => {
    expect(SCORE_LABEL.toLowerCase()).not.toContain("probab");
    expect(SCORE_LABEL.toLowerCase()).not.toContain("likelihood");
    expect(SCORE_LABEL).toBe("Priority score");
  });

  it("carries a caveat that says it is not a forecast", () => {
    expect(SCORE_CAVEAT.toLowerCase()).toContain("not a prediction");
  });
});

describe("topComponents", () => {
  it("leads with the biggest contribution, and breaks ties by weight", () => {
    const s = scoreLead({ ...baseline, explicitIntent: 1, priorEngagement: 0 });
    const top = topComponents(s, 3);
    expect(top).toHaveLength(3);
    expect(top[0]!.contribution).toBeGreaterThanOrEqual(top[1]!.contribution);
    expect(top[1]!.contribution).toBeGreaterThanOrEqual(top[2]!.contribution);
  });

  it("surfaces a heavy zero ahead of a light zero", () => {
    /**
     * ⚠️  `nothing` IS NOT AN ALL-ZERO LEAD, WHICH IS WHY THIS TEST HAS
     *     AN EXPLICIT NaN.
     *
     *     The first version of this test used `nothing` and failed:
     *     `recencyDays: 400` still scores 0.1, so recency contributes 2
     *     and legitimately outranks a 0. The sort was right and the
     *     assumption was wrong. Keeping the note because "the floor is
     *     0.1, not 0" is genuinely easy to forget when reading the
     *     weights table.
     */
    const s = scoreLead({ ...nothing, recencyDays: Number.NaN });
    expect(s.components.every((c) => c.contribution === 0)).toBe(true);

    const top = topComponents(s, 2);
    // Nothing contributed, so weight decides — and the heaviest missing
    // factor is the most useful thing to tell somebody.
    expect(top[0]!.weight).toBeGreaterThanOrEqual(top[1]!.weight);
    expect(top[0]!.key).toBe("explicitIntent");
  });
});
