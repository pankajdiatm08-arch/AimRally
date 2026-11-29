#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE SEED HAS A CLOCK, AND IT WAS FROZEN.
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  `seed-demo.ts` is written relative to `Date.now()` — `iso(6 * DAY)` for a
 *  class next week, `iso(-20 * 60_000)` for one running right now. That part
 *  is correct and always was.
 *
 *  What is wrong is that the resulting rows were persisted to `mock-data/*.csv`
 *  and COMMITTED. Data tables are never topped up from the seed on load (only
 *  configuration tables are), so every later boot reads the frozen file. The
 *  dataset therefore ages: "next week" quietly becomes last week.
 *
 *  Measured the day this script was written: 8 classes still marked
 *  `scheduled` had already happened and 2 `live` ones had been "live" for
 *  days. That is what made a finished programme show "11 seats left · will
 *  run" — the seed supplied a state the product should never see, and then
 *  the product rendered it wrongly.
 *
 *  ⚠️  A UNIFORM SHIFT, NOT A REGENERATION.
 *
 *      Re-running the generator would mint new ids, and 64 scripts, journeys
 *      and feature files address demo rows by id. Shifting every timestamp by
 *      one delta preserves the ids AND every relative relationship — a class
 *      six days after the epoch is still six days after the new epoch, an
 *      order still precedes its capture, a refund still follows its order.
 *      The dataset moves through time without changing shape.
 *
 *  Usage:
 *    node scripts/refresh-seed-clock.mjs            apply
 *    node scripts/refresh-seed-clock.mjs --check    report only, exit 1 if stale
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const DATA = join(ROOT, "mock-data");
const EPOCH_FILE = join(DATA, ".seed-epoch");
const CHECK = process.argv.includes("--check");

/**
 * ⚠️  OUT OF SCOPE, AND THIS ONE FALSIFIES RATHER THAN DELETES.
 *
 *     Shifting `lead_activities.created_at` would not lose a row; it
 *     would move "when did we last contact them" — the field a
 *     salesperson acts on — to a time nobody contacted anybody. A wrong
 *     date is worse than a missing one, because it is acted upon.
 *
 *     The nine LeadOps tables therefore live in `leadops-data/`, which
 *     `readCsvFiles` below cannot see: it reads `mock-data/` only. The
 *     separation is structural; this constant exists to say so out loud.
 */
const LEADOPS_DIR = join(ROOT, process.env.LEADOPS_DATA_DIR ?? "leadops-data");

/**
 * The anchor.
 *
 * `S_LIVE` is seeded as `scheduled_at = generation instant - 20 minutes`
 * (see `seed-demo.ts`), so one row recovers the epoch exactly for a dataset
 * committed before `.seed-epoch` existed. After the first run the file is
 * authoritative and this is never needed again.
 */
const S_LIVE = "11111111-1111-4111-8111-000000000007";
const S_LIVE_OFFSET_MS = -20 * 60_000;

/** Anything that looks like a full ISO instant. Dates alone are left alone. */
const ISO = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})/g;

/**
 * ⚠️  TIMESTAMPS THAT ARE NOT PART OF THE CLOCK MUST NOT MOVE.
 *
 *     `T0` (2026-01-01) is the "these people have always existed" marker on
 *     profiles and configuration, and `SEED_TIME` is the same idea. Shifting
 *     those would drift account-creation dates forward every refresh until
 *     somebody's profile was created after the class they attended.
 */
const FIXED_INSTANTS = new Set([
  "2026-01-01T00:00:00.000Z",
  "2026-01-01T00:00:00Z",
]);

function readCsvFiles() {
  if (!existsSync(DATA)) return [];
  return readdirSync(DATA)
    .filter((f) => f.endsWith(".csv"))
    .map((f) => ({ name: f, path: join(DATA, f) }));
}

