/**
 * Before/after comparison for the recommendation evaluation. Reads the
 * BEFORE results.json written by an earlier run and the AFTER report just
 * produced, and writes a markdown table the owner can read side by side with
 * the two screenshot folders.
 *
 * The first thing it checks is the owner's binding rule: with the
 * personalization flags off, nothing may change. Every CLASSIC result of every
 * case is compared item by item — key, score and the exact reason strings.
 */
import { readFileSync, writeFileSync } from "node:fs";
import type { CaseOut, EvalReport, ItemOut, ModeOut, ModeSummary } from "./harness";

type Loose<T> = { [K in keyof T]?: T[K] };

const f2 = (n: number | null | undefined): string => (n === null || n === undefined ? "–" : n.toFixed(2));
const sig = (items: ItemOut[] | undefined): string =>
  JSON.stringify((items ?? []).map((it) => [it.key, it.score, it.reasons.map((r) => r.text)]));

function platformForbidden(m: ModeSummary | Loose<ModeSummary>, cases: CaseOut[], mode: "classic" | "hyper"): number {
  if (typeof m.platformForbidden === "number") return m.platformForbidden;
  const global = new Set(["PY_ROSTER", "PY_UNLISTED", "POOL_BPSC_ROSTER", "GYM_FITNESS", "M_RAVI"]);
  return cases.reduce((s, c) => {
    const mo = c.modes[mode];
    return mo && mo.verdict !== "NA" ? s + mo.items.filter((it) => global.has(it.key)).length : s;
  }, 0);
}

function verdictOf(m: ModeOut | null | undefined): string {
  if (!m) return "–";
  return m.verdict === "PASS" && m.byAbsence ? "PASS (absence)" : m.verdict;
}

