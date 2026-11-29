#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE OWNER'S CASES — COVERAGE MAP, BUILT FROM THE CATALOGUE
 * ═══════════════════════════════════════════════════════════════════════
 *  tests/owner-cases/cases.json is the catalogue: one row per case the owner
 *  pasted, with the checks that assert it (`coveredBy`) and how much of it
 *  they assert (`status`). This writes the two reports derived from it:
 *
 *    reports/test-case-coverage.json   the catalogue rows, as they stand
 *    reports/test-case-coverage.md     per suite: counts, every case, gaps
 *
 *  It measures COVERAGE, not results — pass/fail is
 *  scripts/merge-owner-results.mjs (reports/test-case-results.md), from the
 *  rows the runners in tests/owner-cases/registry.json write.
 *
 *  The previous JSON, if any, is compared before it is replaced: the report
 *  says what changed (counts, and every case whose status moved).
 *
 *  Until 10 Oct 2026 both files were written by hand (4 Oct) and nothing
 *  regenerated them, so they drifted from the catalogue by 60+ cases.
 *
 *  usage: node scripts/build-owner-coverage.mjs
 * ═══════════════════════════════════════════════════════════════════════
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const CAT = "tests/owner-cases/cases.json";
const OUT_JSON = "reports/test-case-coverage.json";
const OUT_MD = "reports/test-case-coverage.md";
const REGISTRY = "tests/owner-cases/registry.json";

const cases = JSON.parse(readFileSync(CAT, "utf8"));
const registry = existsSync(REGISTRY) ? JSON.parse(readFileSync(REGISTRY, "utf8")) : { suites: {} };
const previous = existsSync(OUT_JSON) ? (() => { try { return JSON.parse(readFileSync(OUT_JSON, "utf8")); } catch { return null; } })() : null;

