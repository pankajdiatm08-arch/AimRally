/**
 * 235 — write the demand-signal vocabulary seed from Postgres to the mock
 * driver's CSVs, so the mock and Postgres hold the same rows.
 *
 * The migration is the single source of the seed. This boots it in PGlite,
 * reads the three vocabulary tables and writes
 *   mock-data/demand_topic_concepts.csv
 *   mock-data/demand_topic_terms.csv
 *   mock-data/demand_lexicon_terms.csv
 * `src/lib/db/pglite/demandSignals.test.ts` fails if the files drift from
 * what the migration produces.
 *
 * Usage: npx tsx scripts/export-demand-vocabulary.ts
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { PGLITE_SHIM } from "./pglite-shim.mjs";
import { TABLE_SCHEMAS } from "../src/lib/db/mock/store";
import { toCsv } from "../src/lib/db/mock/csv";

const ROOT = process.cwd();
const TABLES = ["demand_topic_concepts", "demand_topic_terms", "demand_lexicon_terms"] as const;

export async function demandVocabularyRows(): Promise<Record<(typeof TABLES)[number], Record<string, unknown>[]>> {
  const db = await PGlite.create({ extensions: { pgcrypto, pg_trgm } });
  await db.exec(PGLITE_SHIM);
  const dir = join(ROOT, "supabase", "migrations");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort().filter((x) => Number(x.slice(0, 3)) <= 235)) {
    await db.exec(readFileSync(join(dir, f), "utf8"));
  }
  const out = {} as Record<(typeof TABLES)[number], Record<string, unknown>[]>;
  const order: Record<string, string> = {
    demand_topic_concepts: "key",
    demand_topic_terms: "concept_key, lower(term), id",
    demand_lexicon_terms: "kind, lower(term), coalesce(value, ''), id",
  };
  for (const table of TABLES) {
    const { rows } = await db.query<Record<string, unknown>>(`select * from public.${table} order by ${order[table]}`);
    out[table] = rows.map((r) => {
      const row: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(r)) row[k] = v instanceof Date ? v.toISOString() : v;
      // Seed rows carry a fixed timestamp so re-exporting changes nothing.
      if ("created_at" in row) row.created_at = "2026-10-04T00:00:00.000Z";
      if ("updated_at" in row) row.updated_at = "2026-10-04T00:00:00.000Z";
      if ("weight" in row) row.weight = Number(row.weight);
      return row;
    });
  }
  await db.close();
  return out;
}

async function main() {
  const rows = await demandVocabularyRows();
  for (const table of TABLES) {
    writeFileSync(join(ROOT, "mock-data", `${table}.csv`), toCsv(rows[table], TABLE_SCHEMAS[table]), "utf8");
    console.log(`  ${table}: ${rows[table].length} rows`);
  }
}

if (process.argv[1]?.endsWith("export-demand-vocabulary.ts")) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