export function writeCompare(beforePath: string, after: EvalReport, outPath: string): { classicIdentical: number; classicCompared: number; diffs: string[] } {
  const before = JSON.parse(readFileSync(beforePath, "utf8")) as EvalReport;
  const byId = new Map(before.cases.map((c) => [c.id, c]));

  // ── 1. The classic path must be byte-identical ───────────────────────
  const diffs: string[] = [];
  let classicCompared = 0;
  let classicIdentical = 0;
  for (const a of after.cases) {
    const b = byId.get(a.id);
    if (!b || !a.modes.classic || !b.modes.classic) continue;
    classicCompared += 1;
    const same = sig(a.modes.classic.items) === sig(b.modes.classic.items)
      && sig(a.modes.classic.before?.items) === sig(b.modes.classic.before?.items)
      && a.modes.classic.verdict === b.modes.classic.verdict;
    if (same) classicIdentical += 1;
    else diffs.push(`#${a.id} ${a.title}: classic ${b.modes.classic.verdict} → ${a.modes.classic.verdict}`);
  }

  // ── 2. Summary numbers ───────────────────────────────────────────────
  const bs = before.summary;
  const as = after.summary;
  const bTone = bs.toneOff as Loose<EvalReport["summary"]["toneOff"]>;
  const aTone = as.toneOff as Loose<EvalReport["summary"]["toneOff"]>;
  const row = (label: string, cells: string[]) => `| ${label} | ${cells.join(" | ")} |`;
  const cols = ["BEFORE classic", "BEFORE hyper", "AFTER classic", "AFTER hyper (tone ON)", "AFTER hyper cohort (tone OFF)"];
  const counts = (s: ModeSummary) => `${s.pass} / ${s.partial} / ${s.fail} / ${s.na}`;
  // BEFORE tone-off ranking metrics: the BEFORE tone-off probe returned the
  // identical ranking in every graded case, so its ranking metrics ARE the
  // BEFORE hyper ones; only its false-reason count differs.
  const lines: string[] = [
    "# Recommendation evaluation — BEFORE vs AFTER migration 230",
    "",
    `- BEFORE: \`${beforePath.replace(/\\/g, "/")}\` — generated ${before.generatedAt}, ${before.environment.migrationsApplied} migrations (last ${before.environment.lastMigration}).`,
    `- AFTER: generated ${after.generatedAt}, ${after.environment.migrationsApplied} migrations (last ${after.environment.lastMigration}).`,
    "- Same 60 cases, same catalogue, same personas, **gold labels unchanged**. HYPER = hyper-personal + intent tone + behaviour signals at rollout `all`, learner audience on; the AFTER run also turns on the hyper flag's *mentor* audience, which 230's partner-feed fix is gated on (no function read that audience before 230, so BEFORE is unaffected).",
    "- Screenshots: `screenshots/new-features/recommendation-eval-before/` and `screenshots/new-features/recommendation-eval-after/` (file names carry the HYPER verdict).",
    "",
    "## 1. The classic path did not change",
    "",
    `CLASSIC results identical (every item's key, score and reason strings, the before-event lists, and the verdict): **${classicIdentical} of ${classicCompared} cases**.`,
    diffs.length ? `Differences:\n${diffs.map((d) => `- ${d}`).join("\n")}` : "No differences.",
    "",
    "## 2. Verdicts and accuracy",
    "",
    `| | ${cols.join(" | ")} |`,
    `|---|${cols.map(() => "---").join("|")}|`,
    row("PASS / PARTIAL / FAIL / NA", [counts(bs.classic), counts(bs.hyper), counts(as.classic), counts(as.hyper), "—"]),
    row("of which PASS by absence", [String(bs.classic.passByAbsence), String(bs.hyper.passByAbsence), String(as.classic.passByAbsence), String(as.hyper.passByAbsence), "—"]),
    row("mean P@5", [f2(bs.classic.meanP5), f2(bs.hyper.meanP5), f2(as.classic.meanP5), f2(as.hyper.meanP5), f2(aTone.meanP5)]),
    row("mean NDCG@10", [f2(bs.classic.meanNdcg10), f2(bs.hyper.meanNdcg10), f2(as.classic.meanNdcg10), f2(as.hyper.meanNdcg10), f2(aTone.meanNdcg10)]),
    row("mean irrelevant share of top 5", [f2(bs.classic.meanIrrelevance5), f2(bs.hyper.meanIrrelevance5), f2(as.classic.meanIrrelevance5), f2(as.hyper.meanIrrelevance5), f2(aTone.meanIrrelevance5)]),
    row("mean Recall@10", [f2(bs.classic.meanRecall10), f2(bs.hyper.meanRecall10), f2(as.classic.meanRecall10), f2(as.hyper.meanRecall10), f2(aTone.meanRecall10)]),
    row("case must-not-appear shown (violations)", [`${bs.classic.violations} in ${bs.classic.casesWithViolations} cases`, `${bs.hyper.violations} in ${bs.hyper.casesWithViolations} cases`,
      `${as.classic.violations} in ${as.classic.casesWithViolations} cases`, `${as.hyper.violations} in ${as.hyper.casesWithViolations} cases`, String(aTone.violations ?? "–")]),
    row("…of which platform-forbidden (private / unlisted / dormant)", [String(platformForbidden(bs.classic, before.cases, "classic")), String(platformForbidden(bs.hyper, before.cases, "hyper")),
      String(platformForbidden(as.classic, after.cases, "classic")), String(platformForbidden(as.hyper, after.cases, "hyper")), "—"]),
    row("false explanations (graded cases)", [String(bs.classic.fidelityWrong), String(bs.hyper.fidelityWrong), String(as.classic.fidelityWrong), String(as.hyper.fidelityWrong), String(aTone.falseReasonsAllCases ?? "–")]),
    row("SQL latency p50 / p95 (ms, in-process PGlite)", [`${f2(bs.classic.latencyP50)} / ${f2(bs.classic.latencyP95)}`, `${f2(bs.hyper.latencyP50)} / ${f2(bs.hyper.latencyP95)}`,
      `${f2(as.classic.latencyP50)} / ${f2(as.classic.latencyP95)}`, `${f2(as.hyper.latencyP50)} / ${f2(as.hyper.latencyP95)}`, "—"]),
    "",
    "**Latency, read with care.** The rows above come from separate runs on a shared machine (other agents' test suites ran concurrently), so cross-run differences are partly load — the CLASSIC code path is byte-identical yet its numbers moved. A controlled one-off comparison (one PGlite session, same data, the pre-230 hyper / strict / explore bodies recreated from the live definitions dumped before 230 and timed side by side with the new ones, median of 6) measured: automatic shelf ≈ 26–30 ms → 58–60 ms (≈2×, mostly the extra base pages that removed the empty feeds); hyper explicit search ≈ 19 ms → 29–34 ms (≈1.6×); for reference the classic explore for a learner with a field took ≈ 41 ms in the same session. In-process WASM Postgres, so absolute numbers are not production latency.",
    "",
    `BEFORE hyper with tone OFF: identical ranking in ${bTone.identicalRanking ?? "?"} of ${bTone.cases ?? "?"} graded search/automatic cases, so its ranking metrics equal BEFORE hyper's; false explanations ${bTone.falseReasonsToneOn ?? "?"} → ${bTone.falseReasonsToneOff ?? "?"} on those cases.`,
    `AFTER hyper with tone OFF: identical ranking in ${aTone.identicalRanking ?? "?"} of ${aTone.cases ?? "?"}; false explanations ${aTone.falseReasonsToneOn ?? "?"} → ${aTone.falseReasonsToneOff ?? "?"} on those cases.`,
    "",
    "**Two \"forbidden\" counts, defined:** *case must-not-appear shown* counts every item a case's gold set forbids (wrong field, an attended or own class, a dismissed item, sold-out in the top 3, …) that reached a graded case's top 10 — the BEFORE figure \"20 in 11 cases\" for hyper is this. *Platform-forbidden* is the subset no one may ever see — private, unlisted or dormant-track items — the BEFORE figure \"2 per mode\" is this (a dormant gym partner on a \"bpsc\" search).",
    "",
    "## 3. The owner's gates",
    "",
    "| Gate | AFTER hyper (tone ON) | AFTER hyper cohort (tone OFF) |",
    "|---|---|---|",
    gate("mean P@5 ≥ 0.75", as.hyper.meanP5, aTone.meanP5 ?? null, (v) => v >= 0.75),
    gate("mean NDCG@10 ≥ 0.70", as.hyper.meanNdcg10, aTone.meanNdcg10 ?? null, (v) => v >= 0.7),
    gate("mean irrelevant share of top 5 ≤ 0.15", as.hyper.meanIrrelevance5, aTone.meanIrrelevance5 ?? null, (v) => v <= 0.15),
    gate("case must-not-appear shown = 0", as.hyper.violations, aTone.violations ?? null, (v) => v === 0, 0),
    gate("platform-forbidden shown = 0", platformForbidden(as.hyper, after.cases, "hyper"), null, (v) => v === 0, 0),
    gate("false explanations = 0", as.hyper.fidelityWrong, aTone.falseReasonsAllCases ?? null, (v) => v === 0, 0),
    `| empty automatic feed for a recognised field ≈ 0 | ${emptyFeed(after)} | ${emptyFeed(after)} |`,
    "",
    `Automatic-feed coverage per persona (cards returned, HYPER) — BEFORE: ${coverage(before)}; AFTER: ${coverage(after)}.`,
    "",
    "## 4. Per-case HYPER verdicts that changed",
    "",
    "| # | Case | BEFORE hyper | AFTER hyper | AFTER rationale |",
    "|---|---|---|---|---|",
    ...after.cases
      .filter((a) => verdictOf(byId.get(a.id)?.modes.hyper) !== verdictOf(a.modes.hyper))
      .map((a) => `| ${a.id} | ${a.title} | ${verdictOf(byId.get(a.id)?.modes.hyper)} | ${verdictOf(a.modes.hyper)} | ${(a.modes.hyper?.rationale ?? "").replace(/\|/g, "/")} |`),
    "",
    "## 5. Every case, HYPER verdict before → after",
    "",
    "| # | Case | BEFORE classic | BEFORE hyper | AFTER classic | AFTER hyper | AFTER P@5 / NDCG@10 (hyper) |",
    "|---|---|---|---|---|---|---|",
    ...after.cases.map((a) => {
      const b = byId.get(a.id);
      return `| ${a.id} | ${a.title} | ${verdictOf(b?.modes.classic)} | ${verdictOf(b?.modes.hyper)} | ${verdictOf(a.modes.classic)} | ${verdictOf(a.modes.hyper)} | ${f2(a.modes.hyper?.metrics.p5)} / ${f2(a.modes.hyper?.metrics.ndcg10)} |`;
    }),
    "",
  ];
  writeFileSync(outPath, lines.join("\n"), "utf8");
  return { classicIdentical, classicCompared, diffs };
}

