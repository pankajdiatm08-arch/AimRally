/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE BRIDGE CLIENT — what the app thinks is a Supabase client
 * ═══════════════════════════════════════════════════════════════════════
 *  Exposes exactly the surface `createMockClient()` does: `.from()`,
 *  `.rpc()`, `.auth.getUser()`. Nothing above this file changes.
 *
 *  ⚠️  `.rpc()` IS WHY THIS DRIVER EXISTS.
 *
 *      `mock/rpc.ts` is 16,577 lines of Postgres functions reimplemented
 *      by hand in TypeScript. All 716 of those functions already exist in
 *      the 168 migrations and already run in PGlite, so here `.rpc()` is
 *      ONE generic translation — and it is the real function, with its
 *      real security-definer semantics, its real exceptions and its real
 *      `raise exception` messages, instead of a second implementation
 *      that has to be kept in agreement with the first.
 *
 *      `mock/rpc.ts` is NOT deleted. `DB_DRIVER=mock` is the documented
 *      offline default and 1135 unit tests plus the whole dev loop depend
 *      on it. This is a third driver, not a replacement — so if the
 *      compiler here is wrong, nothing that works today stops working.
 *
 *  ⚠️  IDENTITY IS THE SAME COOKIE THE MOCK DRIVER USES.
 *
 *      `mock_uid` names a profile id. That is already how "signed in"
 *      works offline, and reusing it means `/api/dev/mock-signin`, the
 *      persona switcher, the Test Lab and every probe script keep working
 *      unchanged — while the rows they read are now filtered by real
 *      policies. The cookie is the AUTHENTICATION shim; the AUTHORISATION
 *      is genuinely Postgres.
 *
 *  ⚠️  ANONYMOUS IS `anon`, NOT `authenticated` WITH A NULL SUBJECT.
 *
 *      Supabase gives a signed-out visitor the `anon` role, and policies
 *      in this schema distinguish the two — `profiles_self_read` keys off
 *      `auth.uid()`, but table GRANTs differ by role, and `anon` has
 *      SELECT only. Handing a signed-out caller `authenticated` would let
 *      them attempt writes that production would refuse at the grant
 *      layer, before any policy ran.
 */
import { cookies } from "next/headers";
import { BOOT_COOKIE, BOOT_ID } from "../bootId";
import type { SessionContext } from "./instance";
import { withSession } from "./instance";
import { PgBridgeQuery, type QueryResult } from "./query";

/** The same cookie name the mock driver uses. Kept in sync deliberately. */
export const BRIDGE_UID_COOKIE = "mock_uid";

const IDENT = /^[a-z_][a-z0-9_]*$/;

async function callerContext(): Promise<SessionContext> {
  // `cookies()` is async in Next 15. Awaiting it is not optional — the
  // synchronous form throws, which is the first thing a naive port gets
  // wrong.
  const store = await cookies();
  /**
   * ⚠️  SCOPED TO THIS SERVER PROCESS, AND ON THIS DRIVER THAT IS A
   *     CORRECTNESS POINT RATHER THAN A TIDINESS ONE.
   *
   *     The pglite database lives in the server process and starts EMPTY
   *     every boot. A `mock_uid` from a previous boot therefore names a row
   *     in a database that no longer exists, so honouring it produced a
   *     signed-in shell over data that was never loaded for that person —
   *     and left the previous session's admin persona in place across a
   *     restart, which is how this was reported.
   *
   *     See `src/lib/db/bootId.ts`.
   */
  const sameBoot = store.get(BOOT_COOKIE)?.value === BOOT_ID;
  const uid = sameBoot ? store.get(BRIDGE_UID_COOKIE)?.value ?? null : null;
  return uid ? { role: "authenticated", userId: uid } : { role: "anon", userId: null };
}

const SERVICE_CONTEXT: SessionContext = { role: "service_role", userId: null };

/* ── function metadata, looked up once each ───────────────────────────── */

type FnShape = { returnsSet: boolean; returnsVoid: boolean; returnsComposite: boolean };
const fnCache = new Map<string, FnShape | null>();

