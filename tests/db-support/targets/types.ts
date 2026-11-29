/**
 * What a step needs from a database, whichever database it is.
 *
 * Two implementations: `pglite.ts` (in-process Postgres, the default) and
 * `qa.ts` (the real Supabase QA project, every scenario rolled back). Steps
 * never see either — they call the helpers in `dbWorld.ts`, which delegate
 * here — so one step definition runs unchanged on both.
 */
export type Rows = Record<string, unknown>[];

/** The three Postgres roles PostgREST would put a request in. */
export type RequestRole = "anon" | "authenticated" | "service_role";

export type TargetName = "pglite" | "qa";

export interface BootReport {
  /** One line for the run log. Never a connection string or a password. */
  summary: string;
  /** Things worth knowing that do not stop the run. */
  warnings: string[];
}

export interface DbTarget {
  readonly name: TargetName;

  /** Once per process (BeforeAll). Throws if the target is unusable or unsafe. */
  boot(): Promise<BootReport>;
  /** Once per process (AfterAll). */
  close(): Promise<void>;

  /** Before every scenario. On QA this opens the transaction that is always rolled back. */
  beginScenario(): Promise<void>;
  /** After every scenario, pass or fail. On QA: `rollback`, unconditionally. */
  endScenario(): Promise<void>;

  /**
   * Who `auth.uid()` names for the rest of the scenario. `null` is nobody:
   * `auth.uid()` returns null, which is what a signed-out request looks like.
   *
   * `claimRole` is the JWT `role` claim (`auth.jwt() ->> 'role'`), default
   * `authenticated`. `becomeUser(null, "service_role")` is how a request from
   * the platform itself looks — what `serviceStore()` sends for the sweeps —
   * and several definers (248's `offer_next_waitlist_seat`, for one) check
   * exactly that claim to let the platform through and refuse a stranger.
   */
  becomeUser(userId: string | null, claimRole?: RequestRole): Promise<void>;

  /**
   * Make the seeded personas (`mock-data/`) exist on this target, once per
   * process. QA already holds them (it was seeded from the same CSVs), so
   * this is a no-op there. On PGlite it loads the CSV seed the first time a
   * scenario asks for a persona, unless `DB_SEED=csv` already did at boot.
   * Returns a line for the run log when it did something, otherwise null.
   */
  ensurePersonas(): Promise<string | null>;

  /** Run one statement as a request role, so RLS and grants apply. */
  askAs(role: RequestRole, sql: string, params?: unknown[]): Promise<Rows>;

  /**
   * Run one statement as the table owner — RLS bypassed — to arrange state
   * the application forbids, or to prove what exists. On QA this is the
   * `postgres` role (BYPASSRLS, owner of `public`), still inside the
   * scenario's rolled-back transaction.
   */
  askAsOwner(sql: string, params?: unknown[]): Promise<Rows>;

  /**
   * Read-only access outside a scenario, for BeforeAll checks (who exists,
   * which migrations are applied). On QA: `begin read only … rollback`.
   */
  readOnly<T>(fn: (query: (sql: string, params?: unknown[]) => Promise<Rows>) => Promise<T>): Promise<T>;
}

/** A refused statement, kept with its SQLSTATE so a step can say WHY it was refused. */
export interface DbError {
  message: string;
  code: string | null;
}

export function toDbError(e: unknown): DbError {
  const err = e as { message?: unknown; code?: unknown };
  return {
    // `?? ""` because noUncheckedIndexedAccess types [0] as possibly
    // undefined, and an undefined message would read as "no error".
    message: String(err?.message ?? e).split("\n")[0] ?? "",
    code: typeof err?.code === "string" ? err.code : null,
  };
}
