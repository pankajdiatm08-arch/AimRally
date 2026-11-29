import { createHmac, randomUUID, timingSafeEqual } from "crypto";
import { z } from "zod";
import { ok, fail, failValidation, failFromError } from "@/lib/api/response";
import { IS_PRODUCTION } from "@/lib/config/env";
import { dbAdmin, MOCK_DB, PGLITE_DB } from "@/lib/db/client";
import { readJsonObject } from "@/lib/api/body";

export const dynamic = "force-dynamic";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  ARRANGEMENT CHANNEL — FOR THE OUT-OF-PROCESS TEST RUNNER, ONLY
 * ═══════════════════════════════════════════════════════════════════════
 *  The Gherkin browser suite runs in its own process. Its step definitions
 *  arrange preconditions and assert postconditions through
 *  `tests/support/db.ts`, which built a Supabase client — so on a local
 *  driver every scenario died with `supabaseUrl is required`.
 *
 *  It cannot simply read the database itself: on `DB_DRIVER=mock` the store
 *  is in-memory INSIDE THE SERVER PROCESS, and on `DB_DRIVER=pglite` the
 *  database is a WASM instance in that same process. Neither is reachable
 *  from another process. So the server has to lend the runner a door.
 *
 *  ─── WHY THIS IS NOT A BACK DOOR ───────────────────────────────────────
 *
 *  ⚠️  1. THE ENV GUARD USES THE DERIVED CONSTANTS, NOT A RAW VARIABLE.
 *
 *      A proposed version checked `process.env.MOCK_DB !== "true"`. There
 *      is no such variable — `MOCK_DB` and `PGLITE_DB` are computed in
 *      `src/lib/db/client.ts` from `DB_DRIVER`, so that check is always
 *      true and would have made this endpoint 403 on every call: dead code
 *      that looked like a feature.
 *
 *      `IS_PRODUCTION` likewise, rather than `NODE_ENV === "production"`.
 *      This project has already been bitten by that: `NEXT_PUBLIC_APP_ENV=prod`
 *      is production and does not equal "production", and
 *      `src/lib/db/client.ts` carries the note about a deploy that booted
 *      on the CSV mock because of exactly that comparison.
 *
 *  ⚠️  2. IT FAILS CLOSED WITH NO SECRET CONFIGURED.
 *
 *      An unset `E2E_ARRANGE_SECRET` refuses everything. The unsafe
 *      direction would be to treat "no secret" as "no check", which is how
 *      a test hook becomes an unauthenticated write endpoint.
 *
 *  ⚠️  3. THE SECRET IS A HEADER, COMPARED IN CONSTANT TIME.
 *
 *      In the body it ends up in request logs and in any error envelope
 *      that echoes the payload. And `!==` on a secret leaks its length and
 *      prefix through timing — `timingSafeEqual` over a fixed-length HMAC
 *      of each side removes both the timing signal and the length one.
 *
 *  ⚠️  4. EVERY IDENTIFIER IS VALIDATED; NOTHING IS `z.any()`.
 *
 *      `where` keys and `values` keys become COLUMN NAMES. A schema of
 *      `z.record(z.any())` satisfies rule 8 on paper and passes arbitrary
 *      strings into a query builder. Tables are an allowlist enum, columns
 *      must match a plain-identifier pattern, and anything else is a 422.
 *
 *  ⚠️  5. IT USES THE SERVICE CLIENT, WHICH IS THE POINT.
 *
 *      `dbAdmin()` bypasses RLS. That is what `serviceClient()` did and
 *      what arrangement requires: a test must be able to set up state the
 *      product forbids (an unverified phone, a dormant vertical, a pending
 *      mentor) and then assert on rows the caller under test cannot read.
 *      Access-control assertions belong in the scenarios, against the
 *      app's own routes — never through this door.
 *
 *  ⚠️  NO AUDIT ROWS. Every privileged mutation writes an audit row (rule
 *      6) — but this is not a product mutation, it is fixture arrangement,
 *      and writing one per test operation would flood the append-only log
 *      that other scenarios then assert on. `audit_log` is readable here
 *      precisely so those assertions can be made.
 */

