/**
 * ═══════════════════════════════════════════════════════════════════════
 *  leadops:checkpoint — append a full snapshot to each journal
 * ═══════════════════════════════════════════════════════════════════════
 *  The journal grows itself: every write through `saveTable` appends a
 *  line before touching the CSV. But a CSV that already exists and has
 *  not been written since the journal was introduced has NO journal at
 *  all, so losing it would lose everything.
 *
 *  This appends one `snapshot` line per protected table whose current
 *  content is not already the journal's latest state. Idempotent, so it
 *  is safe to run before anything risky — a migration, a restore, a
 *  machine move.
 *
 *  ⚠️  IT ONLY EVER APPENDS. There is no prune, no compaction and no
 *      `--clean`. Anything that removed journal lines would remove the
 *      only copy of a row the CSV has already lost.
 *
 *  Usage:
 *    npm run leadops:checkpoint
 *    npm run leadops:checkpoint -- --verify   report only, exit 1 if a
 *                                             journal cannot rebuild its CSV
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { LEADOPS_TABLES, leadopsDataDir } from "../src/lib/db/dataDirs";
import {
  appendJournalEntry,
  buildJournalEntry,
  digestOf,
  rebuildCsvFromJournal,
  readJournalEntries,
  splitCsvRecords,
} from "../src/lib/db/leadopsJournal";

const VERIFY = process.argv.includes("--verify");
const dir = leadopsDataDir();

console.log(`\n  LeadOps store   ${dir}`);
console.log(`  mode            ${VERIFY ? "verify (no writes)" : "checkpoint"}\n`);

let appended = 0;
let alreadyCurrent = 0;
let missing = 0;
let failures = 0;

for (const table of LEADOPS_TABLES) {
  const csvPath = join(dir, `${table}.csv`);
  if (!existsSync(csvPath)) {
    console.log(`  ·  ${table.padEnd(22)} no CSV yet`);
    missing++;
    continue;
  }

  const csv = readFileSync(csvPath, "utf8");
  const records = splitCsvRecords(csv);
  if (records.length === 0) {
    console.log(`  ✗  ${table.padEnd(22)} CSV has no header line`);
    failures++;
    continue;
  }
  const currentDigest = digestOf(records[0]!, records.slice(1));

  const { entries, corruptLines } = readJournalEntries(table, dir);
  const last = entries[entries.length - 1];

  if (corruptLines > 0) {
    // Reported, never repaired in place: a torn line is evidence.
    console.log(`  !  ${table.padEnd(22)} ${corruptLines} unreadable journal line(s)`);
  }

  if (last && last.digest === currentDigest) {
    const replay = rebuildCsvFromJournal(table, dir);
    const ok = replay?.digestMatches === true;
    if (!ok) failures++;
    console.log(
      `  ${ok ? "✓" : "✗"}  ${table.padEnd(22)} journalled, ` +
      `${entries.length} entr${entries.length === 1 ? "y" : "ies"}, ` +
      `replay ${ok ? "matches" : "DOES NOT MATCH"}`,
    );
    alreadyCurrent++;
    continue;
  }

  if (VERIFY) {
    console.log(
      `  ✗  ${table.padEnd(22)} CSV is ahead of the journal ` +
      `(${records.length - 1} row(s) not recorded)`,
    );
    failures++;
    continue;
  }

  appendJournalEntry(dir, buildJournalEntry(table, null, csv));
  const replay = rebuildCsvFromJournal(table, dir);
  const ok = replay?.digestMatches === true;
  if (!ok) failures++;
  console.log(
    `  +  ${table.padEnd(22)} snapshot of ${records.length - 1} row(s), ` +
    `replay ${ok ? "matches" : "DOES NOT MATCH"}`,
  );
  appended++;
}

console.log(
  `\n  ${appended} snapshot(s) appended · ${alreadyCurrent} already current · ` +
  `${missing} table(s) with no CSV · ${failures} failure(s)\n`,
);

process.exit(failures > 0 ? 1 : 0);