// ════════════════════════════════════════════════════════════════════════
//  Round 2: BEFORE (pre-230) → AFTER (230) → AFTER2 (231)
// ════════════════════════════════════════════════════════════════════════

const VERIFIED_CLAIM = "their verified profile matches your words";
const TRUTHFUL = new Set(["matches the Learning Partner's name", "matches the Learning Partner's description", "matches the Learning Partner's profile"]);

/**
 * The owner's rule for 231's classic exceptions: CLASSIC may differ from the
 * previous run ONLY by (7) the dormant-track partner's absence (later rows move
 * up one place and the next row fills the last slot) and (8) the "verified"
 * reason being replaced by a truthful one. Anything else is reported as OTHER.
 */
function classicDiff(a: ItemOut[], b: ItemOut[], dormant: Set<string>): { removed: string[]; backfill: string[]; swaps: string[]; other: string[] } {
  const removed = a.filter((it) => dormant.has(it.key)).map((it) => it.key);
  const kept = a.filter((it) => !dormant.has(it.key));
  const other: string[] = [];
  const swaps: string[] = [];
  kept.forEach((x, i) => {
    const y = b[i];
    if (!y) { other.push(`${x.key} (was #${x.rank}) is missing`); return; }
    if (x.key !== y.key) { other.push(`#${i + 1}: expected ${x.key}, got ${y.key}`); return; }
    if (x.score !== y.score) other.push(`${x.key}: score ${x.score} → ${y.score}`);
    const rx = x.reasons.map((r) => r.text);
    const ry = y.reasons.map((r) => r.text);
    if (rx.length !== ry.length) { other.push(`${x.key}: ${rx.length} → ${ry.length} reasons`); return; }
    rx.forEach((t, k) => {
      const u = ry[k] ?? "";
      if (t === u) return;
      if (t === VERIFIED_CLAIM && TRUTHFUL.has(u)) swaps.push(`${x.key} → "${u}"`);
      else other.push(`${x.key}: reason "${t}" → "${u}"`);
    });
  });
  const backfill = b.slice(kept.length).map((it) => it.key);
  if (backfill.length > removed.length) other.push(`unexpected extra rows: ${backfill.join(", ")}`);
  if (backfill.some((k) => dormant.has(k))) other.push("a dormant-track partner filled a slot");
  return { removed, backfill, swaps, other };
}