/**
 * Tables the suite genuinely arranges or inspects, derived from the twelve
 * helpers in `tests/support/db.ts`. Adding one is a deliberate act.
 */
const ALLOWED_TABLES = [
  "profiles",
  "role_memberships",
  "learner_profiles",
  "learner_interests",
  "mentor_profiles",
  "admin_profiles",
  "admin_email_domains",
  "verticals",
  "feature_flags",
  "flag_audit",
  "audit_log",
  /**
   * 186. A test must be able to move a class's clock.
   *
   * "This class already finished but is still marked `scheduled`" is a state
   * the product must handle and no API can legitimately create — every
   * writing path refuses a start date in the past, which is correct. Without
   * a door to arrange it, the only way to cover the defect would be to wait
   * a fortnight, which is how it went uncovered in the first place.
   *
   * Note it cannot be arranged by marking the class `completed` instead:
   * `completed` is the state the product always handled correctly, and
   * `scheduled`-but-over is the one that produced the bug.
   */
  "sessions",
  /**
   * 188. A test must be able to age a seat hold past its deadline.
   *
   * The alternative is waiting fifteen real minutes, which is how the leak
   * went unnoticed in the first place — nothing ever released an abandoned
   * reservation and no test was ever going to sit still long enough to
   * notice.
   */
  "session_participants",
  /**
   * 302. A test must be able to age an open room past a part boundary.
   *
   * Which continuation meeting is live is decided from `live_rooms.opened_at`
   * alone; proving the minute-35 switch in a browser otherwise means sitting
   * through 35 real minutes. The bearer links live in their own tables,
   * which are deliberately NOT on this list.
   */
  "live_rooms",
] as const;

/** `a_b`, `a_b_1`. No dots, no quotes, no spaces, no wildcards. */
const IDENT = /^[a-z_][a-z0-9_]*$/;
const column = z.string().regex(IDENT, "not a plain column identifier");

const filterSchema = z
  .array(
    z.object({
      col: column,
      op: z.enum(["eq", "neq", "is", "in", "ilike", "gte", "lte"]),
      val: z.unknown(),
    }),
  )
  .max(8)
  .default([]);

const bodySchema = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("select"),
    table: z.enum(ALLOWED_TABLES),
    columns: z.array(column).max(40).default([]),
    filters: filterSchema,
    limit: z.number().int().min(1).max(2000).default(500),
    order: z.object({ col: column, ascending: z.boolean().default(true) }).optional(),
  }),
  z.object({
    op: z.literal("insert"),
    table: z.enum(ALLOWED_TABLES),
    values: z.record(column, z.unknown()),
  }),
  z.object({
    op: z.literal("upsert"),
    table: z.enum(ALLOWED_TABLES),
    values: z.record(column, z.unknown()),
    onConflict: z.array(column).min(1).max(4),
  }),
  z.object({
    op: z.literal("update"),
    table: z.enum(ALLOWED_TABLES),
    values: z.record(column, z.unknown()),
    filters: filterSchema,
  }),
  z.object({
    op: z.literal("delete"),
    table: z.enum(ALLOWED_TABLES),
    filters: filterSchema,
  }),
  /**
   * ⚠️  CREATING A USER IS A SERVER-SIDE OPERATION BECAUSE THE TWO LOCAL
   *     DRIVERS NEED OPPOSITE THINGS, AND THE CLIENT CANNOT KNOW WHICH.
   *
   *     On a real project GoTrue writes `auth.users` and the
   *     `handle_new_user` trigger creates the profile, an ACTIVE learner
   *     membership and a bare `learner_profiles` row.
   *
   *       • `mock` has no `auth.users`, no foreign keys and no triggers, so
   *         the three rows must be written explicitly.
   *       • `pglite` has all three. Writing `profiles` first is REFUSED —
   *         `insert or update on table "profiles" violates foreign key
   *         constraint "profiles_id_fkey"` — and writing the profile at all
   *         is wrong, because inserting `auth.users` already produced it.
   *
   *     ⚠️  THE ENTIRE GHERKIN BROWSER SUITE WAS PASSING ONLY BECAUSE THE
   *         MOCK HAS NO FOREIGN KEYS. Pointed at real Postgres, all 8 smoke
   *         scenarios failed on `profiles_id_fkey` before the first
   *         assertion — every one of them arranges an actor first.
   *
   *     Deciding this in `arrangeClient.ts` was the original mistake: the
   *     test process does not know which driver the server booted, and a
   *     three-insert emulation of a trigger is exactly the kind of thing
   *     that silently diverges from the trigger. Here, `pglite` gets to use
   *     the REAL one.
   */
  z.object({
    op: z.literal("createUser"),
    email: z.string().email(),
    fullName: z.string().min(1).max(200).optional(),
  }),
]);

