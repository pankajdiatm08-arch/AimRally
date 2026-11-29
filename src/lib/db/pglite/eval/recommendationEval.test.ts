import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { writeCompare, writeCompareRound2 } from "./compare";
import { HOLDOUT_CASES } from "./cases";
import { MENTORS } from "./fixtures";
import { runEvaluation } from "./harness";
import { writeReport } from "./report";

/**
 * The 60-case recommendation evaluation (classic vs hyper-personal) on real
 * Postgres. It is an EVALUATION, not a regression test: it writes a report
 * and asserts only that every case produced a verdict, so a weak engine does
 * not turn the build red — the report says how weak.
 *
 * Opt-in, because it boots PGlite and runs a few hundred ranking calls:
 *
 *   PowerShell:  $env:RUN_REC_EVAL = "1"; npx vitest run src/lib/db/pglite/eval
 *   then:        node scripts/shoot-recommendation-eval.mjs
 *
 * Optional:
 *   REC_EVAL_OUT            report directory (default reports/recommendation-eval)
 *   REC_EVAL_LABEL          a label printed on the report, e.g. "after 230"
 *   REC_EVAL_COMPARE_BEFORE a BEFORE results.json — writes
 *                           reports/recommendation-eval-compare.md
 *   REC_EVAL_COMPARE_AFTER  with the above, an AFTER (230) results.json: the
 *                           document becomes BEFORE → AFTER → this run (231),
 *                           including the classic before/after diff proof
 */
describe.skipIf(!process.env.RUN_REC_EVAL)("recommendation evaluation — 60 cases, classic vs hyper", () => {
  it("runs every case in both modes and writes the report", async () => {
    const report = await runEvaluation();
    // 7 Oct (external review): a report filed under "245" was produced at head
    // 244. A three-digit number in the output folder must BE the head.
    const named = /(?:^|[^0-9])(\d{3})(?:[^0-9]|$)/.exec(process.env.REC_EVAL_OUT?.split(/[\\/]/).pop() ?? "")?.[1];
    if (named !== undefined && Number(named) !== Number(report.environment.migrationHead)) {
      throw new Error(`REC_EVAL_OUT names migration ${named}, but this run applied through ${report.environment.lastMigration}`);
    }
    const outDir = process.env.REC_EVAL_OUT ? join(process.cwd(), process.env.REC_EVAL_OUT) : undefined;
    const paths = writeReport(report, outDir);
    const s = report.summary;
    console.log(
      `[rec-eval] classic PASS ${s.classic.pass} (${s.classic.passByAbsence} by absence) PARTIAL ${s.classic.partial} FAIL ${s.classic.fail} NA ${s.classic.na}` +
      ` | P@5 ${s.classic.meanP5?.toFixed(3)} NDCG@10 ${s.classic.meanNdcg10?.toFixed(3)} violations ${s.classic.violations} forbidden ${s.classic.platformForbidden}\n` +
      `[rec-eval] hyper   PASS ${s.hyper.pass} (${s.hyper.passByAbsence} by absence) PARTIAL ${s.hyper.partial} FAIL ${s.hyper.fail} NA ${s.hyper.na}` +
      ` | P@5 ${s.hyper.meanP5?.toFixed(3)} NDCG@10 ${s.hyper.meanNdcg10?.toFixed(3)} violations ${s.hyper.violations} forbidden ${s.hyper.platformForbidden}\n` +
      `[rec-eval] hyper tone OFF: identical ranking ${s.toneOff.identicalRanking}/${s.toneOff.cases}, false reasons ${s.toneOff.falseReasonsToneOn} -> ${s.toneOff.falseReasonsToneOff}` +
      ` | cohort P@5 ${s.toneOff.meanP5?.toFixed(3)} NDCG@10 ${s.toneOff.meanNdcg10?.toFixed(3)} irrel@5 ${s.toneOff.meanIrrelevance5?.toFixed(3)} violations ${s.toneOff.violations} false ${s.toneOff.falseReasonsAllCases}\n` +
      `[rec-eval] hyper auto coverage: ${s.autoCoverage.map((a) => `${a.persona}=${a.rows}`).join(" ")}\n` +
      `[rec-eval] wrote ${paths.html}`,
    );
    if (process.env.REC_EVAL_COMPARE_BEFORE && process.env.REC_EVAL_COMPARE_AFTER) {
      const out = join(process.cwd(), "reports", "recommendation-eval-compare.md");
      const c = writeCompareRound2(join(process.cwd(), process.env.REC_EVAL_COMPARE_BEFORE), join(process.cwd(), process.env.REC_EVAL_COMPARE_AFTER),
        report, out, MENTORS.filter((m) => m.dormant === true).map((m) => m.key));
      console.log(`[rec-eval] classic after→after2: identical ${c.classicIdentical}/${c.classicCompared}, explained by (7)/(8) ${c.classicExplained}, OTHER ${c.classicOther.length}${c.classicOther.length ? `: ${c.classicOther.join(" | ")}` : ""}\n[rec-eval] wrote ${out}`);
    } else if (process.env.REC_EVAL_COMPARE_BEFORE) {
      const out = join(process.cwd(), "reports", "recommendation-eval-compare.md");
      const c = writeCompare(join(process.cwd(), process.env.REC_EVAL_COMPARE_BEFORE), report, out);
      console.log(`[rec-eval] classic identical ${c.classicIdentical}/${c.classicCompared}${c.diffs.length ? `; DIFFS: ${c.diffs.join(" | ")}` : ""}\n[rec-eval] wrote ${out}`);
    }
    // The owner's 60, plus the scenarios 239 added (61–65).
    expect(report.cases).toHaveLength(69);
    for (const c of report.cases) {
      expect(c.modes.classic?.verdict, `case ${c.id} classic`).toBeDefined();
      expect(c.modes.hyper?.verdict, `case ${c.id} hyper`).toBeDefined();
    }
  }, 900_000);

  // 7 Oct: the holdout (cases.ts HOLDOUT_CASES), in its own report so it never
  // mixes into the 69's numbers. Reported, never tuned against.
  it("runs the holdout and writes its own report", async () => {
    const report = await runEvaluation(HOLDOUT_CASES);
    const outDir = join(process.cwd(), process.env.REC_EVAL_HOLDOUT_OUT ?? "reports/recommendation-eval-holdout");
    const paths = writeReport(report, outDir);
    const line = (mode: "classic" | "hyper") => report.cases.map((c) => `${c.id}=${c.modes[mode]?.verdict ?? "?"}`).join(" ");
    console.log(`[rec-eval holdout] head ${report.environment.lastMigration}\n[rec-eval holdout] classic ${line("classic")}\n[rec-eval holdout] hyper   ${line("hyper")}\n[rec-eval holdout] wrote ${paths.html}`);
    expect(report.cases).toHaveLength(HOLDOUT_CASES.length);
    for (const c of report.cases) expect(c.modes.hyper?.verdict, `holdout ${c.id} hyper`).toBeDefined();
  }, 900_000);
});
