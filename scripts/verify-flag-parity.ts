/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  DO THE MOCK'S FLAG DEFAULTS MATCH WHAT THE MIGRATIONS ACTUALLY PRODUCE?
 * ═══════════════════════════════════════════════════════════════════════════
 *
 *  `flagSeedConsistency.test.ts` checks the mock seed is INTERNALLY
 *  consistent — legal rollouts, `enabled` agreeing with `rollout`, audiences
 *  failing closed. All necessary, and all blind to the question that bites:
 *  **does the mock agree with the database?**
 *
 *  It cannot answer that; it only reads the CSV. So a flag can be OFF for
 *  every test, journey, monkey run and screenshot and ON for every real
 *  user — with a green suite throughout. The mock is the documented default
 *  driver, so that is the normal case, not an exotic one.
 *
 *  ⚠️  THIS COMPARES AGAINST REAL POSTGRES, NOT AGAINST PARSED SQL.
 *
 *      A flag's final state is not readable from its `insert`. 084 seeds
 *      `enablePhoneOtpLogin` false; 196 seeds `enableWiderNetworkResults`
 *      false at `rollout='none'`; 198 then updates it to `'all'`. On top of
 *      that `sync_flag_rollout` (125) is a `before insert or update` trigger
 *      that DERIVES `enabled` and discards whatever was written — so even a
 *      correct reading of the last statement can be wrong about the row.
 *
 *      Grepping migrations is a guess; booting them and selecting the row is
 *      the answer. An external review reported `enableWiderNetworkResults`
 *      as "mock on / production off" and built a user-facing conclusion on
 *      it. 198 sets `rollout='all'` and raises if it did not take. The
 *      review was reading SQL. This reads the database.
 *
 *  ⚠️  WHY A SCRIPT AND NOT A UNIT TEST. It currently FAILS: there is real
 *      drift, including six flags that are off in the mock and ON in
 *      production. Closing it means editing seed data that every test,
 *      journey and screenshot reads, which is a deliberate change with its
 *      own blast radius — not something to smuggle in beside a bug fix. So
 *      the finding stays runnable and visible instead of either breaking
 *      `test:unit` or being quietly baselined away.
 *
 *  Usage:  npm run verify:flag-parity
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pglite } from "../src/lib/db/pglite/instance";
import { INTENTIONAL, csvFlags, dbFlagShapes, diffFlagParity, splitLine } from "../src/lib/db/pglite/flagParity";

/**
 * `--fix` rewrites the CSV's four flag-state columns from the database.
 *
 * ⚠️  THE DATABASE IS THE AUTHORITY HERE, AND THAT DIRECTION IS NOT
 *     ARBITRARY. Migration 195 — "eight controls that should be on by
 *     default", reviewed with the owner — turned these on in production on
 *     purpose. Four are RESTRICTIVE controls where OFF is the dangerous
 *     state: idle timeout on shared college machines, partner
 *     reconfirmation before a paid class, single-device live join. The mock
 *     was simply never updated to follow, so every test, journey,
 *     screenshot and monkey run has been exercising the unsafe side.
 *
 *     Syncing the migrations to the mock instead would switch off live
 *     safety controls to make a test suite pass, which is backwards.
 */
const FIX = process.argv.includes("--fix");

// The CSV reader and the comparison are shared with the permanent test
// (src/lib/db/pglite/flagParity.test.ts), so the two cannot drift apart.

