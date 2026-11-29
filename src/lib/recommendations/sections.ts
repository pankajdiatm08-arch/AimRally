/**
 * ═══════════════════════════════════════════════════════════════════════
 *  RESULTS THAT ARE NOT THE ANSWER, KEPT APART FROM THE ONES THAT ARE (249)
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  The two outer rankers return, beside page 1, rows tagged
 *  `metadata.section`:
 *
 *    above_budget       over a budget the learner typed, but at most 1.5×
 *                       it — "Just above your budget"
 *    also_worth_a_look  outside the learner's field, beyond the exploration
 *                       cap — "Also worth a look"
 *
 *  ⚠️  THEY ARE SPLIT OUT OF `items` HERE, NOT IN EACH PAGE.
 *
 *      Seven surfaces read `items`. A section row left in it would be shown
 *      unlabelled by every surface not taught about sections — which is
 *      the exact failure the review found (a ₹2,499 class in the results
 *      for "under ₹50", seven other-field cards in a top ten). Splitting
 *      once means a surface that ignores `sections` shows only what was
 *      asked for.
 */
import type { LearningRecommendation } from "@/lib/db";

export const RESULT_SECTIONS = ["above_budget", "also_worth_a_look"] as const;
export type ResultSectionKey = (typeof RESULT_SECTIONS)[number];

export type ResultSections = {
  aboveBudget: LearningRecommendation[];
  alsoWorthALook: LearningRecommendation[];
};

export const SECTION_HEADING: Record<ResultSectionKey, string> = {
  above_budget: "Just above your budget",
  also_worth_a_look: "Also worth a look",
};

export const SECTION_NOTE: Record<ResultSectionKey, string> = {
  above_budget: "These cost more than you said. They are not in your results.",
  also_worth_a_look: "Outside your field. Shown apart so your results stay on what you asked for.",
};

export function sectionOf(row: LearningRecommendation): ResultSectionKey | null {
  const value = row.metadata?.section;
  return typeof value === "string" && (RESULT_SECTIONS as readonly string[]).includes(value)
    ? (value as ResultSectionKey)
    : null;
}

export function emptySections(): ResultSections {
  return { aboveBudget: [], alsoWorthALook: [] };
}

export function hasSections(sections: ResultSections | undefined): boolean {
  return Boolean(sections && (sections.aboveBudget.length > 0 || sections.alsoWorthALook.length > 0));
}

/** Pure. Order within each group is the ranker's order. */
export function splitSections(rows: LearningRecommendation[]): { main: LearningRecommendation[]; sections: ResultSections } {
  const main: LearningRecommendation[] = [];
  const sections = emptySections();
  for (const row of rows) {
    const section = sectionOf(row);
    if (section === "above_budget") sections.aboveBudget.push(row);
    else if (section === "also_worth_a_look") sections.alsoWorthALook.push(row);
    else main.push(row);
  }
  return { main, sections };
}

/** A row promoted into the main results must not also be shown in a section. */
export function withoutMain(sections: ResultSections, main: LearningRecommendation[]): ResultSections {
  const key = (row: LearningRecommendation) => `${row.kind}:${row.entityId}`;
  const present = new Set(main.map(key));
  return {
    aboveBudget: sections.aboveBudget.filter((row) => !present.has(key(row))),
    alsoWorthALook: sections.alsoWorthALook.filter((row) => !present.has(key(row))),
  };
}

/**
 * The exploration cap as SQL applies it in 249, for the mock driver and for
 * tests. `ordered` is the ranker's order; `inField` says which rows are in
 * the learner's field.
 *
 *   - at most `pct`% of the main list is out of field, in EVERY prefix;
 *   - with a sparse field the main list is shorter, never padded;
 *   - the next out-of-field rows (at least 3, up to a page) are extras.
 *
 * `pct` 0 means no exploration (and no extras); 100 means no cap.
 */
export function capExploration<T>(
  ordered: readonly T[],
  inField: (row: T) => boolean,
  pct: number,
  pageSize: number,
): { main: T[]; extras: T[] } {
  if (pct >= 100) return { main: [...ordered], extras: [] };
  const ins = ordered.filter(inField);
  const outs = ordered.filter((row) => !inField(row));
  const allowed = pct <= 0 ? 0 : Math.floor((ins.length * pct) / (100 - pct));
  const keptOuts = outs.slice(0, allowed);
  const positioned = [
    ...ins.map((row, i) => ({ row, pos: (i + 1) / (100 - pct), out: 0, rank: ordered.indexOf(row) })),
    ...keptOuts.map((row, i) => ({ row, pos: (i + 1) / pct, out: 1, rank: ordered.indexOf(row) })),
  ].sort((a, b) => a.pos - b.pos || a.out - b.out || a.rank - b.rank);
  const extrasWanted = pct <= 0 ? 0 : Math.max(3, pageSize - Math.min(pageSize, positioned.length));
  return { main: positioned.map((p) => p.row), extras: outs.slice(allowed, allowed + extrasWanted) };
}
