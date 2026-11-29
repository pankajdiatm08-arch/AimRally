/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A CUCUMBER WORLD BACKED BY REAL POSTGRES — ON EITHER OF TWO TARGETS
 * ═══════════════════════════════════════════════════════════════════════
 *
 *    DB_TARGET=pglite  (default)  in-process Postgres, every migration applied
 *                                 at boot — `npm run test:db`
 *    DB_TARGET=qa                 the real Supabase QA project, every scenario
 *                                 one transaction, always rolled back —
 *                                 `npm run test:db:qa`
 *
 *  The step definitions do not know which one they are on. They call the
 *  helpers below (`becomeUser`, `askAsUser`, `askAsAnon`, `askAsService`…),
 *  and the target decides what those mean. See README.md in this folder.
 *
 *  ⚠️  THIS IS A SEPARATE WORLD FROM `tests/support/world.ts` ON PURPOSE.
 *      That one drives the HTTP surface of a deployed app and needs app
 *      credentials. This one cannot reach the application at all — it
 *      asserts on the DATABASE's own behaviour. They answer different
 *      questions; merging them would make every database assertion depend
 *      on a running app.
 *
 *  (This file was `pgliteWorld.ts` until the QA target existed. The
 *  PGlite-specific code, unchanged, is now `targets/pglite.ts`.)
 */
import { randomUUID } from "node:crypto";
import {
  setWorldConstructor, setDefaultTimeout, World, BeforeAll, AfterAll, Before, After,
} from "@cucumber/cucumber";
import { PgliteTarget } from "./targets/pglite";
import { QaTarget } from "./targets/qa";
import { toDbError, type DbTarget, type RequestRole, type Rows, type TargetName } from "./targets/types";
import { verifyQaCast, type CastMember, type CastRole } from "./personas";

export type { Rows } from "./targets/types";

/**
 * QA is ~300 ms per round trip and a step can take several; cucumber's
 * default 5 s would fail a healthy slow step. PGlite steps finish in
 * milliseconds either way, so one generous ceiling serves both.
 *
 * 60 s, not 30: a @spec arrangement step ("a session is full with 3 people
 * waitlisted") makes a class, its partner and five people — two dozen
 * statements, ~15 s on QA. A single HUNG statement is still cut off at 30 s
 * by the transaction's `statement_timeout` (targets/qa.ts).
 */
setDefaultTimeout(60_000);

let active: DbTarget | undefined;
let cast: Record<CastRole, CastMember> | undefined;

/** The target this process is running against. */
export function target(): DbTarget {
  if (!active) throw new Error("[db] no target — is the BeforeAll hook registered?");
  return active;
}

/**
 * The QA cast (seeded personas, verified in BeforeAll). `undefined` on
 * PGlite, where scenarios make their own people.
 */
export function qaCast(): Record<CastRole, CastMember> | undefined {
  return cast;
}

/**
 * ⚠️  FAIL CLOSED ON AN AMBIGUOUS TARGET. The profile names one target
 *     (`worldParameters.dbTarget`); the environment may name one
 *     (`DB_TARGET`). If both are present they must agree — a run that meant
 *     PGlite must never quietly reach QA, and one that meant QA must never
 *     report PGlite's greens as QA's.
 */
function chooseTarget(fromProfile: unknown): TargetName {
  const env = process.env.DB_TARGET?.trim().toLowerCase() || undefined;
  const profile = typeof fromProfile === "string" ? fromProfile.trim().toLowerCase() : undefined;
  if (env && profile && env !== profile) {
    throw new Error(`[db] DB_TARGET=${env} but the cucumber profile asks for '${profile}'. Refusing to guess.`);
  }
  const chosen = env ?? profile ?? "pglite";
  if (chosen !== "pglite" && chosen !== "qa") {
    throw new Error(`[db] unknown DB_TARGET '${chosen}' — expected 'pglite' or 'qa'.`);
  }
  return chosen;
}

/* ── The helpers steps call. Same names and meaning on both targets. ──── */

/** Who `auth.uid()` returns for the rest of the scenario. `null` = nobody. */
export async function becomeUser(userId: string | null): Promise<void> {
  await target().becomeUser(userId);
}

/**
 * The platform itself: no subject, JWT role `service_role` — what
 * `serviceStore()` sends for the sweeps. Pair it with
 * `askAsRole("service_role", …)`. Lasts until the next `becomeUser`.
 */
export async function becomeService(): Promise<void> {
  await target().becomeUser(null, "service_role");
}

