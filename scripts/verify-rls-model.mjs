#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  HAS THE GENERATED RLS MODEL DRIFTED FROM THE MIGRATIONS?
 * ═══════════════════════════════════════════════════════════════════════
 *  `rlsModel.generated.ts` is checked in, so the mock driver needs no build
 *  step and the diff is reviewable. The cost of checking it in is that it can
 *  go stale: add a policy, forget to regenerate, and the simulation quietly
 *  models the world as it was.
 *
 *  ⚠️  A STALE SECURITY MODEL IS WORSE THAN NO MODEL. It answers with the
 *      same confidence and the answer is wrong — and its wrongness points in
 *      the dangerous direction, because a NEW policy is usually a
 *      restriction, so a model missing it reports access that production
 *      will refuse.
 *
 *  Regenerates into memory and compares. Exits non-zero on any difference, so
 *  it belongs in the same gate as typecheck.
 */
import { readFileSync, writeFileSync, renameSync, existsSync, unlinkSync } from "node:fs";
import { execFileSync } from "node:child_process";

const MODEL = "src/lib/db/mock/rlsModel.generated.ts";
const BACKUP = `${MODEL}.drift-check.bak`;

if (!existsSync(MODEL)) {
  console.error(`${MODEL} does not exist — run \`npm run generate:rls-model\``);
  process.exit(1);
}

const checkedIn = readFileSync(MODEL, "utf8");

/**
 * ⚠️  RESTORE THE ORIGINAL WHATEVER HAPPENS. The generator writes in place,
 *     so an exception between the two writes would leave a checked-in file
 *     replaced by a regenerated one — turning a drift CHECK into a silent
 *     drift APPLY, which is the opposite of the job.
 */
writeFileSync(BACKUP, checkedIn);
let regenerated;
try {
  execFileSync("node", ["scripts/generate-rls-model.mjs"], { stdio: "ignore" });
  regenerated = readFileSync(MODEL, "utf8");
} finally {
  renameSync(BACKUP, MODEL);
}

if (regenerated === checkedIn) {
  console.log("✓ rlsModel.generated.ts matches the migrations");
  process.exit(0);
}

// Say WHERE, not just that it differs — a diff nobody can locate gets ignored.
const a = checkedIn.split("\n");
const b = regenerated.split("\n");
const firstDiff = a.findIndex((line, i) => line !== b[i]);

console.error("✗ rlsModel.generated.ts is STALE — the migrations have changed");
console.error(`  checked in: ${a.length} lines`);
console.error(`  regenerated: ${b.length} lines`);
if (firstDiff >= 0) {
  console.error(`  first difference at line ${firstDiff + 1}:`);
  console.error(`    -  ${(a[firstDiff] ?? "").trim().slice(0, 120)}`);
  console.error(`    +  ${(b[firstDiff] ?? "").trim().slice(0, 120)}`);
}
console.error("\n  run `npm run generate:rls-model` and commit the result");
if (existsSync(BACKUP)) unlinkSync(BACKUP);
process.exit(1);