/** Best P@5 a perfect ranking could reach for a case: relevant items that exist, capped at 5. */
function p5Ceiling(c: CaseOut): number {
  return Math.min(5, c.gold.high.length + c.gold.rel.length) / 5;
}

export function writeCompareRound2(beforePath: string, afterPath: string, after2: EvalReport, outPath: string, dormantKeys: string[]):
  { classicCompared: number; classicIdentical: number; classicExplained: number; classicOther: string[] } {
  const before = JSON.parse(readFileSync(beforePath, "utf8")) as EvalReport;
  const after = JSON.parse(readFileSync(afterPath, "utf8")) as EvalReport;
  const bId = new Map(before.cases.map((c) => [c.id, c]));
  const aId = new Map(after.cases.map((c) => [c.id, c]));
  const dormant = new Set(dormantKeys);

  // ── 1. CLASSIC: before → after must be identical (230's rule) ─────────
  let c01 = 0;
  let c01same = 0;
  for (const a of after.cases) {
    const b = bId.get(a.id);
    if (!b?.modes.classic || !a.modes.classic) continue;
    c01 += 1;
    if (sig(a.modes.classic.items) === sig(b.modes.classic.items) && sig(a.modes.classic.before?.items) === sig(b.modes.classic.before?.items)) c01same += 1;
  }

  // ── 2. CLASSIC: after → after2 may differ only by (7) and (8) ──────────
  type Row = { id: number; title: string; verdict: string; removed: string[]; backfill: string[]; swaps: string[]; other: string[] };
  const rows: Row[] = [];
  let classicCompared = 0;
  let classicIdentical = 0;
  for (const a2 of after2.cases) {
    const a = aId.get(a2.id);
    if (!a?.modes.classic || !a2.modes.classic) continue;
    classicCompared += 1;
    const top = classicDiff(a.modes.classic.items, a2.modes.classic.items, dormant);
    const ev = classicDiff(a.modes.classic.before?.items ?? [], a2.modes.classic.before?.items ?? [], dormant);
    const r: Row = {
      id: a2.id, title: a2.title, verdict: `${verdictOf(a.modes.classic)} → ${verdictOf(a2.modes.classic)}`,
      removed: [...top.removed, ...ev.removed.map((k) => `${k} (before-event list)`)],
      backfill: [...top.backfill, ...ev.backfill.map((k) => `${k} (before-event list)`)],
      swaps: [...top.swaps, ...ev.swaps.map((s) => `${s} (before-event list)`)],
      other: [...top.other, ...ev.other.map((s) => `${s} (before-event list)`)],
    };
    if (r.removed.length === 0 && r.backfill.length === 0 && r.swaps.length === 0 && r.other.length === 0) classicIdentical += 1;
    else rows.push(r);
  }
  const classicOther = rows.flatMap((r) => r.other.map((o) => `#${r.id}: ${o}`));
  const classicExplained = rows.filter((r) => r.other.length === 0).length;

  // The base-level proof the harness recorded per classic search case.
  type Proof = { oldRows: number; newRows: number; removed: string[]; backfill: string[]; reasonSwaps: string[]; otherDiffs: string[] };
  const proofs = after2.cases
    .map((c) => ({ c, p: c.modes.classic?.extra.classicBaseProof as Proof | undefined }))
    .filter((x): x is { c: CaseOut; p: Proof } => x.p !== undefined);
  const proofClean = proofs.filter((x) => x.p.otherDiffs.length === 0).length;

  // ── 3. Tables ─────────────────────────────────────────────────────────
  const s0 = before.summary;
  const s1 = after.summary;
  const s2 = after2.summary;
  const t1 = s1.toneOff as Loose<EvalReport["summary"]["toneOff"]>;
  const t2 = s2.toneOff as Loose<EvalReport["summary"]["toneOff"]>;
  const counts = (s: ModeSummary) => `${s.pass} / ${s.partial} / ${s.fail} / ${s.na}`;
  const row = (label: string, cells: string[]) => `| ${label} | ${cells.join(" | ")} |`;
  const cols = ["BEFORE classic", "BEFORE hyper", "AFTER classic", "AFTER hyper", "AFTER2 classic", "AFTER2 hyper (tone ON)", "AFTER2 hyper cohort (tone OFF)"];
  const comparable = new Set(s2.comparableCases);
  const ceiling = after2.cases.filter((c) => comparable.has(c.id)).map(p5Ceiling);
  const meanCeiling = ceiling.length ? ceiling.reduce((x, y) => x + y, 0) / ceiling.length : null;
  const underFour = after2.cases.filter((c) => comparable.has(c.id) && p5Ceiling(c) < 0.8).map((c) => `#${c.id}`);
  const focusCases = [28, 59, 51, 54, 5, 10, 58];
  const verdictsLine = (id: number) => {
    const b0 = bId.get(id);
    const b1 = aId.get(id);
    const b2 = after2.cases.find((c) => c.id === id);
    return `| ${id} | ${b2?.title ?? ""} | ${verdictOf(b0?.modes.hyper)} | ${verdictOf(b1?.modes.hyper)} | ${verdictOf(b2?.modes.hyper)} | ${(b2?.modes.hyper?.rationale ?? "").replace(/\|/g, "/")} |`;
  };

  const lines: string[] = [
    "# Recommendation evaluation — BEFORE → AFTER (230) → AFTER2 (231)",
    "",
    "> Internal test report — not part of the product.",
    "",
    `- BEFORE (pre-230): \`${beforePath.replace(/\\/g, "/")}\` — ${before.environment.migrationsApplied} migrations (last ${before.environment.lastMigration}), generated ${before.generatedAt}.`,
    `- AFTER (230): \`${afterPath.replace(/\\/g, "/")}\` — ${after.environment.migrationsApplied} migrations (last ${after.environment.lastMigration}), generated ${after.generatedAt}.`,
    `- AFTER2 (231): generated ${after2.generatedAt}, ${after2.environment.migrationsApplied} migrations (last ${after2.environment.lastMigration}).`,
    "- Same 60 cases, catalogue and personas; **gold labels unchanged** (frozen before the first run). Screenshots: `screenshots/new-features/recommendation-eval-{before,after,after2}/`.",
    "- AFTER2 adds checker rules for the reason strings 231 introduces (listed under *Harness corrections* in the AFTER2 report); no existing rule was relaxed for existing strings, and no gold label moved.",
    "",
    "## 1. The classic path",
    "",
    `**BEFORE → AFTER (230): identical in ${c01same} of ${c01} cases** (every item's key, score and reason strings), as 230 required.`,
    "",
    `**AFTER → AFTER2 (231): ${classicIdentical} of ${classicCompared} cases identical; the other ${rows.length} differ ONLY by the two owner-approved exceptions in ${classicExplained} of ${rows.length}; other differences: ${classicOther.length}.**`,
    "",
    "Rule applied to every classic list (each case's top 10, and the before-event list where a case has one): remove the dormant-track partner(s) from the AFTER list; what remains must be the first rows of the AFTER2 list — same keys, same order, same scores — with reasons identical except `their verified profile matches your words` → a truthful partner reason. Rows after them are the backfill (the next row of the same ordering moving up into the freed slot).",
    "",
    "| # | Case | classic verdict | (7) dormant partner removed | backfill into the freed slot | (8) reason text replaced | other differences |",
    "|---|---|---|---|---|---|---|",
    ...rows.map((r) => `| ${r.id} | ${r.title} | ${r.verdict} | ${r.removed.join(", ") || "—"} | ${r.backfill.join(", ") || "—"} | ${r.swaps.length ? r.swaps.join("; ") : "—"} | ${r.other.join("; ") || "none"} |`),
    "",
    `**Base-level proof, row by row** (recorded by the harness for each classic search case, as that case's persona): 231 keeps the pre-231 base body as the internal reference \`recommend_learning_feed_pre231\`; the edited base returned the reference's rows, in the reference's order, with the reference's scores — dormant-only partners removed, reasons identical except the (8) replacement — in **${proofClean} of ${proofs.length}** search cases (30 rows each).`,
    ...proofs.filter((x) => x.p.removed.length > 0 || x.p.otherDiffs.length > 0)
      .map((x) => `- #${x.c.id} ("${x.c.input.q ?? ""}"): removed ${x.p.removed.join(", ") || "none"}; backfill ${x.p.backfill.join(", ") || "none"}; ${x.p.reasonSwaps.length} reason replacement(s); other differences: ${x.p.otherDiffs.join("; ") || "none"}.`),
    "",
    "Classic changes in numbers:",
    "",
    "| | AFTER classic | AFTER2 classic |",
    "|---|---|---|",
    row("PASS / PARTIAL / FAIL / NA", [counts(s1.classic), counts(s2.classic)]),
    row("platform-forbidden shown", [String(s1.classic.platformForbidden ?? "–"), String(s2.classic.platformForbidden ?? "–")]),
    row("false explanations (graded cases)", [String(s1.classic.fidelityWrong), String(s2.classic.fidelityWrong)]),
    row("mean P@5 / NDCG@10", [`${f2(s1.classic.meanP5)} / ${f2(s1.classic.meanNdcg10)}`, `${f2(s2.classic.meanP5)} / ${f2(s2.classic.meanNdcg10)}`]),
    "",
    "## 2. Verdicts and accuracy",
    "",
    `| | ${cols.join(" | ")} |`,
    `|---|${cols.map(() => "---").join("|")}|`,
    row("PASS / PARTIAL / FAIL / NA", [counts(s0.classic), counts(s0.hyper), counts(s1.classic), counts(s1.hyper), counts(s2.classic), counts(s2.hyper), "—"]),
    row("mean P@5", [f2(s0.classic.meanP5), f2(s0.hyper.meanP5), f2(s1.classic.meanP5), f2(s1.hyper.meanP5), f2(s2.classic.meanP5), f2(s2.hyper.meanP5), f2(t2.meanP5)]),
    row("mean NDCG@10", [f2(s0.classic.meanNdcg10), f2(s0.hyper.meanNdcg10), f2(s1.classic.meanNdcg10), f2(s1.hyper.meanNdcg10), f2(s2.classic.meanNdcg10), f2(s2.hyper.meanNdcg10), f2(t2.meanNdcg10)]),
    row("mean irrelevant share of top 5", [f2(s0.classic.meanIrrelevance5), f2(s0.hyper.meanIrrelevance5), f2(s1.classic.meanIrrelevance5), f2(s1.hyper.meanIrrelevance5), f2(s2.classic.meanIrrelevance5), f2(s2.hyper.meanIrrelevance5), f2(t2.meanIrrelevance5)]),
    row("mean Recall@10", [f2(s0.classic.meanRecall10), f2(s0.hyper.meanRecall10), f2(s1.classic.meanRecall10), f2(s1.hyper.meanRecall10), f2(s2.classic.meanRecall10), f2(s2.hyper.meanRecall10), f2(t2.meanRecall10)]),
    row("case must-not-appear shown", [String(s0.classic.violations), String(s0.hyper.violations), String(s1.classic.violations), String(s1.hyper.violations), String(s2.classic.violations), String(s2.hyper.violations), String(t2.violations ?? "–")]),
    row("…of which platform-forbidden", [String(platformForbidden(s0.classic, before.cases, "classic")), String(platformForbidden(s0.hyper, before.cases, "hyper")),
      String(platformForbidden(s1.classic, after.cases, "classic")), String(platformForbidden(s1.hyper, after.cases, "hyper")),
      String(platformForbidden(s2.classic, after2.cases, "classic")), String(platformForbidden(s2.hyper, after2.cases, "hyper")), "—"]),
    row("false explanations", [String(s0.classic.fidelityWrong), String(s0.hyper.fidelityWrong), String(s1.classic.fidelityWrong), String(s1.hyper.fidelityWrong), String(s2.classic.fidelityWrong), String(s2.hyper.fidelityWrong), String(t2.falseReasonsAllCases ?? "–")]),
    row("reasons with no checkable claim", [String(s0.classic.fidelityUnverifiable), String(s0.hyper.fidelityUnverifiable), String(s1.classic.fidelityUnverifiable), String(s1.hyper.fidelityUnverifiable), String(s2.classic.fidelityUnverifiable), String(s2.hyper.fidelityUnverifiable), "—"]),
    row("SQL latency p50 / p95 (ms)", [`${f2(s0.classic.latencyP50)} / ${f2(s0.classic.latencyP95)}`, `${f2(s0.hyper.latencyP50)} / ${f2(s0.hyper.latencyP95)}`,
      `${f2(s1.classic.latencyP50)} / ${f2(s1.classic.latencyP95)}`, `${f2(s1.hyper.latencyP50)} / ${f2(s1.hyper.latencyP95)}`,
      `${f2(s2.classic.latencyP50)} / ${f2(s2.classic.latencyP95)}`, `${f2(s2.hyper.latencyP50)} / ${f2(s2.hyper.latencyP95)}`, "—"]),
    "",
    "Latency comes from separate runs on a shared machine (other agents' suites ran concurrently), so cross-run differences are partly load. A misspelled query costs the most: it is also read one corrected word at a time (one extra base call per word).",
    "",
    "## 3. The owner's gates (HYPER)",
    "",
    "| Gate | AFTER hyper | AFTER2 hyper (tone ON) | AFTER2 hyper cohort (tone OFF) |",
    "|---|---|---|---|",
    gate3("mean P@5 ≥ 0.75", s1.hyper.meanP5, s2.hyper.meanP5, t2.meanP5 ?? null, (v) => v >= 0.75),
    gate3("mean NDCG@10 ≥ 0.70", s1.hyper.meanNdcg10, s2.hyper.meanNdcg10, t2.meanNdcg10 ?? null, (v) => v >= 0.7),
    gate3("mean irrelevant share of top 5 ≤ 0.15", s1.hyper.meanIrrelevance5, s2.hyper.meanIrrelevance5, t2.meanIrrelevance5 ?? null, (v) => v <= 0.15),
    gate3("case must-not-appear shown = 0", s1.hyper.violations, s2.hyper.violations, t2.violations ?? null, (v) => v === 0, 0),
    gate3("platform-forbidden shown = 0", platformForbidden(s1.hyper, after.cases, "hyper"), platformForbidden(s2.hyper, after2.cases, "hyper"), null, (v) => v === 0, 0),
    gate3("false explanations = 0", s1.hyper.fidelityWrong, s2.hyper.fidelityWrong, t2.falseReasonsAllCases ?? null, (v) => v === 0, 0),
    `| empty automatic feed for a recognised field ≈ 0 | ${emptyFeed(after)} | ${emptyFeed(after2)} | ${emptyFeed(after2)} |`,
    "",
    `**Reading the P@5 gate.** P@5 counts relevant items in the top 5, so a case whose gold set holds fewer than five relevant items cannot reach 1.0 however good the ranking. Over the same ${ceiling.length} comparable cases, the best mean P@5 any ranking could reach is **${f2(meanCeiling)}**; ${underFour.length} cases (${underFour.join(", ")}) have fewer than four relevant items. AFTER2 hyper reaches ${f2(s2.hyper.meanP5)} of that ${f2(meanCeiling)}. The irrelevant-share gate is the same story from the other side: with fewer than five relevant items, the remaining shown slots can only be filled by items the gold set calls irrelevant.`,
    "",
    `Automatic-feed coverage per persona (cards returned, HYPER) — AFTER: ${coverage(after)}; AFTER2: ${coverage(after2)}.`,
    "",
    "## 4. The round-2 priorities, case by case (HYPER verdict)",
    "",
    "| # | Case | BEFORE | AFTER | AFTER2 | AFTER2 rationale |",
    "|---|---|---|---|---|---|",
    ...focusCases.map(verdictsLine),
    "",
    "## 5. Every HYPER verdict that changed between AFTER and AFTER2",
    "",
    "| # | Case | BEFORE | AFTER | AFTER2 | AFTER2 rationale |",
    "|---|---|---|---|---|---|",
    ...after2.cases.filter((c) => verdictOf(aId.get(c.id)?.modes.hyper) !== verdictOf(c.modes.hyper)).map((c) => verdictsLine(c.id)),
    "",
    "## 6. Every case",
    "",
    "| # | Case | BEFORE classic / hyper | AFTER classic / hyper | AFTER2 classic / hyper | AFTER2 hyper P@5 / NDCG@10 |",
    "|---|---|---|---|---|---|",
    ...after2.cases.map((c) => {
      const b0 = bId.get(c.id);
      const b1 = aId.get(c.id);
      return `| ${c.id} | ${c.title} | ${verdictOf(b0?.modes.classic)} / ${verdictOf(b0?.modes.hyper)} | ${verdictOf(b1?.modes.classic)} / ${verdictOf(b1?.modes.hyper)} | ${verdictOf(c.modes.classic)} / ${verdictOf(c.modes.hyper)} | ${f2(c.modes.hyper?.metrics.p5)} / ${f2(c.modes.hyper?.metrics.ndcg10)} |`;
    }),
    "",
  ];
  writeFileSync(outPath, lines.join("\n"), "utf8");
  return { classicCompared, classicIdentical, classicExplained, classicOther };
}

