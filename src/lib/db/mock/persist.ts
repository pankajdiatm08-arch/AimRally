/**
 * Disk persistence for the mock store — one CSV file per table under
 * mock-data/, so the data survives a dev-server restart and can be opened
 * directly in Excel. Server-only (fs), never imported by client code —
 * this module is only reachable through the db()/dbAdmin() seam.
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "fs";
import { join } from "path";
import { dataDirFor, isLeadopsTable } from "../dataDirs";
import { journalPendingWrite } from "../leadopsJournal";
import { fromCsv, toCsv } from "./csv";
import type { ColumnSchema, Row } from "./store";

/**
 * Where the CSVs live.
 *
 * Overridable so a test run cannot overwrite the dataset you have been
 * editing in Excel. Without this, running the suite silently rewrote
 * mock-data/ with whatever the tests happened to do — which is a bad
 * surprise when those files are the demo you are about to show someone.
 */
/**
 * Read per call, not once at import. As a module-level `const` the override
 * was only honoured if the variable happened to be set before this module
 * was first pulled in — so the one test that needs its OWN directory (the
 * staleness test, the only one running with cross-instance reload on) could
 * not get one, and raced the other test files over a shared topics.csv.
 * Resolving a path is not a hot path; this is the development driver.
 */
/**
 * ⚠️  ROUTED PER TABLE, NOT PER PROCESS.
 *
 *     The nine LeadOps tables resolve to `leadops-data/` instead — real
 *     leads are not reproducible, and `mock-data/` is a directory three
 *     scripts in `scripts/` deliberately delete. See `../dataDirs.ts` for
 *     the full reasoning; this is the only place the routing happens, so
 *     the mock driver AND the PGlite CSV seeder (which reads through
 *     `loadTable` below) both get it without knowing about it.
 */
function dir(table: string): string {
  return dataDirFor(table);
}

function filePath(table: string): string {
  return join(dir(table), `${table}.csv`);
}

/** Returns null when no file exists yet — distinct from an empty table. */
export function loadTable(table: string, schema: ColumnSchema[]): Row[] | null {
  const path = filePath(table);
  if (!existsSync(path)) return null;
  try {
    return fromCsv(readFileSync(path, "utf8"), schema);
  } catch (e) {
    // The path, not a guessed directory — a LeadOps table lives elsewhere
    // and "could not read mock-data/crm_leads.csv" would send the reader
    // hunting in a directory that does not contain the file.
    console.error(`[mock-db] could not read ${path}, starting empty`, e);
    return null;
  }
}

/**
 * A HARD WRITE-LOCK, for code that must POINT AT the real fixtures to read
 * them and must never write to them.
 *
 * ⚠️  `MOCK_DATA_DIR` ALONE IS NOT ENOUGH, AND THIS IS NOT THEORETICAL.
 *
 *     `pglite/functions.test.ts` has to set `MOCK_DATA_DIR=mock-data` to
 *     seed real Postgres from the shipped CSVs. It already narrows that
 *     window to the boot and restores in a `finally` — and a write still
 *     lands inside the window, because seeding itself persists.
 *
 *     Its own comment records the write and judged it "benign — it added
 *     the row the mock seed declares, and toggled nothing". It is not
 *     benign now: measured on 29 Sep 2026, a full `test:unit` run rewrote
 *     11 rows of `mock-data/feature_flags.csv`, reverting audience columns
 *     to the `store.ts` seed and undoing flag settings the migrations
 *     define. All 1,793 tests passed while doing it.
 *
 *     That is the shape worth naming: the hazard was found, documented,
 *     narrowed and then assessed once — and the assessment aged. A lock
 *     does not age.
 */
function readOnly(): boolean {
  return process.env.MOCK_DATA_READONLY === "1";
}

export function saveTable(table: string, schema: ColumnSchema[], rows: Row[]): void {
  if (process.env.VERCEL || process.env.DB_DRIVER === "supabase") return;
  const protectedTable = isLeadopsTable(table);
  /**
   * ⚠️  THE READ-ONLY LOCK DOES NOT APPLY TO THE PROTECTED STORE.
   *
   *     `MOCK_DATA_READONLY=1` exists so a test that must POINT AT the
   *     shipped fixtures cannot rewrite them. LeadOps does not need it —
   *     its safety is the directory, and under a test run that directory
   *     is already a throwaway one. Honouring the lock here would mean a
   *     real lead write silently vanishing on any box where somebody set
   *     the variable to protect fixtures, which is the failure this whole
   *     change exists to prevent.
   */
  if (!protectedTable && readOnly()) return;
  try {
    const root = dir(table);
    if (!existsSync(root)) mkdirSync(root, { recursive: true });
    const next = toCsv(rows, schema);
    if (protectedTable) {
      // Write-ahead: the journal line lands before the CSV is truncated,
      // so a crash mid-write leaves the change recorded and replayable.
      const path = filePath(table);
      const previous = existsSync(path) ? readFileSync(path, "utf8") : null;
      journalPendingWrite(table, root, previous, next);
    }
    writeFileSync(filePath(table), next, "utf8");
    // Remember what WE wrote, so the staleness check below does not treat
    // our own write as somebody else's and reload over live objects.
    lastSeen.set(table, mtimeOf(table));
  } catch (e) {
    console.error(`[mock-db] failed to persist ${filePath(table)}`, e);
  }
}

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  CROSS-INSTANCE STALENESS
 * ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  NEXT.JS DEV GIVES ROUTE HANDLERS AND SERVER COMPONENTS SEPARATE
 *      MODULE INSTANCES, so each ends up with its own MockStore holding
 *      its own copy of every table in memory.
 *
 *      The symptom is nasty because it looks like a feature bug: POST a
 *      question through an API route and it is written to CSV correctly,
 *      but the server-component render that lists questions never sees it.
 *      The page says "nothing asked yet" about a row that plainly exists
 *      on disk, and only a dev-server restart fixes it. Found by smoke
 *      test — the unit tests share one instance and so cannot see this at
 *      all.
 *
 *      The fix is to treat the CSV as the source of truth: before handing
 *      out a table, check whether the file changed underneath us and
 *      reload if so. Cheap (one stat per table per read) and this is a
 *      development driver, not a hot path.
 */
const lastSeen = new Map<string, number>();

function mtimeOf(table: string): number {
  try {
    return statSync(filePath(table)).mtimeMs;
  } catch {
    return 0;
  }
}

/** True when the file has been written since this instance last touched it. */
export function isStale(table: string): boolean {
  const current = mtimeOf(table);
  if (current === 0) return false;

  const seen = lastSeen.get(table);
  if (seen === undefined) {
    lastSeen.set(table, current);
    return false;
  }
  if (current > seen) {
    lastSeen.set(table, current);
    return true;
  }
  return false;
}
