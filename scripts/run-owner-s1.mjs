#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  OWNER SUITE S1 — RECOMMENDATION ACCEPTANCE (60 + 239's added scenarios)
 * ═══════════════════════════════════════════════════════════════════════
 *  Runs the recommendation evaluation (src/lib/db/pglite/eval — real
 *  Postgres in-process, every migration, classic vs hyper on frozen gold
 *  labels) and writes ONE ROW PER CASE to
 *  reports/owner-suites/S1-recommendation-acceptance-60.json, with the suite
 *  name and case ids from tests/owner-cases/cases.json:
 *
 *    { suite, id, title, check, statusOff, statusOn, result, note }
 *
 *  statusOff = the CLASSIC verdict (the hyper-personal flags off, as shipped),
 *  statusOn  = the HYPER verdict (enableHyperPersonalRecommendations + tone +
 *  behaviour on). result is "pass" / "updated" (re-worded to what the shipped,
 *  non-AI system must do, AND passing) / "fail".
 *
 *  The evaluation is in-process, so `[baseUrl]` is accepted and ignored: the
 *  ranking SQL is identical on every driver, and the HTTP gate in front of it
 *  is S2's job.
 *
 *    node scripts/run-owner-s1.mjs [baseUrl] [--reuse]
 *      --reuse   do not re-run the evaluation; convert the last results.json
 *
 *  Exit 0 every case passes · 1 a case fails · 2 the evaluation did not run.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SUITE = "S1-recommendation-acceptance-60";
const OUT_DIR = "reports/recommendation-eval-owner";
const RESULTS = join(OUT_DIR, "results.json");
const ROWS = join("reports", "owner-suites", `${SUITE}.json`);
const reuse = process.argv.includes("--reuse");

if (!reuse || !existsSync(RESULTS)) {
  console.log(`\n  running the recommendation evaluation (in-process PGlite) → ${OUT_DIR}`);
  const r = spawnSync("npx vitest run src/lib/db/pglite/eval/recommendationEval.test.ts", {
    stdio: "inherit", shell: true,
    env: { ...process.env, RUN_REC_EVAL: "1", REC_EVAL_OUT: OUT_DIR, REC_EVAL_LABEL: "owner suite S1" },
  });
  if (r.status !== 0 || !existsSync(RESULTS)) {
    console.error("  the evaluation did not complete");
    process.exit(2);
  }
}

const catalogue = JSON.parse(readFileSync("tests/owner-cases/cases.json", "utf8")).filter((c) => c.suite === SUITE);
const report = JSON.parse(readFileSync(RESULTS, "utf8"));
const lc = (v) => String(v ?? "na").toLowerCase();
const rows = [];
// Eval cases 66–69 are the owner's S3 recommendation cases (245); they are
// reported by scripts/run-owner-s3-rec.mjs, not as S1 rows.
const S3_EVAL_CASES = new Set([66, 67, 68, 69]);
for (const c of report.cases) {
  if (S3_EVAL_CASES.has(c.id)) continue;
  const owner = catalogue.find((x) => x.id === String(c.id));
  const id = owner ? owner.id : `S1-N${c.id - 60}`;
  const hyper = c.modes?.hyper ?? {};
  const classic = c.modes?.classic ?? {};
  const passed = hyper.verdict === "PASS";
  const updated = typeof c.updated === "string" && c.updated.length > 0;
  rows.push({
    suite: SUITE,
    id,
    title: owner?.title ?? c.title,
    check: `eval:recommendation#${c.id} — ${c.surface} as ${c.persona?.name ?? c.persona?.key ?? "—"}${c.input?.q ? ` "${c.input.q}"` : ""}; bar: ${c.criterion}`,
    statusOff: lc(classic.verdict),
    statusOn: lc(hyper.verdict),
    result: passed ? (updated ? "updated" : "pass") : "fail",
    note: [updated ? `UPDATED: ${c.updated}` : null, `HYPER: ${hyper.rationale ?? ""}`, `CLASSIC: ${classic.rationale ?? ""}`]
      .filter(Boolean).join(" · ").slice(0, 1800),
  });
}
for (const o of catalogue) {
  if (!rows.some((r) => r.id === o.id)) {
    rows.push({ suite: SUITE, id: o.id, title: o.title, check: "not run", statusOff: "n/a", statusOn: "n/a", result: "fail", note: "The evaluation produced no verdict for this case." });
  }
}
mkdirSync(join("reports", "owner-suites"), { recursive: true });
writeFileSync(ROWS, `${JSON.stringify(rows, null, 2)}\n`);
const n = (r) => rows.filter((x) => x.result === r).length;
console.log(`\n  ${SUITE}: ${rows.length} rows — pass ${n("pass")} · updated ${n("updated")} · fail ${n("fail")} → ${ROWS}\n`);
process.exit(n("fail") > 0 ? 1 : 0);