async function describeFunction(
  sql: { query<T>(s: string, p?: unknown[]): Promise<{ rows: T[] }> },
  name: string,
): Promise<FnShape | null> {
  if (fnCache.has(name)) return fnCache.get(name) ?? null;
  const { rows } = await sql.query<{ returns_set: boolean; type_kind: string; type_name: string }>(
    `select p.proretset as returns_set, t.typtype as type_kind, t.typname as type_name
       from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
       join pg_type t on t.oid = p.prorettype
      where n.nspname = 'public' and p.proname = $1
      limit 1`,
    [name],
  );
  const row = rows[0];
  const shape: FnShape | null = row
    ? {
        returnsSet: row.returns_set === true,
        returnsVoid: row.type_name === "void",
        // 'c' = composite (a row type / table), 'p' = pseudo (record, void)
        returnsComposite: row.type_kind === "c" || row.type_name === "record",
      }
    : null;
  fnCache.set(name, shape);
  return shape;
}

/**
 * Shape the result the way the SDK does, so repositories that expect a
 * scalar keep getting a scalar.
 *
 * `select * from fn()` on a scalar-returning function yields one row with
 * one column named after the function. Handing that object back where a
 * number was expected is a silent type error that surfaces far away.
 */
function shapeRpcResult(name: string, rows: Record<string, unknown>[], shape: FnShape | null): unknown {
  if (shape?.returnsVoid) return null;
  if (shape?.returnsSet) return rows;
  const row = rows[0];
  if (row === undefined) return null;
  if (shape && !shape.returnsComposite) {
    const keys = Object.keys(row);
    const only = keys[0];
    if (keys.length === 1 && only !== undefined) return row[only];
  }
  return row;
}

function makeClient(context: () => Promise<SessionContext>) {
  return {
    from(table: string) {
      return new PgBridgeQuery(table, context);
    },

    async rpc(name: string, params?: Record<string, unknown>): Promise<QueryResult> {
      if (!IDENT.test(name)) {
        return { data: null, error: { message: `[pglite] refusing to call "${name}": not a plain identifier` } };
      }
      const args = params ?? {};
      const keys = Object.keys(args).filter((k) => args[k] !== undefined);
      for (const k of keys) {
        if (!IDENT.test(k)) {
          return { data: null, error: { message: `[pglite] refusing to call ${name}: argument "${k}" is not a plain identifier` } };
        }
      }
      // Named-argument call syntax, so argument ORDER does not matter -
      // the SDK passes an object and Postgres functions here have long
      // signatures with defaults.
      const argList = keys.map((k, i) => `${k} => $${i + 1}`).join(", ");
      const values = keys.map((k) => args[k]);

      try {
        return await withSession(await context(), async (sql) => {
          const shape = await describeFunction(sql, name);
          const { rows } = await sql.query<Record<string, unknown>>(
            `select * from public.${name}(${argList})`,
            values,
          );
          return { data: shapeRpcResult(name, rows, shape), error: null };
        });
      } catch (e) {
        const err = e as { message?: string; code?: string };
        return { data: null, error: { message: err?.message ?? String(e), code: err?.code } };
      }
    },

    auth: {
      async getUser() {
        const ctx = await context();
        if (!ctx.userId) return { data: { user: null }, error: null };
        return await withSession(ctx, async (sql) => {
          const { rows } = await sql.query<{ id: string; email: string | null }>(
            "select id, email from public.profiles where id = $1",
            [ctx.userId],
          );
          const row = rows[0];
          if (!row) return { data: { user: null }, error: null };
          return { data: { user: { id: row.id, email: row.email } }, error: null };
        });
      },
    },
  };
}

/** Request-scoped, RLS-subject client. The equivalent of `db()`. */
export function createPgliteClient() {
  return makeClient(callerContext);
}

/**
 * The RLS-bypassing client, for work with no user session to scope to.
 *
 * `service_role` is created `bypassrls` in the shim, mirroring Supabase.
 * `auth.uid()` is null and `auth.jwt()->>'role'` is `service_role`, so a
 * function that checks the second — `settle_refund_as_credit` does —
 * answers yes, and one that checks the first correctly refuses.
 */
export function createPgliteAdminClient() {
  return makeClient(async () => SERVICE_CONTEXT);
}

/**
 * A client bound to one fixed identity, for a test that drives the real
 * repositories as a named persona. The same `.from()` / `.rpc()` translation
 * the app uses — only the cookie read is replaced, because a test has no
 * request.
 */
export function createPgliteClientFor(ctx: SessionContext) {
  return makeClient(async () => ctx);
}
