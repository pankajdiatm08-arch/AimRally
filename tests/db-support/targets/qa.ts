/**
 * ═══════════════════════════════════════════════════════════════════════
 *  TARGET 2 — THE REAL SUPABASE QA PROJECT, EVERY SCENARIO ROLLED BACK
 * ═══════════════════════════════════════════════════════════════════════
 *  `DB_TARGET=qa` (or `npm run test:db:qa`). The same step definitions as
 *  the PGlite target, against real Supabase roles, real grants, real
 *  `auth.uid()` and QA's own seed data.
 *
 *  ⚠️  NOTHING IS EVER COMMITTED. Each scenario is ONE transaction:
 *
 *        Before  →  begin; set local statement_timeout / lock_timeout /
 *                   idle_in_transaction_session_timeout
 *        steps   →  every statement inside a savepoint of that transaction
 *        After   →  rollback          (always — pass, fail or crash)
 *
 *      Fixtures a scenario writes live only inside its transaction. If this
 *      process dies mid-scenario the server rolls the open transaction back
 *      when the socket closes, and `idle_in_transaction_session_timeout`
 *      bounds the case where the socket does not close.
 *
 *      Step SQL is sent with the EXTENDED query protocol, which permits one
 *      statement per call — so a step cannot smuggle `; commit` after its
 *      query — and a statement that is itself transaction control (`commit`,
 *      `rollback`, `savepoint`, `set role`, …) is refused before it is sent.
 *      A statement issued outside a scenario transaction is refused too.
 *
 *  ⚠️  WHY EVERY STATEMENT GETS A SAVEPOINT. Postgres aborts a whole
 *      transaction on the first error, and every statement after it fails
 *      with "current transaction is aborted". PGlite never shows this,
 *      because each of its statements is its own transaction. Many scenarios
 *      ASSERT a refusal and then carry on, so each statement is wrapped:
 *      success → `release savepoint` (sent with the NEXT statement's setup,
 *      to save a round trip — see `pendingRelease`); error → `rollback to
 *      savepoint`, which also undoes the `set local role` taken for it.
 *
 *  ⚠️  ROUND TRIPS ARE THE COST. QA is in Sydney (~300 ms from here), so
 *      setup statements are batched into one simple-protocol call where no
 *      parameter is involved.
 */
import { readdirSync } from "node:fs";
import { openQaConnection } from "./qaConnection.mjs";
import type { BootReport, DbTarget, RequestRole, Rows } from "./types";

/** The narrow surface of `pg.Client` used here (the repo has no @types/pg). */
interface PgClient {
  query(
    config: string | { text: string; values?: unknown[]; queryMode?: "extended" },
    values?: unknown[],
  ): Promise<{ rows: Rows }>;
  end(): Promise<void>;
}

/** Statements a step may not send: they would end or reshape the scenario's transaction. */
const TRANSACTION_CONTROL =
  /^\s*(commit|end|abort|rollback|begin|start\s+transaction|savepoint|release|prepare\s+transaction|set\s+(session\s+)?(role|session\s+authorization|transaction)|reset\s+(all|role|session)|discard|lock|vacuum|checkpoint)\b/i;

const SP = "db_world_stmt";

export class QaTarget implements DbTarget {
  readonly name = "qa" as const;
  private client: PgClient | undefined;
  private inScenario = false;

  private c(): PgClient {
    if (!this.client) throw new Error("[qa] not connected — is the BeforeAll hook registered?");
    return this.client;
  }

  /** Simple protocol, no parameters: our own fixed setup SQL only, never a step's. */
  private async raw(sql: string): Promise<void> {
    await this.c().query(sql);
  }

