#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE OWNER'S CASES, ONE ROW EACH: CHECK, RESULT OFF, RESULT ON
 * ═══════════════════════════════════════════════════════════════════════
 *  Merges `reports/test-case-coverage.json` (every case the owner pasted,
 *  mapped to checks) with the agents' executed results in
 *  `reports/owner-suites/*.json`, and writes:
 *
 *    reports/test-case-results.md    per suite: case · check · OFF · ON · result
 *    reports/test-case-results.json  the same, machine-readable
 *
 *  A case with no executed result keeps its mapped status from the coverage
 *  file and is marked NOT EXECUTED — never silently counted as a pass.
 *
 *  Usage: node scripts/merge-owner-results.mjs
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// The catalogue in tests/ is the permanent record; the report is where it was first mapped.
const coverage = JSON.parse(readFileSync(existsSync("tests/owner-cases/cases.json") ? "tests/owner-cases/cases.json" : "reports/test-case-coverage.json", "utf8"));
const base = Array.isArray(coverage) ? coverage : coverage.cases ?? [];
const executed = new Map();
const dir = join("reports", "owner-suites");
const sources = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".json")) : [];
// Two agents may write rows for one suite (separate files). If both report the
// same case, the conflict is printed and a failure is never overwritten by a pass.
const conflicts = [];
const skippedFiles = [];
for (const f of sources) {
  let parsed;
  try { parsed = JSON.parse(readFileSync(join(dir, f), "utf8")); } catch { skippedFiles.push(`${f} (not valid JSON)`); continue; }
  // Row files are an array, or { cases: [...] } / { rows: [...] }. Anything else
  // (a golden snapshot, a combined dump) is not a results file.
  const rows = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.cases) ? parsed.cases : Array.isArray(parsed?.rows) ? parsed.rows : null;
  if (!rows) { skippedFiles.push(`${f} (no row list)`); continue; }
  for (const r of rows) {
    if (!r || typeof r !== "object" || !r.suite || r.id === undefined || !r.result) continue;
    const k = `${r.suite}|${r.id}`;
    const prev = executed.get(k);
    if (prev && prev.source !== f) {
      if (prev.result === r.result) continue; // the same verdict reported twice is not a conflict
      conflicts.push(`${k}: ${prev.source} says ${prev.result}, ${f} says ${r.result}`);
      if (prev.result === "fail") continue;
    }
    executed.set(k, { ...r, source: f });
  }
}
if (skippedFiles.length) console.log(`  (skipped, not row files: ${skippedFiles.join(", ")})`);
if (conflicts.length) console.log(`  !! ${conflicts.length} case(s) reported by two files (a fail is kept):\n     ${conflicts.join("\n     ")}`);

const key = (c) => `${c.suite}|${c.id}`;
const merged = base.map((c) => {
  const e = executed.get(key(c));
  return e
    ? { suite: c.suite, id: c.id, title: e.title ?? c.title, check: e.check ?? (c.coveredBy ?? []).join(", "), off: e.statusOff ?? "", on: e.statusOn ?? "", result: e.result, note: e.note ?? "", source: e.source }
    : { suite: c.suite, id: c.id, title: c.title, check: (c.coveredBy ?? []).join(", "), off: "", on: "", result: c.status === "not applicable" ? "not-applicable" : "not-executed", note: c.note ?? "", source: "coverage map" };
});
// Cases the agents ADDED (new scenarios) are not in the coverage map.
for (const [k, e] of executed) if (!base.some((c) => key(c) === k)) merged.push({ suite: e.suite, id: e.id, title: e.title, check: e.check ?? "", off: e.statusOff ?? "", on: e.statusOn ?? "", result: e.result, note: e.note ?? "", source: e.source, added: true });

const suites = [...new Set(merged.map((m) => m.suite))];
const count = (rows, r) => rows.filter((m) => m.result === r).length;
const RESULTS = ["pass", "fail", "updated", "removed", "owned-elsewhere", "not-applicable", "not-executed"];
const lines = ["# The owner's test cases — executed results", "", `Merged ${new Date().toISOString()} from ${sources.length} executed result file(s) and the coverage map. Every case appears once; nothing unexecuted is counted as a pass.`, "",
  `| Suite | Cases | ${RESULTS.join(" | ")} |`, `|---|---:|${RESULTS.map(() => "---:").join("|")}|`];
for (const s of suites) { const rows = merged.filter((m) => m.suite === s); lines.push(`| ${s} | ${rows.length} | ${RESULTS.map((r) => count(rows, r)).join(" | ")} |`); }
lines.push(`| **Total** | **${merged.length}** | ${RESULTS.map((r) => `**${count(merged, r)}**`).join(" | ")} |`, "");
const esc = (s) => String(s ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
for (const s of suites) {
  lines.push(`## ${s}`, "", "| Case | Title | Check | OFF | ON | Result | Note |", "|---|---|---|---|---|---|---|");
  for (const m of merged.filter((x) => x.suite === s)) lines.push(`| ${esc(m.id)}${m.added ? " (added)" : ""} | ${esc(m.title).slice(0, 110)} | ${esc(m.check).slice(0, 80)} | ${esc(m.off)} | ${esc(m.on)} | **${m.result}** | ${esc(m.note).slice(0, 160)} |`);
  lines.push("");
}
writeFileSync("reports/test-case-results.md", lines.join("\n"));
writeFileSync("reports/test-case-results.json", JSON.stringify(merged, null, 2));
console.log(`  ${merged.length} cases → reports/test-case-results.md (${RESULTS.map((r) => `${r} ${count(merged, r)}`).join(" · ")})`);
