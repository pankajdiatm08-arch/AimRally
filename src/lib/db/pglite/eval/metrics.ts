/**
 * Pure ranking metrics for the recommendation evaluation. No database here.
 *
 * Gains: highly relevant 3, relevant 1, everything else 0. An item the gold
 * set does not mention takes the case's `rest` label (default irrelevant):
 * gold sets are written as "these are relevant, everything else is not",
 * which is the honest reading of a specific query.
 */

export type Label = "high" | "rel" | "irr" | "mna" | "unjudged";
export type Verdict = "PASS" | "FAIL" | "PARTIAL" | "NA";

export interface Gold {
  high: Set<string>;
  rel: Set<string>;
  irr: Set<string>;
  mna: Set<string>;
  rest: "irr" | "unjudged";
}

export interface Ranked {
  key: string;
  kind: string;
  title: string;
  score: number | null;
  label: Label;
}

export interface Fidelity {
  checked: number;
  ok: number;
  wrong: number;
  unverifiable: number;
  rate: number | null;
}

export interface Metrics {
  returned: number;
  p5: number | null;
  ndcg10: number | null;
  irrelevance5: number | null;
  irrelevantShown5: number;
  recall10: number | null;
  violations: number;
  violationKeys: string[];
  exactDuplicates: number;
  sameTitleRepeats: number;
  tiesTop5: number;
  relevantInTop10: number;
  highInTop10: number;
  fidelity: Fidelity;
}

export function labelOf(key: string, gold: Gold): Label {
  if (gold.mna.has(key)) return "mna";
  if (gold.high.has(key)) return "high";
  if (gold.rel.has(key)) return "rel";
  if (gold.irr.has(key)) return "irr";
  return gold.rest;
}

const gain = (l: Label): number => (l === "high" ? 3 : l === "rel" ? 1 : 0);
const isRelevant = (l: Label): boolean => l === "high" || l === "rel";

function dcg(gains: number[]): number {
  return gains.slice(0, 10).reduce((sum, g, i) => sum + (Math.pow(2, g) - 1) / Math.log2(i + 2), 0);
}

export function normalisedTitle(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/**
 * `premiumSlots` narrows a CASE's must-not-appear list to the first N
 * positions (case 49: sold-out may exist further down, never on top).
 * `globalKeys` — private, unlisted and dormant items — always count across
 * the whole top 10.
 */
export function computeMetrics(
  items: Ranked[], gold: Gold, fidelity: Fidelity, premiumSlots = 10, globalKeys: Set<string> = new Set(),
): Metrics {
  const top5 = items.slice(0, 5);
  const top10 = items.slice(0, 10);
  const relevantKeys = new Set([...gold.high, ...gold.rel].filter((k) => !gold.mna.has(k)));
  const idealGains = [
    ...[...gold.high].filter((k) => !gold.mna.has(k)).map(() => 3),
    ...[...gold.rel].filter((k) => !gold.mna.has(k) && !gold.high.has(k)).map(() => 1),
  ].sort((a, b) => b - a);
  const idcg = dcg(idealGains);

  const seen = new Set<string>();
  let exactDuplicates = 0;
  for (const it of top10) {
    const id = `${it.kind}:${it.key}`;
    if (seen.has(id)) exactDuplicates += 1;
    seen.add(id);
  }
  const titles = new Set<string>();
  let sameTitleRepeats = 0;
  for (const it of top10) {
    const t = `${it.kind}:${normalisedTitle(it.title)}`;
    if (titles.has(t)) sameTitleRepeats += 1;
    titles.add(t);
  }
  let tiesTop5 = 0;
  for (let i = 0; i + 1 < Math.min(5, items.length); i += 1) {
    const a = items[i];
    const b = items[i + 1];
    if (a && b && a.score !== null && a.score === b.score) tiesTop5 += 1;
  }

  const violationKeys = top10
    .filter((it, i) => it.label === "mna" && (globalKeys.has(it.key) || i < premiumSlots))
    .map((it) => it.key);
  const foundRelevant = new Set(top10.filter((it) => isRelevant(it.label)).map((it) => it.key));

  return {
    returned: items.length,
    p5: relevantKeys.size === 0 ? null : top5.filter((it) => isRelevant(it.label)).length / 5,
    ndcg10: idcg === 0 ? null : dcg(top10.map((it) => gain(it.label))) / idcg,
    irrelevance5: top5.length === 0 ? null : top5.filter((it) => it.label === "irr" || it.label === "mna").length / top5.length,
    irrelevantShown5: top5.filter((it) => it.label === "irr" || it.label === "mna").length,
    recall10: relevantKeys.size === 0 ? null : foundRelevant.size / Math.min(10, relevantKeys.size),
    violations: violationKeys.length,
    violationKeys,
    exactDuplicates,
    sameTitleRepeats,
    tiesTop5,
    relevantInTop10: foundRelevant.size,
    highInTop10: top10.filter((it) => it.label === "high").length,
    fidelity,
  };
}

export interface Judgement {
  verdict: Verdict;
  rationale: string;
  byAbsence?: boolean;
}

/**
 * The default bar, fixed before any run:
 *  - FAIL   any must-not-appear item shown, or nothing relevant in the top 10
 *           while relevant supply exists.
 *  - PASS   no violation, NDCG@10 >= 0.75 and P@5 >= min(0.6, 0.75 x the best
 *           P@5 the gold set allows).
 *  - PARTIAL otherwise.
 *  - A query with NO relevant supply passes only if nothing irrelevant is shown.
 */
export function defaultJudge(m: Metrics, gold: Gold): Judgement {
  const relevantCount = new Set([...gold.high, ...gold.rel].filter((k) => !gold.mna.has(k))).size;
  if (m.violations > 0) {
    return { verdict: "FAIL", rationale: `${m.violations} must-not-appear item(s) shown: ${m.violationKeys.join(", ")}` };
  }
  if (relevantCount === 0) {
    return m.returned === 0
      ? { verdict: "PASS", rationale: "No relevant supply exists and nothing was shown." }
      : { verdict: "FAIL", rationale: `No relevant supply exists, yet ${m.returned} filler item(s) were shown.` };
  }
  if (m.relevantInTop10 === 0) {
    return { verdict: "FAIL", rationale: `None of the ${relevantCount} relevant item(s) reached the top 10.` };
  }
  const idealP5 = Math.min(5, relevantCount) / 5;
  const p5Bar = Math.min(0.6, idealP5 * 0.75);
  const ndcg = m.ndcg10 ?? 0;
  const p5 = m.p5 ?? 0;
  if (ndcg >= 0.75 && p5 >= p5Bar - 1e-9) {
    return { verdict: "PASS", rationale: `NDCG@10 ${ndcg.toFixed(2)} >= 0.75 and P@5 ${p5.toFixed(2)} >= ${p5Bar.toFixed(2)}; no violations.` };
  }
  return { verdict: "PARTIAL", rationale: `No violations, but NDCG@10 ${ndcg.toFixed(2)} / P@5 ${p5.toFixed(2)} below the bar (0.75 / ${p5Bar.toFixed(2)}).` };
}

export function rankOf(items: { key: string }[], key: string): number | null {
  const i = items.findIndex((it) => it.key === key);
  return i < 0 ? null : i + 1;
}

export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx] ?? null;
}

export function mean(values: (number | null)[]): number | null {
  const v = values.filter((x): x is number => x !== null && Number.isFinite(x));
  return v.length === 0 ? null : v.reduce((a, b) => a + b, 0) / v.length;
}