const STATUSES = ["automated", "automated-partial", "updated", "not applicable", "not covered"];
/** Why a case is not covered, from the start of its note. */
const gapKind = (c) => (/^\s*not built/i.test(c.note ?? "") ? "not built" : /^\s*no check/i.test(c.note ?? "") ? "no check" : "other");
const key = (c) => `${c.suite}|${c.id}`;
const unknown = cases.filter((c) => !STATUSES.includes(c.status));
if (unknown.length) {
  console.error(`  ${unknown.length} case(s) carry a status outside ${STATUSES.join(" / ")}: ${unknown.slice(0, 8).map((c) => `${c.suite} #${c.id} "${c.status}"`).join(", ")}`);
  process.exit(1);
}
const claimedNoCheck = cases.filter((c) => c.status !== "not covered" && (c.coveredBy ?? []).length === 0 && c.status !== "not applicable");
if (claimedNoCheck.length) {
  console.error(`  ${claimedNoCheck.length} case(s) claim coverage with an empty coveredBy: ${claimedNoCheck.slice(0, 8).map((c) => `${c.suite} #${c.id}`).join(", ")}`);
  process.exit(1);
}

function counts(rows) {
  const n = (s) => rows.filter((c) => c.status === s).length;
  const nc = rows.filter((c) => c.status === "not covered");
  return {
    cases: rows.length, automated: n("automated"), partial: n("automated-partial"), updated: n("updated"), na: n("not applicable"),
    notCovered: nc.length, notBuilt: nc.filter((c) => gapKind(c) === "not built").length, noCheck: nc.filter((c) => gapKind(c) === "no check").length,
    other: nc.filter((c) => gapKind(c) === "other").length,
  };
}
const suites = [...new Set(cases.map((c) => c.suite))];
const total = counts(cases);
const pct = (n) => `${Math.round((100 * n) / Math.max(1, total.cases))}%`;
const esc = (s) => String(s ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
const anchor = (s) => s.toLowerCase().replace(/[^a-z0-9 -]/g, "").replace(/ /g, "-");

const L = [];
L.push("# Test-case coverage: the owner's pasted suites", "");
L.push(`Built ${new Date().toISOString()} by \`node scripts/build-owner-coverage.mjs\` from [tests/owner-cases/cases.json](../tests/owner-cases/cases.json). It measures **coverage, not results**: whether a check in the repository asserts each case, and which one. Pass/fail is [test-case-results.md](test-case-results.md), merged by \`scripts/merge-owner-results.mjs\` from the rows the runners in [registry.json](../tests/owner-cases/registry.json) write (\`npm run test:owner-cases -- <baseUrl>\`).`, "");
L.push("## How to read the status", "", "| Status | Meaning |", "|---|---|",
  "| `automated` | A check asserts the case's pass condition. |",
  "| `automated-partial` | A check asserts part of it. The note says what is asserted and what is **Missing:**. |",
  "| `updated` | The case's wording contradicted a deliberate design; the case text was updated to the designed behaviour (the owner's original wording is kept in the note) and a check asserts the updated case. |",
  "| `not applicable` | The case tests something that does not exist by design or by an owner decision. The note says why (**N/A:**). |",
  "| `not covered` | The honest gap. **Not built:** the feature does not exist. **No check:** the feature exists, but nothing asserts this case. |", "");

L.push("## Summary", "", "| Suite | Cases | automated | automated-partial | updated | not applicable | not covered (not built / no check) | Runner(s) |", "|---|---:|---:|---:|---:|---:|---:|---|");
for (const s of suites) {
  const k = counts(cases.filter((c) => c.suite === s));
  const run = (registry.suites?.[s]?.run ?? []).map((r) => `\`${r[0].replace(/^scripts\//, "")}\``).join(", ") || "—";
  L.push(`| [${s}](#${anchor(s)}) | ${k.cases} | ${k.automated} | ${k.partial} | ${k.updated} | ${k.na} | ${k.notCovered} (${k.notBuilt} / ${k.noCheck}${k.other ? ` / ${k.other} other` : ""}) | ${run} |`);
}
L.push(`| **Total** | **${total.cases}** | **${total.automated}** | **${total.partial}** | **${total.updated}** | **${total.na}** | **${total.notCovered}** (${total.notBuilt} / ${total.noCheck}${total.other ? ` / ${total.other} other` : ""}) | |`, "");
L.push(`${total.automated} of ${total.cases} cases (${pct(total.automated)}) are fully asserted, ${total.partial} (${pct(total.partial)}) partly, ${total.updated} assert an updated case, ${total.na} (${pct(total.na)}) are not applicable, and ${total.notCovered} (${pct(total.notCovered)}) are not covered: ${total.notBuilt} because the feature is not built and ${total.noCheck} where it exists but nothing asserts it.`, "");

if (Array.isArray(previous)) {
  const before = counts(previous);
  const prevBy = new Map(previous.map((c) => [key(c), c]));
  const moved = cases.filter((c) => prevBy.has(key(c)) && prevBy.get(key(c)).status !== c.status);
  const retitled = cases.filter((c) => prevBy.has(key(c)) && prevBy.get(key(c)).title !== c.title);
  L.push("## Changed since the previous build", "", "| | automated | automated-partial | updated | not applicable | not covered (not built / no check) |", "|---|---:|---:|---:|---:|---:|",
    `| before | ${before.automated} | ${before.partial} | ${before.updated} | ${before.na} | ${before.notCovered} (${before.notBuilt} / ${before.noCheck}) |`,
    `| now | ${total.automated} | ${total.partial} | ${total.updated} | ${total.na} | ${total.notCovered} (${total.notBuilt} / ${total.noCheck}) |`, "");
  if (moved.length) {
    L.push(`${moved.length} case(s) changed status:`, "", "| Case | Before | Now | Covered by |", "|---|---|---|---|");
    for (const c of moved) L.push(`| ${esc(c.suite.split("-")[0])} #${esc(c.id)} ${esc(c.title).slice(0, 70)} | ${prevBy.get(key(c)).status} | **${c.status}** | ${esc((c.coveredBy ?? []).join("; ")).slice(0, 140)} |`);
    L.push("");
  }
  if (retitled.length) {
    L.push(`${retitled.length} case text(s) updated:`, "", "| Case | Before | Now |", "|---|---|---|");
    for (const c of retitled) L.push(`| ${esc(c.suite.split("-")[0])} #${esc(c.id)} | ${esc(prevBy.get(key(c)).title)} | ${esc(c.title)} |`);
    L.push("");
  }
}

L.push("## Open gaps", "");
for (const kind of ["no check", "not built", "other"]) {
  const rows = cases.filter((c) => c.status === "not covered" && gapKind(c) === kind);
  if (!rows.length) continue;
  L.push(`### ${kind === "no check" ? "No check — the feature exists, nothing asserts the case" : kind === "not built" ? "Not built" : "Not covered, reason not stated"} (${rows.length})`, "");
  for (const c of rows) L.push(`- **${esc(c.suite.split("-")[0])} #${esc(c.id)}** ${esc(c.title)} — ${esc(c.note)}`);
  L.push("");
}
const partialMissing = cases.filter((c) => c.status === "automated-partial");
L.push(`Partly asserted cases (${partialMissing.length}) list what is **Missing:** in their note, in the suite tables below.`, "");

L.push("## Check-id formats in `coveredBy`", "", "| Format | Where the result comes from |", "|---|---|",
  "| `probe:owner-search-suites#S7:A7` | `scripts/probe-owner-search-suites.mjs --suites S7`, the case's row in `reports/owner-suites/S7-*.json` |",
  "| `probe:owner-calls#114` | `scripts/probe-owner-calls.mjs` (case wording in `scripts/lib/owner-calls-cases.mjs`), `reports/owner-suites/S5-*.json` |",
  "| `probe:campaign-demand-signals#S3-44` | `scripts/probe-campaign-demand-signals.mjs`, rows in the S3 and S10 files |",
  "| `probe:promote-connections#S3-129` | `scripts/probe-promote-connections.mjs` (its own case id) |",
  "| `probe:personalization-gate#B12` | `scripts/probe-personalization-gate.mjs`; several checks can share an id, and `::<label>` picks one |",
  "| `probe:promote-channels#A1`, `probe:in-app-calls#1` | the named probe, the case id it prints |",
  "| `probe:search-discover-golden#<key>` | `scripts/probe-search-discover-golden.mjs`; `<key>` is a glob over its case keys |",
  "| `eval:recommendation#N` | the recommendation evaluation (`scripts/run-owner-s1.mjs` → `reports/recommendation-eval-owner/results.json`) |",
  "| `vitest:<file>::<test title>` | the exact `it(...)` title in that file; `vitest:<file>` alone means the whole file. The owner-suite runners RE-RUN the files they cite. |",
  "| `journey:<id>` | `npm run journeys` |",
  "| `scripts/<file>` | that script, as registered for the suite |", "");

for (const s of suites) {
  const rows = cases.filter((c) => c.suite === s);
  L.push(`## ${s}`, "", "| Case | Title | Status | Covered by | Note |", "|---|---|---|---|---|");
  for (const c of rows) L.push(`| ${esc(c.id)} | ${esc(c.title)} | ${c.status === "not covered" ? `**not covered** (${gapKind(c)})` : c.status} | ${esc((c.coveredBy ?? []).join("; "))} | ${esc(c.note)} |`);
  L.push("");
}

writeFileSync(OUT_JSON, `${JSON.stringify(cases, null, 2)}\n`);
writeFileSync(OUT_MD, `${L.join("\n")}\n`);
console.log(`  ${cases.length} cases → ${OUT_MD}, ${OUT_JSON}: automated ${total.automated} · partial ${total.partial} · updated ${total.updated} · n/a ${total.na} · not covered ${total.notCovered} (not built ${total.notBuilt}, no check ${total.noCheck}${total.other ? `, other ${total.other}` : ""})`);
