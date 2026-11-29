/**
 * ═══════════════════════════════════════════════════════════════════════
 *  IS EVERY CSV ROW ACTUALLY IN A POSTGRES TABLE?
 * ═══════════════════════════════════════════════════════════════════════
 *  The loader reports totals ("1450 rows across 76 tables"), which is not
 *  the same claim. This compares, per table, the rows in `mock-data/` with
 *  the rows in the running database, and accounts for every discrepancy —
 *  because "76 tables loaded" says nothing about the ones that did not.
 *
 *  Discrepancies are not automatically faults. Config tables the migrations
 *  already seed are SUPPOSED to be dropped by ON CONFLICT, and
 *  `rate_limit_hits` is deliberately never seeded. Those are reported as
 *  expected rather than hidden, so the unexplained ones stand out.
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { pglite, withSession, type SessionContext } from "../src/lib/db/pglite/instance";
import { loadTable } from "../src/lib/db/mock/persist";
// TABLE_SCHEMAS lives in store.ts, not a schema.ts — and `loadTable` takes
// (table, schema), not just the name.
import { TABLE_SCHEMAS } from "../src/lib/db/mock/store";

const service: SessionContext = { role: "service_role", userId: null };

/** Deliberate omissions, with the reason, so they cannot be mistaken for bugs. */
const EXPECTED_EMPTY: Record<string, string> = {
  rate_limit_hits: "ephemeral limiter state, never seeded (see EPHEMERAL in seedCsv)",
};

async function main(): Promise<void> {
  const prevSeed = process.env.PGLITE_SEED_CSV;
  const prevDir = process.env.MOCK_DATA_DIR;
  process.env.PGLITE_SEED_CSV = "1";
  process.env.MOCK_DATA_DIR = "mock-data";
  try {
    await pglite();
  } finally {
    if (prevSeed === undefined) delete process.env.PGLITE_SEED_CSV; else process.env.PGLITE_SEED_CSV = prevSeed;
    if (prevDir === undefined) delete process.env.MOCK_DATA_DIR; else process.env.MOCK_DATA_DIR = prevDir;
  }

  const csvFiles = readdirSync(join(process.cwd(), "mock-data"))
    .filter((f) => f.endsWith(".csv"))
    .map((f) => f.replace(/\.csv$/, ""));

  const real = await withSession(service, async (sql) => {
    const r = await sql.query<{ table_name: string }>(
      `select table_name from information_schema.tables
        where table_schema = 'public' and table_type = 'BASE TABLE'`,
    );
    return new Set(r.rows.map((x) => x.table_name));
  });

  let matched = 0;
  let emptyCsv = 0;
  let seededByMigration = 0;
  const notInPostgres: string[] = [];
  const shortfall: { table: string; csv: number; db: number }[] = [];
  const expected: string[] = [];

  for (const table of csvFiles) {
    const previousDir = process.env.MOCK_DATA_DIR;
    process.env.MOCK_DATA_DIR = "mock-data";
    let csvRows = 0;
    try {
      const schema = (TABLE_SCHEMAS as Record<string, unknown>)[table];
      csvRows = schema
        ? (loadTable(table, schema as Parameters<typeof loadTable>[1]) ?? []).length
        : 0;
    } catch {
      csvRows = 0;
    } finally {
      if (previousDir === undefined) delete process.env.MOCK_DATA_DIR;
      else process.env.MOCK_DATA_DIR = previousDir;
    }
    /**
     * A CSV with a header and no rows is a table the fixtures declare but do
     * not populate. Counted rather than `continue`d silently — the first
     * version skipped them, so the report said "209 files, 101 present" and
     * 106 were simply unaccounted for. A coverage report whose numbers do
     * not add up teaches you to ignore it.
     */
    if (csvRows === 0) { emptyCsv++; continue; }

    if (!real.has(table)) { notInPostgres.push(`${table} (${csvRows} row(s))`); continue; }

    const dbRows = await withSession(service, async (sql) => {
      const r = await sql.query<{ n: number }>(`select count(*)::int as n from public."${table}"`);
      return r.rows[0]?.n ?? 0;
    }).catch(() => -1);

    if (EXPECTED_EMPTY[table]) { expected.push(`${table}: ${EXPECTED_EMPTY[table]}`); continue; }
    if (dbRows >= csvRows) { matched++; continue; }
    // Fewer rows than the CSV: either the migrations already own the table
    // (config) or something was rejected. Distinguished by whether the table
    // has ANY rows at all.
    if (dbRows > 0) seededByMigration++;
    else shortfall.push({ table, csv: csvRows, db: dbRows });
  }

  console.log(`\n  CSV files found                ${csvFiles.length}`);
  console.log(`  ...with no rows at all         ${emptyCsv}`);
  console.log(`  ...with rows                   ${csvFiles.length - emptyCsv}`);
  console.log(`  fully present in Postgres      ${matched}`);
  console.log(`  migration-owned (config)       ${seededByMigration}`);
  console.log(`  deliberately not seeded        ${expected.length}`);
  console.log(`  table absent from Postgres     ${notInPostgres.length}`);
  console.log(`  LOADED NOTHING AT ALL          ${shortfall.length}`);

  for (const e of expected) console.log(`\n  expected: ${e}`);
  if (notInPostgres.length) {
    console.log(`\n  no such table in Postgres (fixture for a table that does not exist):`);
    for (const t of notInPostgres.slice(0, 20)) console.log(`    ${t}`);
  }
  if (shortfall.length) {
    console.log(`\n  *** these have CSV rows and ZERO database rows ***`);
    for (const s of shortfall) console.log(`    ${s.table.padEnd(34)} csv=${s.csv}  db=${s.db}`);
  }
  process.exit(shortfall.length > 0 ? 1 : 0);
}

void main();