/**
 * Constant-time secret comparison over equal-length digests.
 *
 * HMAC first because `timingSafeEqual` THROWS on a length mismatch, and
 * that throw is itself a length oracle. Hashing both sides makes the
 * comparison always 32 bytes.
 */
function secretMatches(presented: string | null, expected: string): boolean {
  if (!presented) return false;
  const key = "arrange-secret-compare";
  const a = createHmac("sha256", key).update(presented).digest();
  const b = createHmac("sha256", key).update(expected).digest();
  return timingSafeEqual(a, b);
}

export async function POST(req: Request) {
  // Structural gate first: no local driver, no door. Not reachable in
  // production even if a secret were somehow configured there.
  if (IS_PRODUCTION || !(MOCK_DB || PGLITE_DB)) {
    return fail("NOT_FOUND", "No such endpoint.", 404);
  }

  const expected = process.env.E2E_ARRANGE_SECRET?.trim();
  if (!expected) {
    return fail(
      "FEATURE_DISABLED",
      "The arrangement channel is not configured. Set E2E_ARRANGE_SECRET to enable it.",
      403,
    );
  }
  if (!secretMatches(req.headers.get("x-arrange-secret"), expected)) {
    return fail("UNAUTHENTICATED", "Bad or missing arrangement secret.", 401);
  }

  const parsed = bodySchema.safeParse(await readJsonObject(req));
  if (!parsed.success) return failValidation(parsed.error);
  const input = parsed.data;

  try {
    const sb = dbAdmin();

    if (input.op === "createUser") {
      const id = randomUUID();
      const fullName = input.fullName ?? input.email.split("@")[0];

      if (PGLITE_DB) {
        /**
         * Insert `auth.users` and let `handle_new_user` do the rest — the
         * same path `src/lib/db/pglite/instance.ts` seeds through, and the
         * same one GoTrue triggers on a real project. `dbAdmin()` is the
         * RLS-bypassing client and `bypassrls` does NOT bypass GRANTs, which
         * is why the boot grants insert on `auth.users` to `service_role`.
         *
         * `from("auth.users")`, not `.schema("auth").from("users")`: the
         * bridge implements `.from()` and `.rpc()` and no `.schema()`, so the
         * SDK spelling returns `undefined` and 500s. The bridge accepts a
         * schema-qualified table and validates both halves as identifiers.
         */
        const { error } = await sb
          .from("auth.users")
          .insert({ id, email: input.email, raw_user_meta_data: { full_name: fullName } });
        if (error) return fail("CONFLICT", error.message, 409);
        return ok({ userId: id, createdBy: "auth.users + handle_new_user trigger" }, 201);
      }

      // `mock`: no auth.users, no trigger, no FKs — so write what the
      // trigger would have. Order still matters for `deleteUser`'s reverse.
      const profile = await sb
        .from("profiles")
        .insert({ id, email: input.email, full_name: fullName, timezone: "Asia/Kolkata" })
        .select();
      if (profile.error) return fail("CONFLICT", profile.error.message, 409);

      const membership = await sb
        .from("role_memberships")
        .insert({ user_id: id, role: "learner", status: "active" })
        .select();
      if (membership.error) return fail("CONFLICT", membership.error.message, 409);

      const learner = await sb.from("learner_profiles").insert({ user_id: id }).select();
      if (learner.error) return fail("CONFLICT", learner.error.message, 409);

      return ok({ userId: id, createdBy: "three explicit inserts (mock has no trigger)" }, 201);
    }

    if (input.op === "select") {
      let q = sb.from(input.table).select(input.columns.length ? input.columns.join(", ") : "*");
      for (const f of input.filters) q = applyFilter(q, f);
      if (input.order) q = q.order(input.order.col, { ascending: input.order.ascending });
      const { data, error } = await q.limit(input.limit);
      if (error) return fail("CONFLICT", error.message, 409);
      return ok({ rows: data ?? [] });
    }

    if (input.op === "insert") {
      const { data, error } = await sb.from(input.table).insert(input.values).select();
      if (error) return fail("CONFLICT", error.message, 409);
      return ok({ rows: data ?? [] }, 201);
    }

    if (input.op === "upsert") {
      const { data, error } = await sb
        .from(input.table)
        .upsert(input.values, { onConflict: input.onConflict.join(",") })
        .select();
      if (error) return fail("CONFLICT", error.message, 409);
      return ok({ rows: data ?? [] });
    }

    if (input.op === "update") {
      let q = sb.from(input.table).update(input.values);
      for (const f of input.filters) q = applyFilter(q, f);
      const { data, error } = await q.select();
      if (error) return fail("CONFLICT", error.message, 409);
      return ok({ rows: data ?? [] });
    }

    // delete
    let q = sb.from(input.table).delete();
    /**
     * ⚠️  AN UNFILTERED DELETE IS REFUSED. `delete()` with no `where` empties
     *     the table, and a shim bug that drops its filters would silently
     *     wipe `profiles` between scenarios — every later run then fails for
     *     a reason that has nothing to do with the code under test.
     */
    if (input.filters.length === 0) {
      return fail("VALIDATION_FAILED", "A delete must carry at least one filter.", 422);
    }
    for (const f of input.filters) q = applyFilter(q, f);
    const { error } = await q;
    if (error) return fail("CONFLICT", error.message, 409);
    return ok({ rows: [] });
  } catch (e) {
    return failFromError(e);
  }
}

