#!/usr/bin/env node
/**
 * â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
 *  mock:reset â€” re-seed the offline dataset
 * â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
 *  âš ï¸  THE GAP THIS CLOSES IS SUBTLE AND HAS BITTEN TWICE.
 *
 *      `mock-data/*.csv` is written on first run and then never
 *      overwritten, which is correct â€” those files are the demo you are
 *      about to show someone, and a test run or a restart must not clobber
 *      them. Config tables are topped up (new feature flags reach an
 *      existing checkout); DATA tables deliberately are not.
 *
 *      The consequence: every new demo persona or fixture added to
 *      seed-demo.ts is INVISIBLE on any machine that has run the app
 *      before. It looks exactly like a broken feature â€” the page 404s, the
 *      new sign-in persona resolves to nobody â€” and the code is fine.
 *
 *      Found by smoke test, twice. Now it has a documented fix.
 *
 *  Destructive, so it refuses to run anywhere it could matter: production,
 *  or against a real database.
 */
import { existsSync, readdirSync, rmSync, statSync } from "fs";
import { join, relative, isAbsolute } from "path";

const ROOT = process.cwd();
const DIR = join(ROOT, process.env.MOCK_DATA_DIR ?? "mock-data");

/**
 * âš ï¸  NOT IN SCOPE, AND DELIBERATELY UNREACHABLE FROM HERE.
 *
 *     The nine LeadOps tables live in `leadops-data/`, outside this
 *     directory, because they hold real leads â€” names, emails, phone
 *     numbers, and the record of who was contacted. The warning below
 *     ("re-seeded on the next boot") is true of fixtures and FALSE of
 *     those. Separation is by directory rather than by a skip-list here,
 *     because a skip-list is one forgotten `continue` away from failing.
 *
 *     If you are "tidying up" and thinking of moving them back: don't.
 *     `src/lib/db/leadopsProtection.test.ts` fails if you do.
 */
const LEADOPS_DIR = join(ROOT, process.env.LEADOPS_DATA_DIR ?? "leadops-data");

const force = process.argv.includes("--force");
const keepStorage = !process.argv.includes("--all");

const red = (s) => `\x1b[31m${s}\x1b[0m`;
const green = (s) => `\x1b[32m${s}\x1b[0m`;
const yellow = (s) => `\x1b[33m${s}\x1b[0m`;

// â”€â”€ Refuse where it could matter â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const appEnv = (process.env.NEXT_PUBLIC_APP_ENV ?? "").trim().toLowerCase();
if (["prod", "production", "live"].includes(appEnv)) {
  console.error(red("\nRefusing to run: NEXT_PUBLIC_APP_ENV looks like production.\n"));
  process.exit(1);
}

const driver = (process.env.DB_DRIVER ?? "mock").trim().toLowerCase();
if (driver === "supabase") {
  console.error(
    red("\nRefusing to run: DB_DRIVER=supabase.") +
    " This only ever touches the CSV mock â€” it would do nothing here, and\n" +
    "a command that silently does nothing is worse than one that refuses.\n"
  );
  process.exit(1);
}

/**
 * Refuse rather than warn if the two directories have been made to
 * overlap â€” at that point "reset the fixtures" and "delete the leads" are
 * the same command, and no notice printed afterwards would help.
 */
function inside(parent, target) {
  const rel = relative(parent, target);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}
if (inside(DIR, LEADOPS_DIR)) {
  console.error(
    red(`\nRefusing to run: the LeadOps store (${LEADOPS_DIR}) is inside ${DIR}.`) +
    "\nThose CSVs hold real leads and are not re-seedable. Move them out, or\n" +
    "point LEADOPS_DATA_DIR somewhere outside the mock dataset.\n"
  );
  process.exit(1);
}

if (!existsSync(DIR)) {
  console.log(green(`\nNothing to do â€” ${DIR} does not exist yet. It will be seeded on next boot.\n`));
  process.exit(0);
}

const csvs = readdirSync(DIR).filter((f) => f.endsWith(".csv"));

if (csvs.length === 0) {
  console.log(green("\nNo CSVs present. The dataset will be seeded on next boot.\n"));
  process.exit(0);
}

/** Printed on every path, so the boundary is visible even in a refusal. */
const outOfScope = () =>
  `\nNOT touched: ${LEADOPS_DIR} â€” the nine LeadOps tables (leads, contacts,\n` +
  "activities, outreach, scores) live outside this directory because real\n" +
  "leads are not re-seedable. Nothing in this script can reach them.\n";

if (!force) {
  console.log(yellow(`\nThis will DELETE ${csvs.length} CSV file(s) in ${DIR}.`));
  console.log("They are re-seeded from SEED_DATA + seed-demo.ts on the next boot.");
  console.log(outOfScope());
  console.log(
    yellow("\nAnything you edited by hand in Excel is lost.") +
    " If that dataset matters, copy the folder first.\n"
  );
  console.log("Re-run with --force to go ahead:\n");
  console.log("    npm run mock:reset -- --force\n");
  console.log("Add --all to remove uploaded files under mock-data/storage/ too.\n");
  process.exit(1);
}

let removed = 0;
for (const file of csvs) {
  rmSync(join(DIR, file));
  removed++;
}

let storageNote = "";
const storageDir = join(DIR, "storage");
if (!keepStorage && existsSync(storageDir) && statSync(storageDir).isDirectory()) {
  rmSync(storageDir, { recursive: true, force: true });
  storageNote = " Uploaded files removed too.";
} else if (existsSync(storageDir)) {
  storageNote = " Uploaded files under storage/ kept (use --all to remove them).";
}

console.log(
  green(`\nâœ“ Removed ${removed} CSV file(s).`) +
  `${storageNote}\n\nRestart the dev server and the dataset re-seeds, including any\n` +
  "personas or fixtures added to seed-demo.ts since the last reset.\n" +
  outOfScope()
);