// Wrapped rather than top-level: tsx transforms these scripts to CJS, where
// top-level await is a build error.
async function main() {
const db = await pglite();
const dbFlags = await dbFlagShapes((q) => db.query(q));
const csv = csvFlags();

console.log(`\n  ${dbFlags.size} flag(s) in migrated Postgres, ${csv.size} in the mock CSV\n`);

/**
 * The severe direction, called out separately: a flag the mock has OFF and
 * the database has ON is a feature LIVE FOR REAL USERS that no test, journey,
 * screenshot or monkey run has ever exercised.
 */
const { liveButUntested, rolloutDrift, audienceDrift, onlyInDb, onlyInCsv } = diffFlagParity(dbFlags, csv);

if (liveButUntested.length) {
  console.log("  ⚠️  ON IN PRODUCTION, OFF IN THE MOCK — live for users, exercised by nothing:");
  for (const l of liveButUntested) console.log(`      ${l}`);
  console.log("");
}
if (rolloutDrift.length) {
  console.log("  rollout differs:");
  for (const l of rolloutDrift) console.log(`      ${l}`);
  console.log("");
}
if (audienceDrift.length) {
  console.log(`  audience differs (${audienceDrift.length}) — null INHERITS the master, so these resolve differently whenever the master is off:`);
  for (const l of audienceDrift) console.log(`      ${l}`);
  console.log("");
}
if (onlyInDb.length) {
  console.log(`  in the database, absent from the mock (${onlyInDb.length}): ${onlyInDb.join(", ")}\n`);
}
if (onlyInCsv.length) {
  console.log(`  in the mock, never created by a migration (${onlyInCsv.length}): ${onlyInCsv.join(", ")}\n`);
}

const total =
  liveButUntested.length + rolloutDrift.length + audienceDrift.length + onlyInDb.length + onlyInCsv.length;

if (total === 0) {
  console.log("  ✓ the mock and the migrations agree on every flag default\n");
  process.exit(0);
}

console.log(`  ${total} divergence(s). ${liveButUntested.length} of them are the severe direction.\n`);

if (!FIX) {
  console.log("  run with --fix to rewrite the mock CSV from the database\n");
  process.exit(1);
}

/**
 * Rewrite in place, column by column, preserving row order and every other
 * field. A regenerated file would lose the descriptions, labels and
 * categories the console reads, and would produce an unreviewable diff.
 *
 * `enabled` is rewritten too, because in the CSV it is a STORED column the
 * mock reads directly — there is no `sync_flag_rollout` trigger out here to
 * derive it. Leaving it would produce exactly the inconsistent pair that
 * 178's CHECK rejects and `flagSeedConsistency.test.ts` asserts against.
 */
const path = join(process.cwd(), "mock-data", "feature_flags.csv");
const lines = readFileSync(path, "utf8").split(/\r?\n/);
const header = splitLine(lines[0]!);
const idx = (n: string) => header.indexOf(n);
const iKey = idx("key"), iEnabled = idx("enabled"), iRollout = idx("rollout");
const iLearner = idx("learner_enabled"), iMentor = idx("mentor_enabled"), iAnon = idx("anonymous_enabled");

/** Re-quote only if the value needs it, so the diff stays minimal. */
const cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const boolCell = (v: boolean | null) => (v === null ? "" : String(v));

let changed = 0;
const out = lines.map((line, n) => {
  if (n === 0 || line.trim() === "") return line;
  const c = splitLine(line);
  const key = c[iKey]!;
  if (key in INTENTIONAL) return line;
  const row = dbFlags.get(key);
  if (!row) return line;

  const before = [c[iRollout], c[iEnabled], c[iLearner], c[iMentor], c[iAnon]].join("|");
  c[iRollout] = row.rollout;
  c[iEnabled] = String(row.rollout === "all");
  c[iLearner] = boolCell(row.learner);
  c[iMentor] = boolCell(row.mentor);
  c[iAnon] = boolCell(row.anonymous);
  const after = [c[iRollout], c[iEnabled], c[iLearner], c[iMentor], c[iAnon]].join("|");
  if (before !== after) changed++;

  return c.map(cell).join(",");
});

writeFileSync(path, out.join("\n"), "utf8");
console.log(`  rewrote ${changed} row(s) in mock-data/feature_flags.csv from the database\n`);
console.log("  ⚠️  RUN THE SUITE NOW. Six of these switch on controls nothing has");
console.log("      ever exercised; failures here are coverage arriving, not regressions.\n");
process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
