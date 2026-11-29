#!/usr/bin/env node
/**
 * Load the SHIPPED demo dataset into real Postgres and report what it rejects.
 *
 * Runs standalone, with `MOCK_DATA_DIR` set before anything imports the mock
 * store — which is the whole point. The same check inside vitest measured
 * something else: `vitest.config.ts` sets `MOCK_DATA_DIR=".vitest-mock-data"`
 * (deliberately, so a test run cannot overwrite the demo data), the store is
 * a module singleton, and test files can share a worker — so by the time an
 * in-test override was applied, tables had already been loaded from the
 * scratch directory. The result was a claim about TEST RESIDUE presented as
 * a claim about the shipped fixtures.
 *
 * Set the environment before the import, in its own process, and the
 * question has one answer.
 *
 * Usage: npx tsx scripts/check-fixtures-against-postgres.mjs [dir]
 */
process.env.MOCK_DATA_DIR = process.argv[2] ?? "mock-data";

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const { PGlite } = await import("@electric-sql/pglite");
const { pgcrypto } = await import("@electric-sql/pglite/contrib/pgcrypto");
const { pg_trgm } = await import("@electric-sql/pglite/contrib/pg_trgm");
const { PGLITE_SHIM } = await import("./pglite-shim.mjs");

console.log(`\n  dataset: ${process.env.MOCK_DATA_DIR}\n`);

const db = await PGlite.create({ extensions: { pgcrypto, pg_trgm } });
await db.exec(`create schema if not exists extensions;
create extension if not exists pgcrypto;
create extension if not exists pg_trgm;`);
await db.exec(PGLITE_SHIM);
for (const f of readdirSync("supabase/migrations").filter((x) => x.endsWith(".sql")).sort()) {
  await db.exec(readFileSync(join("supabase/migrations", f), "utf8"));
}
await db.exec(`
  grant usage on schema public to anon, authenticated, service_role;
  grant select, insert, update, delete on all tables in schema public to authenticated, service_role;
  grant usage, select on all sequences in schema public to authenticated, service_role;
`);

const { seedFromMockData } = await import("../src/lib/db/pglite/seedCsv.ts");
const report = await seedFromMockData(db);

// Row counts for the tables the customer journeys actually need, because
// "1616 rows loaded" says nothing about whether there is a class to join.
const KEY_TABLES = [
  "profiles", "role_memberships", "sessions", "campaigns", "payment_orders",
  "verticals", "feature_flags", "institutions", "cohorts", "published_notes",
];
const counts = [];
for (const t of KEY_TABLES) {
  try {
    const { rows } = await db.query(`select count(*)::int as n from public."${t}"`);
    counts.push(`${t}=${rows[0].n}`);
  } catch { counts.push(`${t}=?`); }
}
await db.close();
console.log(`\n  key tables: ${counts.join("  ")}`);

const byClass = new Map();
for (const s of report.skipped) {
  const kind =
    /invalid input syntax for type uuid/.test(s.reason) ? "invalid uuid" :
    /violates not-null/.test(s.reason) ? "missing NOT NULL column" :
    /violates check constraint/.test(s.reason) ? "CHECK violation" :
    /violates foreign key/.test(s.reason) ? "foreign key" :
    /malformed array/.test(s.reason) ? "array encoding" :
    /no such table/.test(s.reason) ? "table not in Postgres" :
    /no columns in common/.test(s.reason) ? "no shared columns" : "other";
  byClass.set(kind, [...(byClass.get(kind) ?? []), s]);
}

console.log(`  loaded ${report.rows} row(s) across ${report.tables} table(s)`);
console.log(`  ${report.skipped.length} table(s) had rejected rows\n`);
for (const [kind, list] of [...byClass.entries()].sort((a, b) => b[1].length - a[1].length)) {
  console.log(`  ${String(list.length).padStart(3)}  ${kind}`);
  for (const s of list.slice(0, 4)) {
    console.log(`         ${s.table}${s.rejected ? ` (${s.rejected} row(s))` : ""}: ${s.reason.slice(0, 110)}`);
  }
  if (list.length > 4) console.log(`         … and ${list.length - 4} more`);
}
console.log("");
process.exit(byClass.has("invalid uuid") ? 1 : 0);
