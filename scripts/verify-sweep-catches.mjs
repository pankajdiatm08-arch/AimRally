/**
 * ═══════════════════════════════════════════════════════════════════════
 *  DOES THE MULTI-ACTOR SWEEP ACTUALLY CATCH WHAT IT CLAIMS?
 * ═══════════════════════════════════════════════════════════════════════
 *  `0 STRUCTURAL BUGS` is worthless on its own — a sweep that can never
 *  fail reports zero for the same reason a broken smoke alarm is quiet.
 *  The four defects it now covers are all FIXED, so a green run proves only
 *  that the fixes hold.
 *
 *  This reintroduces the 171 defect on disk, runs the sweep, asserts it
 *  FAILS, then restores the file and asserts the restore worked. The
 *  restore is in a `finally`, and the script re-reads the file afterwards
 *  to prove it — leaving a migration broken would be a far worse outcome
 *  than not running this check.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const FILE = join(process.cwd(), "supabase", "migrations", "171_ambiguous_output_columns.sql");

/** The qualification 171 added. Removing it recreates the ambiguity. */
const FIXED = `    select i.kind, i.entity_id, i.title, i.subtitle, i.href, i.score, i.rank_reasons, i.metadata,
           (i.rnk::numeric / (100 - v_pct)) as pos
    from in_domain i`;
const BROKEN = `    select kind, entity_id, title, subtitle, href, score, rank_reasons, metadata,
           (rnk::numeric / (100 - v_pct)) as pos
    from in_domain`;

const original = readFileSync(FILE, "utf8");
if (!original.includes(FIXED)) {
  console.error("  Could not find 171's qualified projection — the file has changed shape.");
  console.error("  Refusing to edit it blindly.");
  process.exit(1);
}

let sweepFailed = false;
let sweepOutput = "";

try {
  writeFileSync(FILE, original.replace(FIXED, BROKEN), "utf8");
  console.log("  reintroduced the 171 ambiguity (kind, unqualified)");

  try {
    sweepOutput = execFileSync(
      process.platform === "win32" ? "npx.cmd" : "npx",
      ["vitest", "run", "src/lib/db/pglite/functions.test.ts"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], shell: process.platform === "win32" },
    );
  } catch (e) {
    sweepFailed = true;
    sweepOutput = String(e.stdout ?? "") + String(e.stderr ?? "");
  }
} finally {
  writeFileSync(FILE, original, "utf8");
  const restored = readFileSync(FILE, "utf8") === original;
  console.log(`  restored 171: ${restored}`);
  if (!restored) {
    console.error("  *** 171 IS NOT RESTORED. Fix it before doing anything else. ***");
    process.exit(2);
  }
}

const flagged = /ambiguous/i.test(sweepOutput) && /STRUCTURAL BUGS\s+[1-9]/.test(sweepOutput);
const line = sweepOutput.split("\n").find((l) => /BROKEN\s+recommend_learning_feed_explore/.test(l));

console.log(`\n  sweep failed:            ${sweepFailed}`);
console.log(`  reported the ambiguity:  ${flagged}`);
if (line) console.log(`  ${line.trim()}`);

if (sweepFailed && flagged) {
  console.log("\n  PASS — the sweep catches the defect it used to miss.");
  process.exit(0);
}
console.log("\n  FAIL — the sweep stayed green with a known defect reintroduced.");
process.exit(1);
