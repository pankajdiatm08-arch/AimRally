#!/usr/bin/env node
/**
 * ===========================================================================
 *  GIVE EVERY FIXTURE ID A REAL UUID — SIMULTANEOUSLY, ACROSS ALL CSVs
 * ===========================================================================
 *  `mock-data/` has only ever been read by the mock driver, which has no
 *  `uuid` type, so ids were written as whatever was readable: "o1", "r1",
 *  "ord-1", "pol-flex", "cred-bpsc" — and some that LOOK like uuids but are
 *  not, like `00000000-0000-4000-8000-0000000000p1` (a `p` in a hex field).
 *
 *  Loading the dataset into real Postgres rejected rows in 37 tables for
 *  exactly this reason. That is not only a test problem: the same data
 *  cannot seed a QA project either.
 *
 *  ---- THE THREE THINGS THAT MAKE THIS SAFE ------------------------------
 *
 *  !!  1. ONE SIMULTANEOUS REWRITE, NOT A TABLE AT A TIME.
 *
 *      `payment_orders.session_id` points at `sessions.id`; `refunds.order_id`
 *      points at `payment_orders.id`. Remapping one table at a time breaks
 *      every reference into it until the rest catch up, and a crash midway
 *      leaves a dataset that is half-migrated and silently wrong. So: read
 *      everything, compute the whole mapping, then write.
 *
 *  !!  2. THE NEW IDS ARE DERIVED, NOT RANDOM.
 *
 *      A random uuid per run means every re-run produces a different
 *      dataset and an unreadable diff. These are a SHA-256 of the original
 *      token, shaped into a v4-looking uuid — so the same input always
 *      yields the same output, the script is idempotent, and re-running it
 *      changes nothing.
 *
 *  !!  3. REPLACEMENT IS BY WHOLE-CELL MATCH, NEVER SUBSTRING.
 *
 *      A substring pass would rewrite "o1" inside "topic-o1x" and inside
 *      free text. Only a cell whose ENTIRE value equals a mapped token is
 *      replaced, in every column of every file — because a bad id appears
 *      in uuid columns in one table and in text columns elsewhere.
 *
 *  !!  AND THE MAPPING IS SAVED. `mock-data/.uuid-remap.json` records
 *      old -> new, so anybody reading a scenario that mentions "o1" can
 *      still find the row, and a future migration can reverse this.
 *
 *  Usage:
 *    node scripts/remap-fixture-uuids.mjs            # dry run, reports only
 *    node scripts/remap-fixture-uuids.mjs --apply    # rewrites the CSVs
 */
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";

const APPLY = process.argv.includes("--apply");
const DIR = "mock-data";
const MAP_FILE = join(DIR, ".uuid-remap.json");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A cell that is trying to be an id. Deliberately narrow: it must look like
 * a bare token, so free text, dates, JSON and prose are never candidates.
 * `-` and `_` are allowed because "ord-1" and "pol_flex" are exactly the
 * shapes in the data.
 */
const TOKEN_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,60}$/;

/** Deterministic, v4-shaped, derived from the original token. */
function derivedUuid(token) {
  const h = createHash("sha256").update(`mentorpool-fixture-id:${token}`).digest();
  const b = Buffer.from(h.subarray(0, 16));
  b[6] = (b[6] & 0x0f) | 0x40; // version 4
  b[8] = (b[8] & 0x3f) | 0x80; // RFC variant
  const s = b.toString("hex");
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}

/* -- a CSV reader/writer that survives quoted commas and embedded JSON ---- */

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; }
        else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"') { quoted = true; continue; }
    if (ch === ",") { row.push(cell); cell = ""; continue; }
    if (ch === "\r") continue;
    if (ch === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; continue; }
    cell += ch;
  }
  // A trailing cell with no newline is still a cell.
  if (cell !== "" || row.length > 0) { row.push(cell); rows.push(row); }
  return rows;
}