function currentEpoch(files) {
  if (existsSync(EPOCH_FILE)) {
    const stored = Date.parse(readFileSync(EPOCH_FILE, "utf8").trim());
    if (Number.isFinite(stored)) return { epoch: stored, from: ".seed-epoch" };
  }

  const sessions = files.find((f) => f.name === "sessions.csv");
  if (sessions) {
    for (const line of readFileSync(sessions.path, "utf8").split("\n")) {
      if (!line.includes(S_LIVE)) continue;
      const instants = line.match(ISO);
      if (!instants) continue;
      // The first instant on the row is `scheduled_at`.
      const t = Date.parse(instants[0]);
      if (Number.isFinite(t)) return { epoch: t - S_LIVE_OFFSET_MS, from: "the live-class anchor row" };
    }
  }
  return { epoch: NaN, from: "nothing" };
}

const files = readCsvFiles();
if (files.length === 0) {
  console.error("no mock-data/*.csv to refresh");
  process.exit(1);
}

const { epoch, from } = currentEpoch(files);
if (!Number.isFinite(epoch)) {
  console.error("could not determine the seed epoch — no .seed-epoch and no anchor row");
  process.exit(1);
}

const now = Date.now();
const deltaMs = now - epoch;
const deltaDays = deltaMs / 86_400_000;

console.log(`\n  seed epoch    ${new Date(epoch).toISOString()}  (from ${from})`);
console.log(`  now           ${new Date(now).toISOString()}`);
console.log(`  drift         ${deltaDays.toFixed(2)} days`);
console.log(`  not touched   ${LEADOPS_DIR}  (LeadOps — real dates, never shifted)\n`);

/*
 * !!  THIS WAS 1 DAY, AND BOTH REASONS FOR IT HAVE EXPIRED.
 *
 *     The old note said "under a day of drift changes nothing anybody can
 *     see, and rewriting every CSV would put a large diff in front of a
 *     reviewer". Neither holds now:
 *
 *     · The 12-part mid-flight class (`seed-mixed-milestones.mjs`) spans
 *       about EIGHT HOURS — epoch − 3.5h to epoch + 4.5h. It postdates that
 *       comment. Past roughly 4.5 hours of drift every part has run, the
 *       class correctly reports "Not for sale", and shot 47 fails its READY
 *       contract on all seven device profiles. Sub-day drift is now the most
 *       visible kind.
 *     · `mock-data` is in `.gitignore`, so rewriting the CSVs puts no diff
 *       in front of anyone at all.
 *
 *  !! AND IT MUST NOT BE LARGER THAN THE THRESHOLD `shoot-screens.mjs`
 *     REFUSES TO RUN AT, or the two tools deadlock: at 0.76 days the sweep
 *     blocked and told the operator to run `npm run seed:refresh`, which
 *     answered "the seed clock is current — nothing to do". A guard whose
 *     advice cannot be followed is worse than no guard, because it stops
 *     work AND misdirects it. The two numbers are equal on purpose; keep
 *     them that way.
 */
const STALE_AFTER_DAYS = 0.15;
if (Math.abs(deltaDays) < STALE_AFTER_DAYS) {
  console.log("  ✓ the seed clock is current — nothing to do\n");
  process.exit(0);
}

if (CHECK) {
  console.error(
    `  ✗ the demo seed has drifted ${deltaDays.toFixed(1)} days.\n` +
    `    Classes seeded as upcoming are now in the past, which is a state the\n` +
    `    product should never have to render. Run: npm run seed:refresh\n`
  );
  process.exit(1);
}

let changedFiles = 0, changedStamps = 0;
for (const file of files) {
  const before = readFileSync(file.path, "utf8");
  const after = before.replace(ISO, (match) => {
    if (FIXED_INSTANTS.has(match)) return match;
    const t = Date.parse(match);
    if (!Number.isFinite(t)) return match;
    changedStamps++;
    return new Date(t + deltaMs).toISOString();
  });
  if (after !== before) {
    writeFileSync(file.path, after, "utf8");
    changedFiles++;
  }
}

writeFileSync(EPOCH_FILE, new Date(now).toISOString() + "\n", "utf8");

console.log(`  shifted ${changedStamps} timestamps across ${changedFiles} files`);
console.log(`  wrote   mock-data/.seed-epoch\n`);
console.log("  ✓ the demo dataset now sits relative to today\n");
