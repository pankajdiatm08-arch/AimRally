#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE OWNER'S TEST CASES — ONE COMMAND, EVERY CASE, EVERY TIME
 * ═══════════════════════════════════════════════════════════════════════
 *  The owner pasted acceptance suites; tests/owner-cases/cases.json is the
 *  catalogue, one row per case. They belong to the permanent suite:
 *  tests/owner-cases/registry.json names, per suite, the commands that
 *  execute its cases and write one row per case to
 *  reports/owner-suites/<suite>*.json. This runs them against one server,
 *  then merges everything (scripts/merge-owner-results.mjs).
 *
 *  A case with no executed row is NOT EXECUTED — never a pass — and fails
 *  the run exactly like a failing case. Cases updated, removed or not
 *  applicable must carry their reason in `note`.
 *
 *  Usage: npm run test:owner-cases -- <baseUrl> [--only S3,S5]
 *  Exit 0 every case accounted for and none failing · 1 otherwise.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const args = process.argv.slice(2);
const BASE = (args.find((a) => a.startsWith("http")) ?? "http://127.0.0.1:3200").replace(/\/$/, "");
const ONLY = args.includes("--only") ? args[args.indexOf("--only") + 1].split(",") : null;
const inScope = (suite) => !ONLY || ONLY.some((o) => suite === o || suite.startsWith(`${o}-`));
const registry = JSON.parse(readFileSync("tests/owner-cases/registry.json", "utf8"));

const ran = [];
for (const [suite, { run = [] }] of Object.entries(registry.suites)) {
  if (!inScope(suite)) continue;
  if (!run.length) { console.log(`  ${suite}: no command registered`); ran.push({ suite, cmd: "(none)", exit: "unregistered" }); continue; }
  for (const raw of run) {
    const cmd = raw.map((a) => a.replaceAll("{base}", BASE));
    const viaNode = cmd[0].endsWith(".mjs") || cmd[0].endsWith(".js");
    if (viaNode && !existsSync(cmd[0])) { console.log(`  ${suite}: ${cmd[0]} is missing`); ran.push({ suite, cmd: cmd.join(" "), exit: "missing" }); continue; }
    console.log(`\n  ── ${suite}: ${cmd.join(" ")}`);
    const r = viaNode
      ? spawnSync(process.execPath, cmd, { stdio: "inherit", env: { ...process.env, PROBE_BASE: BASE, BASE_URL: BASE, PROBE_BASE_URL: BASE } })
      // npx/npm need a shell on Windows.
      : spawnSync(cmd.join(" "), { stdio: "inherit", shell: true, env: { ...process.env, PROBE_BASE: BASE, BASE_URL: BASE, PROBE_BASE_URL: BASE } });
    ran.push({ suite, cmd: cmd.join(" "), exit: r.status });
  }
}

const merged = spawnSync(process.execPath, ["scripts/merge-owner-results.mjs"], { encoding: "utf8" });
process.stdout.write(merged.stdout ?? "");
if (merged.status !== 0) { process.stderr.write(merged.stderr ?? ""); process.exit(1); }

const rows = JSON.parse(readFileSync("reports/test-case-results.json", "utf8")).filter((m) => inScope(m.suite));
const failing = rows.filter((m) => m.result === "fail");
const unexecuted = rows.filter((m) => m.result === "not-executed");
const reasonless = rows.filter((m) => ["updated", "removed", "not-applicable"].includes(m.result) && !String(m.note ?? "").trim());

console.log("\n  per suite:");
for (const suite of [...new Set(rows.map((m) => m.suite))]) {
  const s = rows.filter((m) => m.suite === suite);
  const n = (r) => s.filter((m) => m.result === r).length;
  console.log(`    ${suite.padEnd(48)} ${String(s.length).padStart(4)} cases · pass ${n("pass")} · fail ${n("fail")} · not executed ${n("not-executed")} · updated ${n("updated")} · removed ${n("removed")} · n/a ${n("not-applicable")}`);
}
for (const r of ran.filter((x) => x.exit !== 0)) console.log(`  !! ${r.suite}: ${r.cmd} → ${r.exit}`);
for (const m of failing) console.log(`  FAIL  ${m.suite} #${m.id} ${m.title}`);
for (const m of reasonless) console.log(`  NO REASON  ${m.suite} #${m.id} is ${m.result} without a note`);
console.log(`\n  ${rows.length} cases · ${failing.length} failing · ${unexecuted.length} not executed · ${reasonless.length} without a reason → reports/test-case-results.md\n`);
process.exit(failing.length || unexecuted.length || reasonless.length ? 1 : 0);
