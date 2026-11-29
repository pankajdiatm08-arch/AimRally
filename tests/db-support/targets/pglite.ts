/**
 * ═══════════════════════════════════════════════════════════════════════
 *  TARGET 1 — PGLITE: REAL POSTGRES, IN-PROCESS (the default)
 * ═══════════════════════════════════════════════════════════════════════
 *  PGlite is Postgres compiled to WebAssembly. This boots one, applies every
 *  migration in `supabase/migrations/`, and lets a step become any user so
 *  RLS is evaluated for real — policies, triggers, CHECK constraints and
 *  plpgsql bodies all executing.
 *
 *  This is the behaviour `npm run test:db` has always had; it moved here
 *  from `pgliteWorld.ts` unchanged when the QA target was added.
 *
 *  ⚠️  MIGRATIONS RUN ONCE PER PROCESS, NOT PER SCENARIO. Applying every
 *      migration takes seconds to tens of seconds; doing it per scenario
 *      would make the suite unusable and nobody would run it. Isolation
 *      comes from each scenario using its own generated uuids instead, and
 *      from `becomeUser(null)` clearing the impersonation between them.
 *
 *      The cost is honest: scenarios share a schema and accumulated rows. A
 *      scenario that depends on a table being EMPTY has to say so and clean
 *      up after itself. (The QA target is stricter — every scenario there is
 *      one transaction, rolled back — so a scenario that passes on both has
 *      not leaned on PGlite's leftovers.)
 *
 *  ⚠️  WHAT THIS TARGET STRUCTURALLY CANNOT SHOW: grants. Supabase grants
 *      table privileges and function EXECUTE to `anon`/`authenticated`
 *      itself; PGlite has none of that, so `boot()` grants them wholesale
 *      after the migrations. Any `revoke` a migration makes is therefore
 *      invisible here. Run the same scenario on `DB_TARGET=qa` to see it.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
// A .mjs sibling with no type declarations; it exports one string. tsc
// resolves it via allowJs, so no suppression directive is needed here —
// and an unused one is itself a compile error. (Careful: a comment line
// that BEGINS with that directive's name is parsed as the directive, which
// is how this line failed the build twice.)
import { PGLITE_SHIM } from "../../../scripts/pglite-shim.mjs";
import type { BootReport, DbTarget, RequestRole, Rows } from "./types";

const MIGRATIONS = "supabase/migrations";

export class PgliteTarget implements DbTarget {
  readonly name = "pglite" as const;
  private db: PGlite | undefined;

  private pg(): PGlite {
    if (!this.db) throw new Error("[pglite] the database is not booted — is the BeforeAll hook registered?");
    return this.db;
  }

  async boot(): Promise<BootReport> {
    const db = await PGlite.create({ extensions: { pgcrypto, pg_trgm } });
    this.db = db;
    await db.exec(PGLITE_SHIM as string);

    /**
     * Opt-in ceiling: `DB_MIGRATIONS_TO=266` applies 001…266 and stops. For
     * two jobs — matching PGlite to the head QA has actually received, so a
     * difference between the targets is about Postgres and not about a
     * migration one of them lacks; and running the suite while a later
     * migration in the folder is still a draft. Unset = every file, as always.
     */
    const ceiling = process.env.DB_MIGRATIONS_TO?.trim();
    if (ceiling && !/^\d{1,3}$/.test(ceiling)) {
      throw new Error(`[pglite] DB_MIGRATIONS_TO must be a migration number such as 266, got '${ceiling}'`);
    }
    const all = readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort();
    const files = ceiling ? all.filter((f) => Number(f.slice(0, 3)) <= Number(ceiling)) : all;
    const failed: string[] = [];
    let applied = 0;

    for (const file of files) {
      try {
        await db.exec(readFileSync(join(MIGRATIONS, file), "utf8"));
        applied++;
      } catch (e) {
        failed.push(`${file}: ${String((e as Error).message).split("\n")[0]}`);
      }
    }

    if (failed.length > 0) {
      /**
       * ⚠️  FAIL THE WHOLE RUN. A scenario asserting that a policy denies
       *     something would pass trivially if the table it names was never
       *     created — the strongest possible false green. If the schema is not
       *     whole, nothing below it means anything.
       */
      console.error(`[pglite] ${failed.length} migration(s) FAILED:`);
      for (const f of failed) console.error(`  ${f}`);
      throw new Error("[pglite] the schema is incomplete; refusing to run assertions against it");
    }

    /**
     * ⚠️  TABLE PRIVILEGES ARE A SEPARATE LAYER FROM RLS, AND SUPABASE GRANTS
     *     THEM. Without this every query as `authenticated` failed with
     *     `permission denied for table profiles` — denied by the GRANT layer
     *     before a single policy was consulted.
     *
     *     That is not a harmless difference. A scenario asserting "no rows come
     *     back" would have PASSED for entirely the wrong reason: not because the
     *     policy filtered the row, but because the role could not open the
     *     table at all. The strongest kind of false green, in an
     *     access-control suite.
     *
     *     Applied after the migrations, because the tables have to exist first.
     *     And it is exactly why grants must be tested on the QA target: this
     *     re-grants EXECUTE on every function, undoing every `revoke`.
     */
    await db.exec(`
      grant usage on schema public to anon, authenticated, service_role;
      grant select, insert, update, delete on all tables in schema public
        to authenticated, service_role;
      grant select on all tables in schema public to anon;
      grant usage, select on all sequences in schema public
        to authenticated, service_role;
      grant execute on all functions in schema public
        to authenticated, service_role;
    `);

    const warnings: string[] = [];
    if (files.length < all.length) {
      warnings.push(`DB_MIGRATIONS_TO=${ceiling}: ${all.length - files.length} later migration file(s) NOT applied`);
    }
    let seeded = "";
    /**
     * Opt-in: `DB_SEED=csv` loads `mock-data/` — the same rows, with the same
     * ids, that QA was seeded from — so a scenario that names a persona
     * ("rahul", "anita") has someone to be on BOTH targets. Off by default,
     * because the default run's behaviour predates it and the 12 scenarios
     * that exist make their own people. (A scenario that names a persona
     * without it gets the seed lazily — see `ensurePersonas`.)
     */
    if (process.env.DB_SEED === "csv") {
      const r = await this.seed();
      seeded = `, seeded ${r.rows} row(s) across ${r.tables} table(s) from mock-data/`;
      if (r.skipped) warnings.push(`DB_SEED=csv skipped ${r.skipped} table(s)`);
    }

    const counts = await db.query(`
      select
        (select count(*) from pg_tables where schemaname='public') tables,
        (select count(*) from pg_policies where schemaname='public') policies,
        (select count(*) from pg_trigger where not tgisinternal) triggers
    `);
    const c = (counts.rows[0] ?? {}) as Record<string, unknown>;
    return {
      summary: `[pglite] real Postgres booted: ${applied} migration(s) applied, `
        + `${c.tables} tables, ${c.policies} policies, ${c.triggers} triggers${seeded}`,
      warnings,
    };
  }

  async close(): Promise<void> {
    await this.db?.close();
  }

  private seeded = false;

  /** Load `mock-data/` into this database. Once per process; a second call is a no-op. */
  private async seed(): Promise<{ rows: number; tables: number; skipped: number }> {
    if (this.seeded) return { rows: 0, tables: 0, skipped: 0 };
    const prevDir = process.env.MOCK_DATA_DIR;
    process.env.MOCK_DATA_DIR = "mock-data";
    try {
      /**
       * `require`, not `await import()`: cucumber loads this file through
       * `tsx/cjs`, which hooks require() only, so a native dynamic import
       * of an extensionless .ts path fails with ERR_MODULE_NOT_FOUND. And
       * lazy, so a run that never needs a persona never loads the mock store.
       */
      const { seedFromMockData } = require("../../../src/lib/db/pglite/seedCsv") as
        typeof import("../../../src/lib/db/pglite/seedCsv");
      const r = await seedFromMockData(this.pg());
      this.seeded = true;
      return { rows: r.rows, tables: r.tables, skipped: r.skipped.length };
    } finally {
      if (prevDir === undefined) delete process.env.MOCK_DATA_DIR; else process.env.MOCK_DATA_DIR = prevDir;
    }
  }

  /**
   * ⚠️  LAZY, AND ONLY WHEN A SCENARIO NAMES A PERSONA. The seed is additive
   *     (`on conflict do nothing`, profiles upsert), so scenarios that make
   *     fresh people are unaffected by it. But it does ADD rows, so a scenario
   *     that runs after it sees seeded classes and people a scenario before
   *     it did not — the same reason README rule 1 forbids whole-table counts.
   */
  async ensurePersonas(): Promise<string | null> {
    if (this.seeded) return null;
    const r = await this.seed();
    return `[pglite] a scenario named a persona: loaded mock-data/ (${r.rows} row(s) across ${r.tables} table(s)`
      + `${r.skipped ? `, ${r.skipped} table(s) skipped` : ""})`;
  }

  /** No transaction: PGlite scenarios share one schema (see the note above). */
  async beginScenario(): Promise<void> {}
  async endScenario(): Promise<void> {}

  /**
   * ⚠️  `false`, NOT `true`. `set_config(name, value, is_local)` — `true` scopes
   *     the setting to the current TRANSACTION, and PGlite wraps each `exec` in
   *     its own implicit one. A transaction-local claim would therefore be
   *     discarded the instant the statement that set it returned, every policy
   *     would see `auth.uid() = null`, and every scenario would "prove" that
   *     nobody can read anything.
   *
   *     Parameterised rather than interpolated. A uuid from a fixture is not
   *     dangerous today, but a harness that builds SQL by concatenation teaches
   *     the habit that matters when the value comes from a feature file.
   */
  async becomeUser(userId: string | null, claimRole: RequestRole = "authenticated"): Promise<void> {
    await this.pg().query("select set_config('request.jwt.claim.sub', $1, false)", [userId ?? ""]);
    await this.pg().query("select set_config('request.jwt.claim.role', $1, false)", [claimRole]);
  }

  /**
   * Drop to a request role so RLS actually applies.
   *
   * ⚠️  WITHOUT THIS EVERY RLS ASSERTION IS VACUOUS. PGlite connects as a
   *     superuser, and a superuser BYPASSES row-level security entirely — as
   *     does a table's owner. A suite that forgot this would report that every
   *     policy permits everything, and would have "passed" on migration 162's
   *     bug.
   */
  async askAs(role: RequestRole, sql: string, params: unknown[] = []): Promise<Rows> {
    if (role === "anon") {
      // A signed-out request: no subject, and the anon claim. Stays signed
      // out afterwards — a step that wants a person again says so.
      await this.pg().query("select set_config('request.jwt.claim.sub', '', false)");
      await this.pg().query("select set_config('request.jwt.claim.role', 'anon', false)");
    }
    await this.pg().exec(`set role ${role}`);
    try {
      return (await this.pg().query(sql, params)).rows as Rows;
    } finally {
      await this.pg().exec("reset role");
    }
  }

  async askAsOwner(sql: string, params: unknown[] = []): Promise<Rows> {
    await this.pg().exec("reset role");
    return (await this.pg().query(sql, params)).rows as Rows;
  }

  async readOnly<T>(fn: (query: (sql: string, params?: unknown[]) => Promise<Rows>) => Promise<T>): Promise<T> {
    return fn((sql, params = []) => this.askAsOwner(sql, params));
  }
}