/**
 * Just the comparison methods this route uses, named structurally.
 *
 * ⚠️  NOT `any`, AND NOT AN `eslint-disable` EITHER. The first version used
 *     `any` with a disable comment for `@typescript-eslint/no-explicit-any`
 *     — a rule this project does not configure, so ESLint failed on the
 *     comment itself ("Definition for rule … was not found"). A structural
 *     type needs neither, and it also documents exactly which seven
 *     operators the arrangement channel can express.
 *
 *     `val` is optional because `is` legitimately carries `null` and Zod
 *     treats an absent `unknown` as optional.
 */
type Comparable = {
  eq(col: string, val: unknown): Comparable;
  neq(col: string, val: unknown): Comparable;
  is(col: string, val: unknown): Comparable;
  in(col: string, val: unknown[]): Comparable;
  gte(col: string, val: unknown): Comparable;
  lte(col: string, val: unknown): Comparable;
  /**
   * ⚠️  OPTIONAL, AND THE FALLBACK IS NOT COSMETIC.
   *
   *     The mock query builder implements eighteen methods and `ilike` is
   *     NOT among them (see `src/lib/db/mock/query.ts`). `findProfileByEmail`
   *     calls `.ilike("email", …)`, so on `DB_DRIVER=mock` this must degrade
   *     to `eq` rather than call a method that does not exist.
   *
   *     A refactor removed this guard and the offline Gherkin run collapsed
   *     from 21 passing steps to 1 — every scenario that looks a profile up
   *     by email died on `q.ilike is not a function`. Case-insensitivity is
   *     the only thing lost, and the fixtures use lowercase addresses.
   */
  ilike?(col: string, val: string): Comparable;
};

function applyFilter<T>(builder: T, f: { col: string; op: string; val?: unknown }): T {
  const q = builder as unknown as Comparable;
  switch (f.op) {
    case "eq": return q.eq(f.col, f.val) as unknown as T;
    case "neq": return q.neq(f.col, f.val) as unknown as T;
    case "is": return q.is(f.col, f.val ?? null) as unknown as T;
    case "in": return q.in(f.col, Array.isArray(f.val) ? f.val : []) as unknown as T;
    case "ilike":
      return (q.ilike
        ? q.ilike(f.col, String(f.val))
        : q.eq(f.col, f.val)) as unknown as T;
    case "gte": return q.gte(f.col, f.val) as unknown as T;
    case "lte": return q.lte(f.col, f.val) as unknown as T;
    default: return builder;
  }
}
