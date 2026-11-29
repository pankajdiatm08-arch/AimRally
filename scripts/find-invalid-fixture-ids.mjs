#!/usr/bin/env node
/**
 * WHERE do the non-uuid fixture ids actually live?
 *
 * Two measurements disagreed and both were mine:
 *   · loading `mockStore.rows()` into Postgres rejects rows in 37 tables
 *     with `invalid input syntax for type uuid`
 *   · scanning `mock-data/*.csv` for non-uuid values in uuid columns finds
 *     ZERO
 *
 * Both can be true, because `store.ts` MERGES CSV rows with TypeScript seed
 * constants (`loadTable(...)` then `rows(table).push(...seed[table])`). So
 * the invalid ids would be in the TS seed, not the CSVs — and a repair
 * aimed at the CSVs would have changed nothing while appearing to succeed.
 *
 * This prints the offending values and says which source they came from, so
 * the repair is aimed at the right file.
 *
 * Usage: node scripts/find-invalid-fixture-ids.mjs
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

process.env.MOCK_DATA_DIR = "mock-data";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Which columns are genuinely `uuid`, straight from Postgres.
const { PGlite } = await import("@electric-sql/pglite");
const { pgcrypto } = await import("@electric-sql/pglite/contrib/pgcrypto");
const { pg_trgm } = await import("@electric-sql/pglite/contrib/pg_trgm");
const { PGLITE_SHIM } = await import("./pglite-shim.mjs");

const db = await PGlite.create({ extensions: { pgcrypto, pg_trgm } });
await db.exec(`create schema if not exists extensions;
create extension if not exists pgcrypto;
create extension if not exists pg_trgm;`);
await db.exec(PGLITE_SHIM);
for (const f of readdirSync("supabase/migrations").filter((x) => x.endsWith(".sql")).sort()) {
  await db.exec(readFileSync(join("supabase/migrations", f), "utf8"));
}
const { rows: cols } = await db.query(
  `select table_name, column_name from information_schema.columns
    where table_schema='public' and data_type='uuid'`,
);
await db.close();

const uuidCols = new Map();
for (const c of cols) {
  if (!uuidCols.has(c.table_name)) uuidCols.set(c.table_name, new Set());
  uuidCols.get(c.table_name).add(c.column_name);
}

// What the CSVs alone hold, for each uuid column.
const csvValues = new Map(); // "table.col" -> Set(values)
for (const file of readdirSync("mock-data").filter((f) => f.endsWith(".csv"))) {
  const table = file.replace(/\.csv$/, "");
  const cols = uuidCols.get(table);
  if (!cols) continue;
  const lines = readFileSync(join("mock-data", file), "utf8").split(/\r?\n/);
  if (lines.length < 2) continue;
  const header = lines[0].split(",").map((h) => h.trim());
  const idx = header.map((h, i) => (cols.has(h) ? i : -1)).filter((i) => i >= 0);
  for (const line of lines.slice(1)) {
    if (!line.trim()) continue;
    // Crude split is fine: a uuid never contains a comma or a quote.
    const parts = line.split(",");
    for (const i of idx) {
      const v = (parts[i] ?? "").trim();
      if (!v) continue;
      const key = `${table}.${header[i]}`;
      if (!csvValues.has(key)) csvValues.set(key, new Set());
      csvValues.get(key).add(v);
    }
  }
}

// What the merged store holds.
const { mockStore, TABLE_SCHEMAS } = await import("../src/lib/db/mock/store.ts");

const findings = [];
for (const table of Object.keys(TABLE_SCHEMAS)) {
  const cols = uuidCols.get(table);
  if (!cols) continue;
  let rows;
  try { rows = mockStore.rows(table); } catch { continue; }
  for (const row of rows) {
    for (const col of cols) {
      const v = row[col];
      if (v == null || v === "") continue;
      const s = String(v);
      if (UUID_RE.test(s)) continue;
      const inCsv = csvValues.get(`${table}.${col}`)?.has(s) ?? false;
      findings.push({ table, col, value: s, source: inCsv ? "CSV" : "TypeScript seed" });
    }
  }
}

const bySource = new Map();
for (const f of findings) bySource.set(f.source, [...(bySource.get(f.source) ?? []), f]);

console.log(`\n  ${findings.length} non-uuid value(s) in uuid column(s)\n`);
for (const [source, list] of bySource) {
  const tables = new Set(list.map((f) => f.table));
  console.log(`  ${String(list.length).padStart(4)} from ${source}  (${tables.size} table(s))`);
}

console.log("\n  examples, grouped by table:\n");
const byTable = new Map();
for (const f of findings) byTable.set(f.table, [...(byTable.get(f.table) ?? []), f]);
for (const [table, list] of [...byTable.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 14)) {
  console.log(`    ${table} (${list.length}, ${list[0].source})`);
  for (const f of list.slice(0, 3)) console.log(`        ${f.col} = ${JSON.stringify(f.value)}`);
}
console.log("");