/**
 * Make the seeded personas exist (no-op on QA; loads `mock-data/` into
 * PGlite once, the first time it is needed). See targets/types.ts.
 */
export async function ensurePersonas(): Promise<void> {
  const note = await target().ensurePersonas();
  if (note) console.log(`\n${note}`);
}

/** As the current person, role `authenticated` — RLS and grants apply. */
export async function askAsUser(sql: string, params: unknown[] = []): Promise<Rows> {
  return target().askAs("authenticated", sql, params);
}

/** Signed out: role `anon`, no subject. Leaves the scenario signed out. */
export async function askAsAnon(sql: string, params: unknown[] = []): Promise<Rows> {
  return target().askAs("anon", sql, params);
}

/** Any request role, for the rare step that must name it (e.g. `service_role`). */
export async function askAsRole(role: RequestRole, sql: string, params: unknown[] = []): Promise<Rows> {
  return target().askAs(role, sql, params);
}

/**
 * RLS bypassed — the table owner — for arrangement and for proving what
 * exists. (Named for the service role it stands in for; on both targets it
 * is in fact the owner, which bypasses RLS and every grant.)
 */
export async function askAsService(sql: string, params: unknown[] = []): Promise<Rows> {
  return target().askAsOwner(sql, params);
}

export class DbWorld extends World {
  /** Per-scenario ids. On PGlite they keep scenarios sharing one schema apart. */
  readonly ids = new Map<string, string>();
  /** Display names of the people a scenario is about, as the target holds them. */
  readonly names = new Map<string, string>();
  lastRows: Rows = [];
  lastError: string | null = null;
  /** SQLSTATE of the last refusal, so a step can say WHY it was refused. */
  lastErrorCode: string | null = null;

  get targetName(): TargetName {
    return target().name;
  }

  id(name: string): string {
    if (!this.ids.has(name)) this.ids.set(name, randomUUID());
    return this.ids.get(name)!;
  }

  /** Run something that may legitimately be refused, and keep the message. */
  async attempt(fn: () => Promise<Rows>): Promise<void> {
    this.lastError = null;
    this.lastErrorCode = null;
    try {
      this.lastRows = await fn();
    } catch (e) {
      this.lastRows = [];
      const err = toDbError(e);
      this.lastError = err.message;
      this.lastErrorCode = err.code;
      // `DB_TRACE=1` prints every refusal with its SQLSTATE — the quickest way
      // to see whether a "refused" assertion was refused for the right reason.
      if (process.env.DB_TRACE === "1") console.log(`[db] refused (${err.code ?? "no sqlstate"}): ${err.message}`);
    }
  }
}

/** The old name, so a step file written against `PgliteWorld` still type-checks. */
export type PgliteWorld = DbWorld;

setWorldConstructor(DbWorld);

BeforeAll({ timeout: 180_000 }, async function (this: { parameters?: Record<string, unknown> }) {
  const name = chooseTarget(this.parameters?.dbTarget);
  active = name === "qa" ? new QaTarget() : new PgliteTarget();
  const report = await active.boot();
  console.log(`\n${report.summary}`);
  for (const w of report.warnings) console.log(`[${name}] note: ${w}`);

  if (name === "qa") {
    cast = await active.readOnly((q) => verifyQaCast(q));
    console.log(
      `[qa] cast: ${Object.entries(cast).map(([role, p]) => `${role}=${p.username}`).join(", ")} `
      + "(seeded ids, verified on QA)",
    );
  }
});

/**
 * ⚠️  A @pglite-only SCENARIO MUST NOT REACH QA, EVEN BY A HAND-WRITTEN
 *     --tags. The QA profiles exclude the tag; this catches the run that
 *     overrode them. Failing, not skipping: a skip reads as "nothing to see".
 */
Before({ tags: "@pglite-only" }, function () {
  if (target().name !== "pglite") {
    throw new Error("[db] this scenario is tagged @pglite-only (see its reason in the feature file) and cannot run on QA");
  }
});

Before(async function (this: DbWorld) {
  await target().beginScenario();
  // Nobody, until a step says otherwise. A leaked identity from the previous
  // scenario is how an access-control suite passes for the wrong reason.
  await becomeUser(null);
  this.ids.clear();
  this.names.clear();
  this.lastRows = [];
  this.lastError = null;
  this.lastErrorCode = null;
});

/** Always — pass, fail or a thrown hook. On QA this is the rollback. */
After(async function () {
  if (active) await active.endScenario();
});

AfterAll(async function () {
  await active?.close();
  active = undefined;
});
