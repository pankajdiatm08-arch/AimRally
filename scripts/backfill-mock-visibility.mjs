#!/usr/bin/env node
/**
 * The mock-side half of migration 148's `add column ... default 'public'`.
 *
 * ⚠️  A COLUMN DEFAULT IS A BACKFILL IN POSTGRES AND NOTHING IN THE MOCK.
 *
 *     `alter table ... add column visibility text not null default 'public'`
 *     gives every existing row the value. The CSV store has no such
 *     mechanism: the header gains a column and every existing row has an
 *     empty cell, which fails `.eq("visibility","public")` — so the entire
 *     public catalogue would have gone empty offline while looking perfectly
 *     fine on Postgres. Found by a reconnaissance sweep before it shipped,
 *     not by a test.
 *
 *     This writes the same value the database default would have written, to
 *     the three tables 148 touches.
 *
 * Idempotent: rows that already carry a value are left alone.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const TABLES = ["sessions", "campaigns", "session_series"];
const DIR = join(process.cwd(), "mock-data");

/** Proper CSV parsing — bodies contain commas, and a naive split misaligns. */
function parseCsv(text) {
  const rows = [];
  let row = [], field = "", inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false; }
      else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else if (c !== "\r") field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows;
}
const quote = (v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

for (const table of TABLES) {
  const path = join(DIR, `${table}.csv`);
  if (!existsSync(path)) { console.log(`${table}: no file, skipped`); continue; }

  const rows = parseCsv(readFileSync(path, "utf8")).filter((r) => r.length > 1 || (r[0] ?? "").length);
  if (rows.length < 1) { console.log(`${table}: empty`); continue; }

  const header = rows[0];
  let at = header.indexOf("visibility");
  let added = 0, filled = 0;

  if (at === -1) {
    // Appended, matching the convention in mock/store.ts: new columns go at
    // the END so a file written before the change still loads positionally.
    header.push("visibility");
    at = header.length - 1;
    added = 1;
  }

  for (const r of rows.slice(1)) {
    while (r.length < header.length) r.push("");
    if (!r[at]) { r[at] = "public"; filled++; }
  }

  writeFileSync(path, rows.map((r) => r.map(quote).join(",")).join("\n") + "\n", { encoding: "utf8" });
  console.log(`${table}: ${added ? "column added, " : ""}${filled} row(s) set to public, ${rows.length - 1} total`);
}