function gate3(label: string, a: number | null | undefined, b: number | null | undefined, c: number | null | undefined, ok: (v: number) => boolean, digits = 2): string {
  const cell = (v: number | null | undefined) => (v === null || v === undefined ? "–" : `${digits ? v.toFixed(digits) : String(v)} — ${ok(v) ? "**met**" : "not met"}`);
  return `| ${label} | ${cell(a)} | ${cell(b)} | ${cell(c)} |`;
}

function gate(label: string, a: number | null | undefined, b: number | null | undefined, ok: (v: number) => boolean, digits = 2): string {
  const cell = (v: number | null | undefined) => (v === null || v === undefined ? "–" : `${digits ? v.toFixed(digits) : String(v)} — ${ok(v) ? "**met**" : "not met"}`);
  return `| ${label} | ${cell(a)} | ${cell(b)} |`;
}

function emptyFeed(r: EvalReport): string {
  const resolved = (r.summary.autoCoverage ?? []).filter((x) => !x.focus.startsWith("none"));
  const empty = resolved.filter((x) => x.rows === 0);
  const unresolved = (r.summary.autoCoverage ?? []).length - resolved.length;
  return `${empty.length} of ${resolved.length} learners with a recognised field get an empty feed${unresolved ? `; ${unresolved} learner(s) have no recognised field` : ""}`;
}

function coverage(r: EvalReport): string {
  return (r.summary.autoCoverage ?? []).map((x) => `${x.persona.replace(/^P_/, "")} ${x.rows}`).join(", ");
}
