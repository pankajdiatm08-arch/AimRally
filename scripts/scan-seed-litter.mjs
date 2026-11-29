/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE COMMITTED SEED IS A DATASET, NOT A SCRATCHPAD
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  19 OF 24 SEEDED POOLS WERE `Journey pool <timestamp>`.
 *
 *      The partner demand feed — the screen that demonstrates this
 *      product's whole differentiator — was 79% test artifacts. An
 *      external reviewer flagged it as too noisy to judge for ranking or
 *      dedupe quality, and they were right: the feed was fine, the data
 *      was litter.
 *
 *      `journey-ui.mjs` creates a pool per run. Against the MOCK driver
 *      every write persists to `mock-data/`, so each run left a row in the
 *      committed fixture. Nothing was wrong with any single run; the
 *      damage was cumulative and invisible, because a slightly longer list
 *      looks like a slightly longer list.
 *
 *  ⚠️  THIS DETECTS RATHER THAN CLEANS, AND THAT IS THE POINT. Deleting
 *      the rows once fixes today. A check that FAILS stops the next
 *      hundred runs from rebuilding the pile, and it is the same lesson as
 *      `verify:seed-clock`: a fixture nobody verifies drifts until
 *      somebody notices it in a screenshot.
 *
 *      Run it after any journey or probe session, and before packaging.
 *
 *      node scripts/scan-seed-litter.mjs
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const DIR = join(process.cwd(), "mock-data");

/**
 * Names a real dataset would never contain. Deliberately anchored and
 * specific — a loose `/test/i` would match "Test automation", which is a
 * genuine SDET vertical, and a checker that flags real data gets muted.
 */
const LITTER = [
  /^Journey pool /,
  /^Journey /,
  /^Probe /,
  /^probe:/,
  /^Test pool /,
  /^zz-/,
  /\b\d{13}\b/,        // a raw epoch-millisecond timestamp in a human field
];

/** Columns that hold something a human would read. */
const HUMAN_COLUMNS = new Set([
  "title", "display_name", "full_name", "label", "name", "subject", "headline",
]);

function parse(src) {
  const rows = []; let row = []; let field = ""; let q = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\r") { /* skip */ }
    else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const findings = [];

for (const file of readdirSync(DIR)) {
  if (!file.endsWith(".csv")) continue;

  const rows = parse(readFileSync(join(DIR, file), "utf8"));
  if (rows.length < 2) continue;

  const header = rows[0];
  const watched = header
    .map((name, i) => [name, i])
    .filter(([name]) => HUMAN_COLUMNS.has(String(name)));

  if (watched.length === 0) continue;

  for (const row of rows.slice(1)) {
    for (const [name, i] of watched) {
      const value = row[i] ?? "";
      const rule = LITTER.find((re) => re.test(value));
      if (rule) findings.push({ file, column: name, value: value.slice(0, 60) });
    }
  }
}

if (findings.length === 0) {
  console.log("\n✓ no test litter in mock-data/ — the seed reads as a real dataset\n");
  process.exit(0);
}

/* Grouped, because one bad journey run leaves dozens of identical rows. */
const byFile = new Map();
for (const f of findings) {
  byFile.set(f.file, [...(byFile.get(f.file) ?? []), f]);
}

console.log(`\n  ${findings.length} litter row(s) in the committed seed:\n`);
for (const [file, list] of byFile) {
  console.log(`    ${file}  (${list.length})`);
  for (const f of list.slice(0, 5)) console.log(`      ${f.column}: ${f.value}`);
  if (list.length > 5) console.log(`      … and ${list.length - 5} more`);
}
console.log(
  `\n  These came from a journey or probe run writing through the MOCK driver,\n` +
  `  which persists to mock-data/. Remove them — and their dependent rows —\n` +
  `  before packaging. A demand feed that is mostly test rows cannot be\n` +
  `  judged for relevance by anybody, including you.\n`
);
process.exit(1);
