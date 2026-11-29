/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WHERE THE CSVs LIVE — AND WHY LEADOPS LIVES SOMEWHERE ELSE
 * ═══════════════════════════════════════════════════════════════════════
 *  Every mock/pglite-seed table is a CSV under `mock-data/`, which three
 *  tools in `scripts/` deliberately destroy:
 *
 *    · `mock-reset.mjs`        rmSync over every *.csv in the directory
 *    · `mock-snapshot.mjs`     rmSync on the DIRECTORY, then copies a
 *                              snapshot back over it — the dangerous one,
 *                              because it is called "restore"
 *    · `refresh-seed-clock.mjs` rewrites every ISO instant in every file
 *
 *  That is correct for fixtures. A learner fixture can be re-seeded; the
 *  nine LeadOps tables cannot. They hold real people's names, email
 *  addresses and phone numbers, and the commercial record of who was
 *  contacted and what they said. `lead_activities.created_at` is the field
 *  a salesperson acts on — shifting it by `seed:refresh` would not lose
 *  the row, it would FALSIFY it, which is worse.
 *
 *  ⚠️  THE SEPARATION IS BY DIRECTORY, NOT BY A SKIP-LIST.
 *
 *      A skip-list inside each destructive script is one forgotten
 *      `continue` away from failing, and `mock-snapshot`'s `rmSync` on the
 *      PARENT DIRECTORY cannot be skip-listed at all. So the protected
 *      tables are moved somewhere those tools structurally cannot reach,
 *      and `assertOutsideMockData` below refuses at runtime if anybody
 *      ever points them back in.
 *
 *  ⚠️  AND TESTS MUST NOT POLLUTE IT EITHER. Deletion is half the risk.
 *      The journeys, the monkey and the probes drive the real app and the
 *      monkey types hostile input into forms; if they wrote here, a run
 *      would leave fabricated leads in the salesperson's console,
 *      indistinguishable from real ones. `NODE_ENV=test` and an explicit
 *      `LEADOPS_DATA_DIR` both divert to a throwaway location.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { isAbsolute, join, relative, resolve } from "node:path";

/** The protected store, relative to the repo root. Never inside mock-data/. */
export const LEADOPS_DIRNAME = "leadops-data";

/** Where a test run is diverted to. Gitignored, and safe to delete. */
export const LEADOPS_TEST_DIRNAME = ".leadops-test-data";

/**
 * The nine tables that hold irreproducible commercial data.
 *
 * Adding a tenth LeadOps table means adding it here — otherwise it keeps
 * landing in `mock-data/` and the next `mock:reset --force` takes it.
 */
export const LEADOPS_TABLES = [
  "crm_leads",
  "lead_activities",
  "lead_contacts",
  "lead_identities",
  "lead_ingestion_runs",
  "lead_interests",
  "lead_outreach",
  "lead_scores",
  "lead_sources",
] as const;

export type LeadopsTable = (typeof LEADOPS_TABLES)[number];

const PROTECTED: ReadonlySet<string> = new Set<string>(LEADOPS_TABLES);

export function isLeadopsTable(table: string): boolean {
  return PROTECTED.has(table);
}

/**
 * Minimal view of the environment, so the resolvers can be unit-tested
 * without mutating `process.env` — a mutation the next test file inherits
 * when vitest runs files in one worker.
 */
export interface DataDirEnv {
  MOCK_DATA_DIR?: string | undefined;
  LEADOPS_DATA_DIR?: string | undefined;
  NODE_ENV?: string | undefined;
}

function toAbsolute(value: string, cwd: string): string {
  return isAbsolute(value) ? resolve(value) : resolve(join(cwd, value));
}

export function resolveMockDataDir(env: DataDirEnv, cwd: string): string {
  const override = env.MOCK_DATA_DIR?.trim();
  return toAbsolute(override && override.length > 0 ? override : "mock-data", cwd);
}

/** True when `target` is `parent` or sits underneath it. */
export function isInside(parent: string, target: string): boolean {
  const rel = relative(resolve(parent), resolve(target));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/**
 * The whole protection reduces to this one sentence, so it is enforced
 * rather than documented: the protected store may not sit inside anything
 * the destructive scripts operate on.
 *
 * Both the LITERAL `mock-data/` and whatever `MOCK_DATA_DIR` currently
 * points at are checked. `mock-reset.mjs` honours the override, so a
 * protected directory inside a redirected mock dir is reachable too.
 */
export function assertOutsideMockData(dir: string, env: DataDirEnv, cwd: string): string {
  const candidates = [toAbsolute("mock-data", cwd), resolveMockDataDir(env, cwd)];
  for (const parent of candidates) {
    if (isInside(parent, dir)) {
      throw new Error(
        `LEADOPS_DATA_DIR resolves to ${dir}, which is inside ${parent}. ` +
        "The LeadOps store must live outside mock-data/, because mock-reset, " +
        "mock-snapshot and refresh-seed-clock all operate on that directory.",
      );
    }
  }
  return dir;
}

/**
 * Resolution order, and the reason for each rung:
 *
 *   1. `LEADOPS_DATA_DIR`   an explicit choice always wins, and is how a
 *                           harness gets a throwaway store
 *   2. `NODE_ENV=test`      vitest and cucumber, even if nobody remembered
 *                           to set the variable — belt as well as braces,
 *                           because the cost of forgetting is a fabricated
 *                           lead in a real console
 *   3. `leadops-data/`      the protected default
 */
export function resolveLeadopsDataDir(env: DataDirEnv, cwd: string): string {
  const override = env.LEADOPS_DATA_DIR?.trim();
  if (override && override.length > 0) {
    return assertOutsideMockData(toAbsolute(override, cwd), env, cwd);
  }
  if (env.NODE_ENV === "test") {
    return assertOutsideMockData(toAbsolute(LEADOPS_TEST_DIRNAME, cwd), env, cwd);
  }
  return assertOutsideMockData(toAbsolute(LEADOPS_DIRNAME, cwd), env, cwd);
}

/** Resolved per call, never at import — see the note in persist.ts. */
export function mockDataDir(): string {
  return resolveMockDataDir(process.env, process.cwd());
}

/** Resolved per call, never at import. */
export function leadopsDataDir(): string {
  return resolveLeadopsDataDir(process.env, process.cwd());
}

/** The directory a given table's CSV belongs in. The only routing rule. */
export function dataDirFor(table: string): string {
  return isLeadopsTable(table) ? leadopsDataDir() : mockDataDir();
}
