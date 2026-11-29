/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE PARTS AND THE WHOLE MUST ADD UP — OR SAY WHY THEY DO NOT
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  WHY THIS EXISTS. A class detail page showed ₹1,299 for the class and
 *      a parts list that summed to ₹1,397. Both numbers were correct and
 *      both came from the database; nothing reconciled them, so the page
 *      read as an arithmetic mistake about money. Flagged in an external
 *      review as a financial-truth defect, and rightly: a learner who adds
 *      up the parts and gets a different answer has no way to tell an
 *      undisclosed bundle discount from a bug, and the charitable reading
 *      is the one that loses us the sale.
 *
 *      In the seed, SSC …0015 sums EXACTLY (299+399+399+399+403 = ₹1,899)
 *      and BPSC …0009 is ₹98 over (499+399+Free+499 = ₹1,397 vs ₹1,299).
 *      So the gap is real, is bundle-discount shaped, and was nowhere
 *      stated.
 *
 *  ⚠️  ONE COMPUTATION, TWO SURFACES. `MilestoneProgress` (the timeline)
 *      and `ChapterPicker` (the buy-some-parts control) both price parts
 *      against the whole. They had separate, differently-worded, and in the
 *      picker's case selection-dependent logic — the same divergence
 *      `classState` and `poolStage` exist to end. The verdict and the
 *      sentence are decided here so the two cannot disagree.
 *
 *  ⚠️  THIS DOES NOT PRICE ANYTHING. It compares numbers the server has
 *      already priced, for display. Every charge is still quoted by
 *      `/api/sessions/[id]/milestones/quote`, which never takes an amount
 *      from the client.
 */
import { rupees } from "@/lib/format/money";

export type PartsVerdict =
  /** The parts add up to the whole. Nothing to explain. */
  | "matches"
  /** Parts cost MORE separately — taking everything is a bundle discount. */
  | "whole_cheaper"
  /** Parts cost LESS in total than the whole class does. */
  | "parts_cheaper"
  /** No comparison is meaningful: a free class, or no parts priced. */
  | "unknown";

export type PartsReconciliation = {
  wholePricePaise: number;
  partsTotalPaise: number;
  partCount: number;
  /** `partsTotal − whole`. Positive means the parts cost more separately. */
  deltaPaise: number;
  verdict: PartsVerdict;
};

/**
 * @param wholePricePaise the sticker price of taking the whole class
 * @param partPrices every part's price — ALL of them, finished ones included,
 *        because the comparison is about the class, not about what is left to
 *        buy from here. Mixing the two is how "₹1,397 vs ₹1,299" became
 *        unexplainable in the first place.
 */
export function reconcileParts(
  wholePricePaise: number,
  partPrices: readonly number[]
): PartsReconciliation {
  const partsTotalPaise = partPrices.reduce((sum, p) => sum + p, 0);
  const base: Omit<PartsReconciliation, "verdict"> = {
    wholePricePaise,
    partsTotalPaise,
    partCount: partPrices.length,
    deltaPaise: partsTotalPaise - wholePricePaise,
  };

  // A class with no price, or with no parts, has no arithmetic to disclose.
  // Saying "the parts come to ₹0" about a free class is noise, not honesty.
  if (wholePricePaise <= 0 || partPrices.length === 0) {
    return { ...base, verdict: "unknown" };
  }
  if (base.deltaPaise === 0) return { ...base, verdict: "matches" };
  return { ...base, verdict: base.deltaPaise > 0 ? "whole_cheaper" : "parts_cheaper" };
}

/**
 * The sentence to show, or `null` when there is nothing to say.
 *
 * ⚠️  IT NAMES BOTH NUMBERS AND THE DIFFERENCE. "The whole class is cheaper"
 *     on its own is a claim a learner cannot check. Printing ₹1,299, ₹1,397
 *     and ₹98 makes the page's own arithmetic verifiable, which is the point
 *     — the defect was never the discount, it was the silence.
 */
export function partsDisclosure(r: PartsReconciliation): string | null {
  if (r.verdict === "matches" || r.verdict === "unknown") return null;

  const parts = `${r.partCount} part${r.partCount === 1 ? "" : "s"}`;
  const gap = rupees(Math.abs(r.deltaPaise));

  if (r.verdict === "whole_cheaper") {
    return (
      `The whole class is ${rupees(r.wholePricePaise)}. Bought as ${parts} ` +
      `separately it comes to ${rupees(r.partsTotalPaise)} — ${gap} more. ` +
      `Taking all of it is the cheaper way in.`
    );
  }
  return (
    `The whole class is ${rupees(r.wholePricePaise)}. The ${parts} come to ` +
    `${rupees(r.partsTotalPaise)} in total, ${gap} less — so you can pay for ` +
    `only the parts you want without paying more per part.`
  );
}
