#!/usr/bin/env node
/**
 * WHERE DID 210 TABLES COME FROM?
 *
 * The question "is this too many tables" is usually asked about normalisation
 * and is almost never about normalisation. Postgres does not care how many
 * tables a schema has — query cost is driven by indexes, row counts and query
 * shape. The cost of many tables is paid by PEOPLE, not the engine.
 *
 * So this does not argue. It measures which migrations added the tables, and
 * how many of them belong to features that are behind a flag nobody has
 * switched on — because if the count is a problem, that is where it lives.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const DIR = "supabase/migrations";
const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();

const byMigration = [];
const allTables = new Set();
for (const f of files) {
  const sql = readFileSync(join(DIR, f), "utf8");
  const tables = [...sql.matchAll(/create table (?:if not exists )?public\.([a-z0-9_]+)/gi)].map((m) => m[1]);
  for (const t of tables) allTables.add(t);
  if (tables.length) byMigration.push({ n: Number(f.slice(0, 3)), f, tables });
}

const total = allTables.size;
const core = byMigration.filter((r) => r.n <= 40).reduce((a, r) => a + r.tables.length, 0);

console.log(`\n${total} tables, created across ${byMigration.length} migrations\n`);
console.log(`  001-040  the core product (identity, sessions, money, cohorts): ${core}`);
console.log(`  041-168  everything added since:                                 ${total - core}\n`);

console.log("the 12 migrations that added the most:");
for (const r of [...byMigration].sort((a, b) => b.tables.length - a.tables.length).slice(0, 12)) {
  console.log(`  ${String(r.tables.length).padStart(3)}  ${r.f}`);
}

/**
 * ⚠️  THE MEASUREMENT THAT ACTUALLY ANSWERS THE QUESTION.
 *
 *     A table belonging to a feature whose flag is OFF is schema nobody uses,
 *     nobody tests against, and everybody has to read past. That is the real
 *     maintenance cost — not the row count and not the join depth.
 */
const store = readFileSync("src/lib/db/mock/store.ts", "utf8");
const flags = [...store.matchAll(/\{ key: "([A-Za-z0-9_]+)", enabled: (true|false)/g)]
  .map((m) => ({ key: m[1], on: m[2] === "true" }));
const off = new Set(flags.filter((f) => !f.on).map((f) => f.key));

/** Which flag, if any, gates each migration? Read from the file's own seed. */
let tablesBehindOffFlags = 0;
const offMigrations = [];
for (const r of byMigration) {
  const sql = readFileSync(join(DIR, r.f), "utf8");
  const seeded = [...sql.matchAll(/\('(enable[A-Za-z0-9_]+)'/g)].map((m) => m[1]);
  const gating = seeded.filter((k) => off.has(k));
  if (gating.length > 0 && seeded.every((k) => off.has(k))) {
    tablesBehindOffFlags += r.tables.length;
    offMigrations.push({ f: r.f, tables: r.tables.length, flags: gating });
  }
}

console.log(`\n${"-".repeat(70)}`);
console.log(`TABLES WHOSE ONLY FLAG IS OFF: ${tablesBehindOffFlags} of ${total}`);
console.log("-".repeat(70));
for (const m of offMigrations) {
  console.log(`  ${String(m.tables).padStart(2)}  ${m.f.padEnd(52)} ${m.flags.slice(0, 2).join(", ")}`);
}

console.log(`\n${"=".repeat(70)}`);
console.log(
  "Merging tables would not reduce this and would make it worse: RLS is\n"
  + "TABLE-scoped and cannot restrict columns, so two tables with different\n"
  + "access rules become one policy that must express both. That is exactly\n"
  + "the trap migrations 162 and 167 were written to escape."
);
console.log(`${"=".repeat(70)}\n`);