  async boot(): Promise<BootReport> {
    const conn = await openQaConnection("cucumber-db-world");
    this.client = conn.client as PgClient;
    const warnings: string[] = [];

    const info = await this.readOnly(async (q) => {
      const [who] = await q(
        `select current_user as name, r.rolbypassrls as bypass, r.rolsuper as super
           from pg_roles r where r.rolname = current_user`,
      );
      const [ledger] = await q(
        `select count(*)::int as n, max(version) as head from public.schema_migrations`,
      );
      const [shape] = await q(`
        select (select count(*) from pg_tables where schemaname='public')::int as tables,
               (select count(*) from pg_policies where schemaname='public')::int as policies,
               (select count(*) from pg_trigger where not tgisinternal)::int as triggers`);
      return { who, ledger, shape };
    });

    /**
     * ⚠️  THE OWNER ROLE MUST BYPASS RLS, or every "arrange" step silently
     *     inserts nothing visible and every refusal passes for the wrong
     *     reason. Supabase's `postgres` is not a superuser but has BYPASSRLS
     *     and owns `public`; anything less is refused here.
     */
    if (!info.who?.bypass && !info.who?.super) {
      throw new Error(`[qa] REFUSED: connected as ${String(info.who?.name)}, which cannot bypass RLS — fixtures would be invisible.`);
    }

    const localHead = localMigrationHead();
    const qaHead = String(info.ledger?.head ?? "").slice(0, 3);
    if (localHead && qaHead && localHead !== qaHead) {
      warnings.push(
        `QA's migration ledger ends at ${qaHead}, the folder at ${localHead}. A scenario that depends on `
        + `${qaHead < localHead ? "a migration QA has not received" : "a migration this checkout does not have"} `
        + `will fail here and not on PGlite — that is a deploy gap, not a test bug.`,
      );
    }

    return {
      summary: `[qa] Supabase QA (project ${conn.projectRef}, environment_marker = 'qa'): `
        + `${info.ledger?.n} migration(s) recorded, head ${qaHead}; `
        + `${info.shape?.tables} tables, ${info.shape?.policies} policies, ${info.shape?.triggers} triggers; `
        + `owner role ${String(info.who?.name)}; every scenario rolled back`,
      warnings: conn.prodGuardNote ? [conn.prodGuardNote, ...warnings] : warnings,
    };
  }

  async close(): Promise<void> {
    if (!this.client) return;
    // Belt and braces: nothing is open after endScenario, but a rollback with
    // no transaction is only a warning, and a stray open one must not commit
    // on close. (A closed socket rolls back anyway.)
    await this.raw("rollback").catch(() => {});
    await this.client.end().catch(() => {});
    this.client = undefined;
  }

  async beginScenario(): Promise<void> {
    this.pendingRelease = null;
    await this.raw(
      "begin; "
      + "set local statement_timeout = '30s'; "
      + "set local lock_timeout = '5s'; "
      + "set local idle_in_transaction_session_timeout = '120s'",
    );
    this.inScenario = true;
  }

  async endScenario(): Promise<void> {
    this.inScenario = false;
    // The rollback discards any savepoint still waiting to be released.
    this.pendingRelease = null;
    await this.raw("rollback");
  }

  private assertOpen(): void {
    if (!this.inScenario) {
      throw new Error("[qa] refusing a statement outside a scenario transaction — it could not be rolled back");
    }
  }

  private assertInScenario(sql: string): void {
    this.assertOpen();
    if (TRANSACTION_CONTROL.test(sql)) {
      throw new Error(`[qa] refusing transaction control from a step: ${sql.trim().split(/\s+/).slice(0, 3).join(" ")}`);
    }
  }

