#!/usr/bin/env node
/** Insert ONE sessions row into real Postgres and say exactly what happens. */
process.env.MOCK_DATA_DIR = "mock-data";

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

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

const { TABLE_SCHEMAS } = await import("../src/lib/db/mock/store.ts");
const { loadTable } = await import("../src/lib/db/mock/persist.ts");

const schema = TABLE_SCHEMAS.sessions;
const rows = loadTable("sessions", schema) ?? [];
console.log(`\n  loaded ${rows.length} sessions row(s) from the CSV`);

const { rows: cols } = await db.query(
  `select column_name, data_type from information_schema.columns
    where table_schema='public' and table_name='sessions'`,
);
const present = new Set(cols.map((c) => c.column_name));
const arrayCols = new Set(cols.filter((c) => c.data_type === "ARRAY").map((c) => c.column_name));
const usable = schema.filter((c) => present.has(c.name));
console.log(`  declared ${schema.length} cols; ${usable.length} exist in Postgres`);
console.log(`  declared-but-absent: ${schema.filter((c) => !present.has(c.name)).map((c) => c.name).join(", ") || "(none)"}`);

const row = rows[0];
const names = usable.map((c) => `"${c.name}"`).join(", ");
const placeholders = usable.map((_, i) => `$${i + 1}`).join(", ");
const values = usable.map((c) => {
  const v = row[c.name];
  if (v === undefined || v === null || (v === "" && c.type !== "string")) return null;
  if (arrayCols.has(c.name)) return Array.isArray(v) ? v : typeof v === "string" && v.startsWith("[") ? JSON.parse(v) : [v];
  if (c.type === "json") return typeof v === "string" ? v : JSON.stringify(v);
  return v;
});

await db.exec("set session_replication_role = replica");

console.log("\n  --- attempt 1: plain insert, no ON CONFLICT ---");
try {
  const r = await db.query(
    `insert into public.sessions (${names}) values (${placeholders}) returning id`,
    values,
  );
  console.log(`  inserted, returning ${r.rows.length} row(s): ${JSON.stringify(r.rows[0])}`);
} catch (e) {
  console.log(`  REFUSED: ${e.code ?? "?"} ${String(e.message).split("\n")[0]}`);
  const detail = e.detail ?? e.hint;
  if (detail) console.log(`  detail: ${detail}`);
}

const after = await db.query("select count(*)::int as n from public.sessions");
console.log(`\n  sessions now holds ${after.rows[0].n} row(s)`);
await db.close();
