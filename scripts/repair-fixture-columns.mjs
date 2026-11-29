#!/usr/bin/env node
/**
 * ===========================================================================
 *  THE TWO GENUINE FIXTURE GAPS, REPAIRED IN THE DATA
 * ===========================================================================
 *  After the loader stopped sending explicit `null` to columns that have
 *  defaults, exactly two real problems remained out of the original "12
 *  tables missing NOT NULL columns" — the other ten were never broken.
 *
 *  !!  BOTH ARE FIXED IN THE CSV, NOT IN THE LOADER.
 *
 *      A proposed alternative special-cased them inside `seedCsv.ts`:
 *
 *          if (tableName === "payment_orders" && !row.payer_user_id)
 *            row.payer_user_id = "00000000-0000-0000-0000-000000000000";
 *
 *      That hides the defect instead of fixing it. The CSV stays wrong, so
 *      the MOCK driver still serves orders with no payer, a QA seed still
 *      fails, and only this one loader papers over it. Worse, that uuid
 *      exists in no `profiles` row and `payer_user_id` is
 *      `references public.profiles(id)` — it inserts only because FK checks
 *      are off during a bulk load, leaving a referentially broken row that
 *      breaks the moment a real project enforces the constraint. On a money
 *      table.
 *
 *  ---- 1. payment_orders.payer_user_id -----------------------------------
 *
 *  Migration 024 added the column and states the rule in its own comment:
 *
 *      -- Every existing order was paid by its learner. Backfill before the
 *      update public.payment_orders set payer_user_id = learner_id
 *       where payer_user_id is null;
 *
 *  The fixture predates that backfill, so it does exactly the same thing.
 *  `learner_id` is a real profile, so the reference holds.
 *
 *  ---- 2. mentor_profiles.service_status ---------------------------------
 *
 *  One row holds `not_serving`, which is not a member of
 *  `('selected_not_joined','serving','retired','private','student')`.
 *
 *  !!  `private`, NOT `retired`, AND THE DIFFERENCE IS A CLAIM ABOUT A
 *      PERSON. `retired` asserts prior government service that ended. The
 *      data only says this qualifier is not serving, which is exactly what
 *      `private` means. Choosing `retired` would invent a service history
 *      on a VERIFICATION field — the one place in this schema where an
 *      invented value becomes a false credential.
 *
 *  Idempotent: re-running changes nothing.
 *
 *  Usage:
 *    node scripts/repair-fixture-columns.mjs          # dry run
 *    node scripts/repair-fixture-columns.mjs --apply
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const APPLY = process.argv.includes("--apply");
const DIR = "mock-data";

/** Minimal CSV that survives quoted commas — the fixtures contain JSON. */
function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else cell += ch;
      continue;
    }
    if (ch === '"') { quoted = true; continue; }
    if (ch === ",") { row.push(cell); cell = ""; continue; }
    if (ch === "\r") continue;
    if (ch === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; continue; }
    cell += ch;
  }
  if (cell !== "" || row.length > 0) { row.push(cell); rows.push(row); }
  return rows;
}
const quote = (v) => (v !== "" && /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const toCsv = (rows) => rows.map((r) => r.map(quote).join(",")).join("\n") + "\n";

const changes = [];

/* -- 1. payer_user_id = learner_id --------------------------------------- */
{
  const file = "payment_orders.csv";
  const rows = parseCsv(readFileSync(join(DIR, file), "utf8"));
  const head = rows[0].map((h) => h.trim());
  const payer = head.indexOf("payer_user_id");
  const learner = head.indexOf("learner_id");
  if (payer < 0 || learner < 0) {
    console.log(`  ! ${file}: expected payer_user_id and learner_id columns`);
  } else {
    let n = 0;
    for (const row of rows.slice(1)) {
      if ((row[payer] ?? "").trim() === "" && (row[learner] ?? "").trim() !== "") {
        row[payer] = row[learner];
        n++;
      }
    }
    if (n > 0) changes.push({ file, rows, note: `${n} row(s): payer_user_id = learner_id (per migration 024)` });
    else console.log(`  = ${file}: already backfilled`);
  }
}

/* -- 2. not_serving -> private ------------------------------------------- */
{
  const file = "mentor_profiles.csv";
  const rows = parseCsv(readFileSync(join(DIR, file), "utf8"));
  const head = rows[0].map((h) => h.trim());
  const col = head.indexOf("service_status");
  if (col < 0) {
    console.log(`  ! ${file}: no service_status column`);
  } else {
    let n = 0;
    for (const row of rows.slice(1)) {
      if ((row[col] ?? "").trim() === "not_serving") { row[col] = "private"; n++; }
    }
    if (n > 0) changes.push({ file, rows, note: `${n} row(s): service_status "not_serving" -> "private"` });
    else console.log(`  = ${file}: no "not_serving" values left`);
  }
}

console.log("");
for (const c of changes) console.log(`  ${APPLY ? "WRITE" : "would change"}  ${c.file.padEnd(22)} ${c.note}`);
if (changes.length === 0) console.log("  nothing to change — the fixtures already satisfy both constraints");

if (!APPLY) {
  console.log("\n  DRY RUN — nothing written. Re-run with --apply.\n");
  process.exit(0);
}
for (const c of changes) writeFileSync(join(DIR, c.file), toCsv(c.rows), "utf8");
console.log(`\n  wrote ${changes.length} file(s)\n`);