  /**
   * Transaction-local (`is_local = true`) — the opposite of PGlite, and for
   * the opposite reason: here the scenario IS one transaction, so the claim
   * lasts exactly as long as the scenario and the rollback removes it.
   *
   * All three settings, because Supabase's `auth.uid()` reads
   * `request.jwt.claim.sub` and then `request.jwt.claims ->> 'sub'`, and
   * `auth.role()` / `auth.jwt()` read the others.
   */
  async becomeUser(userId: string | null, claimRole: RequestRole = "authenticated"): Promise<void> {
    this.assertOpen();
    await this.c().query({
      text: `select set_config('request.jwt.claims', $1, true),
                    set_config('request.jwt.claim.sub', $2, true),
                    set_config('request.jwt.claim.role', $3, true)`,
      values: [
        JSON.stringify(userId ? { sub: userId, role: claimRole } : { role: claimRole }),
        userId ?? "",
        claimRole,
      ],
      queryMode: "extended",
    });
  }

  /** QA was seeded from `mock-data/`; `resolvePersona` proves each one exists. */
  async ensurePersonas(): Promise<string | null> {
    return null;
  }

  async askAs(role: RequestRole, sql: string, params: unknown[] = []): Promise<Rows> {
    this.assertInScenario(sql);
    if (role === "anon") {
      // A signed-out request, as PostgREST makes one. Stays signed out after.
      await this.c().query({
        text: `select set_config('request.jwt.claims', '{"role":"anon"}', true),
                      set_config('request.jwt.claim.sub', '', true),
                      set_config('request.jwt.claim.role', 'anon', true)`,
        queryMode: "extended",
      });
    }
    return this.guarded(`set local role ${role}`, sql, params);
  }

  async askAsOwner(sql: string, params: unknown[] = []): Promise<Rows> {
    this.assertInScenario(sql);
    return this.guarded("", sql, params);
  }

  /**
   * What closes the previous statement's savepoint, sent at the front of the
   * NEXT statement's setup rather than as its own round trip.
   *
   * ⚠️  ROUND TRIPS ARE THE WHOLE COST HERE (~300 ms each to Sydney). Eagerly
   *     releasing took three per statement — savepoint, query, release — and
   *     the first wave of @spec scenarios ran 12 scenarios in 5m25s with
   *     single steps near the 30 s timeout. Folding the release into the next
   *     `savepoint` makes it two. Nothing observes the gap: a statement that
   *     runs in between (`becomeUser`'s set_config) is inside the open
   *     savepoint, and releasing keeps its effect; `endScenario` rolls the
   *     whole transaction back regardless.
   */
  private pendingRelease: string | null = null;

  /** One statement inside its own savepoint, as `role` (or the owner when empty). */
  private async guarded(setRole: string, sql: string, params: unknown[]): Promise<Rows> {
    const close = this.pendingRelease ? `${this.pendingRelease}; ` : "";
    this.pendingRelease = null;
    await this.raw(`${close}savepoint ${SP}${setRole ? `; ${setRole}` : ""}`);
    let rows: Rows;
    try {
      rows = (await this.c().query({ text: sql, values: params, queryMode: "extended" })).rows;
    } catch (e) {
      await this.raw(`rollback to savepoint ${SP}; release savepoint ${SP}`);
      throw e;
    }
    // `reset role` first: a released savepoint keeps its `set local role`.
    this.pendingRelease = `${setRole ? "reset role; " : ""}release savepoint ${SP}`;
    return rows;
  }

  async readOnly<T>(fn: (query: (sql: string, params?: unknown[]) => Promise<Rows>) => Promise<T>): Promise<T> {
    if (this.inScenario) {
      // Inside a scenario the transaction is already rolled back at the end.
      return fn((sql, params = []) => this.askAsOwner(sql, params));
    }
    await this.raw("begin read only");
    try {
      return await fn(async (sql, params = []) =>
        (await this.c().query({ text: sql, values: params, queryMode: "extended" })).rows);
    } finally {
      await this.raw("rollback");
    }
  }
}

/** The three-digit prefix of the newest migration file in this checkout. */
function localMigrationHead(): string | null {
  try {
    const files = readdirSync("supabase/migrations").filter((f) => /^\d{3}_.*\.sql$/.test(f)).sort();
    return files.at(-1)?.slice(0, 3) ?? null;
  } catch {
    return null;
  }
}