function writeCell(v) {
  // Quote only when required, so the diff stays minimal and reviewable.
  if (v === "") return "";
  if (/[",\r\n]/.test(v)) return `"${v.replace(/"/g, '""')}"`;
  return v;
}

function toCsv(rows) {
  return rows.map((r) => r.map(writeCell).join(",")).join("\n") + "\n";
}

/* -- pass 1: find every id-shaped cell that is not a uuid ----------------- */

const files = readdirSync(DIR).filter((f) => f.endsWith(".csv"));
const parsed = new Map();
/** token -> { count, files:Set, columns:Set } */
const candidates = new Map();

/**
 * !!  WHICH COLUMNS ARE `uuid` IS ASKED OF POSTGRES, NOT GUESSED FROM NAMES.
 *
 *     The first version matched column NAMES — `id`, `*_id` — and the dry
 *     run showed what that would have destroyed:
 *
 *       · `audit_log.entity_id` is TEXT, and holds values like
 *         "enablePayments" — the flag key that a flag-change audit row is
 *         ABOUT. 69 of them. Rewriting those to uuids would have wrecked
 *         the audit trail and every scenario that asserts on it.
 *       · `analytics_settings.id` and `commitment_settings.id` are BIGINT
 *         identity columns holding 1, 2, 3. Rewriting those to uuids would
 *         simply have broken them.
 *
 *     1172 "tokens" were found; almost none were ids needing a uuid. Only
 *     a column whose real `data_type` is `uuid` can hold one, so that is
 *     the only place this script may touch — the same discipline the CSV
 *     loader already uses for ARRAY columns.
 */
async function uuidColumnsFromPostgres() {
  const { PGlite } = await import("@electric-sql/pglite");
  const { pgcrypto } = await import("@electric-sql/pglite/contrib/pgcrypto");
  const { pg_trgm } = await import("@electric-sql/pglite/contrib/pg_trgm");
  const { PGLITE_SHIM } = await import("./pglite-shim.mjs");

  const db = await PGlite.create({ extensions: { pgcrypto, pg_trgm } });
  await db.exec(`
    create schema if not exists extensions;
    create extension if not exists pgcrypto;
    create extension if not exists pg_trgm;
  `);
  await db.exec(PGLITE_SHIM);
  const migrations = readdirSync("supabase/migrations").filter((f) => f.endsWith(".sql")).sort();
  for (const file of migrations) {
    await db.exec(readFileSync(join("supabase/migrations", file), "utf8"));
  }
  const { rows } = await db.query(
    `select table_name, column_name from information_schema.columns
      where table_schema = 'public' and data_type = 'uuid'`,
  );
  await db.close();

  const byTable = new Map();
  for (const r of rows) {
    if (!byTable.has(r.table_name)) byTable.set(r.table_name, new Set());
    byTable.get(r.table_name).add(r.column_name);
  }
  return byTable;
}

const uuidCols = await uuidColumnsFromPostgres();
console.log(`\n  Postgres reports uuid columns in ${uuidCols.size} table(s)`);

for (const file of files) {
  const rows = parseCsv(readFileSync(join(DIR, file), "utf8"));
  if (rows.length < 2) continue;
  parsed.set(file, rows);
  const header = rows[0];
  const table = file.replace(/\.csv$/, "");
  const real = uuidCols.get(table);
  if (!real) continue;
  const idCols = header.map((h, i) => (real.has(h.trim()) ? i : -1)).filter((i) => i >= 0);
  if (idCols.length === 0) continue;

  for (const row of rows.slice(1)) {
    for (const i of idCols) {
      const v = (row[i] ?? "").trim();
      if (!v || UUID_RE.test(v)) continue;
      if (!TOKEN_RE.test(v)) continue;
      if (!candidates.has(v)) candidates.set(v, { count: 0, files: new Set(), columns: new Set() });
      const c = candidates.get(v);
      c.count++;
      c.files.add(file);
      c.columns.add(`${file}:${header[i]}`);
    }
  }
}

/* -- pass 2: build the mapping and rewrite every cell that matches -------- */

const mapping = {};
for (const token of [...candidates.keys()].sort()) mapping[token] = derivedUuid(token);

let cellsChanged = 0;
const filesTouched = new Set();

for (const [file, rows] of parsed) {
  let changed = false;
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    for (let c = 0; c < row.length; c++) {
      const v = row[c];
      if (v == null) continue;
      const hit = mapping[v.trim()];
      // Whole-cell equality only. See the header: substring replacement
      // would rewrite "o1" inside unrelated text.
      if (hit && v.trim() === v) {
        row[c] = hit;
        cellsChanged++;
        changed = true;
      }
    }
  }
  if (changed) filesTouched.add(file);
}

/* -- report -------------------------------------------------------------- */

console.log(`\n  ${files.length} CSV file(s) scanned`);
console.log(`  ${candidates.size} distinct non-uuid id token(s) found`);
console.log(`  ${cellsChanged} cell(s) would change across ${filesTouched.size} file(s)\n`);

const byShape = new Map();
for (const [token] of candidates) {
  const shape =
    /^[0-9a-f-]+$/i.test(token) && token.includes("-") ? "uuid-shaped but invalid hex"
    : /^[a-z]+-?\d+$/i.test(token) ? "short code (o1, ord-1)"
    : "other token";
  byShape.set(shape, [...(byShape.get(shape) ?? []), token]);
}
for (const [shape, tokens] of [...byShape.entries()].sort((a, b) => b[1].length - a[1].length)) {
  console.log(`  ${String(tokens.length).padStart(4)}  ${shape}`);
  console.log(`        e.g. ${tokens.slice(0, 6).join(", ")}`);
}

console.log("\n  most-referenced tokens:");
for (const [token, c] of [...candidates.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 10)) {
  console.log(`    ${String(c.count).padStart(4)}x  ${token.padEnd(42)} -> ${mapping[token]}`);
  console.log(`           in ${[...c.files].slice(0, 4).join(", ")}${c.files.size > 4 ? ` (+${c.files.size - 4})` : ""}`);
}

if (!APPLY) {
  console.log("\n  DRY RUN — nothing written. Re-run with --apply to rewrite.\n");
  process.exit(0);
}

for (const file of filesTouched) {
  writeFileSync(join(DIR, file), toCsv(parsed.get(file)), "utf8");
}
writeFileSync(MAP_FILE, JSON.stringify(mapping, null, 2), "utf8");

console.log(`\n  WROTE ${filesTouched.size} file(s); mapping saved to ${MAP_FILE}`);
console.log("  Re-running is a no-op: the ids are derived, so the same input yields the same output.\n");
