/**
 * ═══════════════════════════════════════════════════════════════════════
 *  DOES THE BRIDGE ACTUALLY ENFORCE RLS?
 * ═══════════════════════════════════════════════════════════════════════
 *  This is the only question that matters about this driver. A bridge that
 *  returns rows is easy; a bridge that returns the RIGHT rows to the WRONG
 *  caller is worse than no bridge, because every access-control test built
 *  on it would report PASS and never be able to fail.
 *
 *  So the first assertion is deliberately a NEGATIVE one: `anon` must get
 *  nothing back from `profiles`. If that passes only because the table is
 *  empty, the test is worthless — so a row is inserted as `service_role`
 *  first, and `service_role` is asserted to SEE it. Two assertions, one
 *  row: one proves the data is there, the other proves the policy hides it.
 *
 *  `PgBridgeQuery` is exercised directly with an injected context rather
 *  than through `createPgliteClient()`, because that reads `cookies()` from
 *  `next/headers` and there is no request here.
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { withSession, pgliteStatus, type SessionContext } from "./instance";
import { PgBridgeQuery } from "./query";

/** Same path `instance.ts` applies from, so the two cannot disagree. */
const MIGRATIONS = join(process.cwd(), "supabase", "migrations");

const ALICE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BOB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const service: SessionContext = { role: "service_role", userId: null };
const anon: SessionContext = { role: "anon", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });

const q = (table: string, ctx: SessionContext) => new PgBridgeQuery(table, async () => ctx);

// 168 migrations against a WASM Postgres is not a millisecond operation.
const BOOT_MS = 180_000;

describe("pglite bridge", () => {
  beforeAll(async () => {
    // Create the two auth users. Migration 005 puts a trigger on
    // auth.users that creates the matching profile row, so this exercises
    // a real trigger as a side effect of arranging the fixture.
    await withSession(service, async (sql) => {
      for (const [id, email, name] of [
        [ALICE, "alice@example.test", "Alice"],
        [BOB, "bob@example.test", "Bob"],
      ]) {
        // `$3::text` because jsonb_build_object takes "any" and Postgres
        // cannot infer a bare parameter's type from it.
        await sql.query(
          `insert into auth.users (id, email, raw_user_meta_data)
           values ($1::uuid, $2::text, jsonb_build_object('full_name', $3::text))
           on conflict (id) do nothing`,
          [id, email, name],
        );
      }
    });
  }, BOOT_MS);

  it("boots real Postgres with every migration applied", async () => {
    const status = await pgliteStatus();
    expect(status.booted).toBe(true);
    /**
     * ⚠️  COUNTED FROM THE DIRECTORY, NOT PINNED TO A LITERAL.
     *
     *     This was `toBe(169)` and migration 170 broke it — a test failing
     *     because the thing it measures grew, which is a maintenance tax with
     *     no safety in it: the only available fix is to type the new number,
     *     and a number you update to match reality asserts nothing about
     *     reality.
     *
     *     Comparing against the files on disk keeps the assertion that
     *     actually matters — EVERY migration present was applied, none
     *     silently skipped — and needs no edit when the next one lands.
     */
    const onDisk = readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).length;
    expect(onDisk).toBeGreaterThan(160); // sanity: we found the directory
    expect(status.migrations).toBe(onDisk);
    // 210 `create table public.` statements exist across the migrations;
    // asserting a floor rather than the exact number, because a later
    // migration may legitimately drop one.
    expect(status.tables).toBeGreaterThan(180);
  }, BOOT_MS);

  it("service_role sees the row (so the negative test below means something)", async () => {
    const { data, error } = await q("profiles", service).select("id, email").eq("id", ALICE);
    expect(error).toBeNull();
    expect((data as unknown[]).length).toBe(1);
  });

  it("anon gets ZERO rows from profiles - the policy, not an empty table", async () => {
    const { data, error } = await q("profiles", anon).select("id, email").eq("id", ALICE);
    // Either the grant layer refuses or the policy filters. Both are
    // correct; what must NOT happen is Alice's row coming back.
    if (error) {
      expect(error.code).toBeTruthy();
    } else {
      expect((data as unknown[]).length).toBe(0);
    }
  });

  it("authenticated sees own profile and not somebody else's", async () => {
    const mine = await q("profiles", as(ALICE)).select("id").eq("id", ALICE);
    expect(mine.error).toBeNull();
    expect((mine.data as unknown[]).length).toBe(1);

    const theirs = await q("profiles", as(ALICE)).select("id").eq("id", BOB);
    expect(theirs.error).toBeNull();
    // profiles_self_read is self-only. This is the assertion the mock
    // driver could not make before the RLS simulator, and the one
    // migration 162's bug turned on.
    expect((theirs.data as unknown[]).length).toBe(0);
  });

  it("applies column defaults, so created_at is not the epoch", async () => {
    // The mock driver's defect: nothing applies `default now()`, so an
    // inserted notification renders as 1/1/1970. Real Postgres does.
    const inserted = await q("audit_log", service).insert({
      actor_id: null,
      actor_role: null,
      action: "bridge.test.default_timestamp",
      entity_type: "profile",
      entity_id: null,
      metadata: {},
    });
    expect(inserted.error).toBeNull();
    const rows = inserted.data as { created_at?: string }[];
    expect(rows.length).toBe(1);
    const createdAt = rows[0]?.created_at;
    expect(createdAt).toBeTruthy();
    expect(new Date(String(createdAt)).getFullYear()).toBeGreaterThan(2020);
  });

  it("surfaces a real unique violation as 23505", async () => {
    const row = {
      user_id: ALICE,
      event_type: "invite_received",
      entity_id: "bridge-test-dupe",
      channel: "in_app",
    };
    const first = await q("notification_log", service).insert(row);
    expect(first.error).toBeNull();
    const second = await q("notification_log", service).insert(row);
    // The constraint IS the idempotency guarantee for notifications, and
    // callers branch on this code.
    expect(second.error?.code).toBe("23505");
  });

  it("binds values instead of interpolating them", async () => {
    // An apostrophe in a value must not be able to end the string literal.
    // Under a string-interpolating builder this throws a syntax error.
    const { error } = await q("profiles", service).select("id").eq("email", "o'brien@example.test");
    expect(error).toBeNull();
  });

  it("refuses an identifier that is not a plain name", async () => {
    const { error } = await q("profiles", service).select("id; drop table profiles");
    expect(error).not.toBeNull();
    expect(error?.message).toContain("refusing to build SQL");
  });

  it("returns no rows for an empty in() rather than a syntax error", async () => {
    const { data, error } = await q("profiles", service).select("id").in("id", []);
    expect(error).toBeNull();
    expect((data as unknown[]).length).toBe(0);
  });

  /**
   * ⚠️  REGRESSION TEST FOR A DEPLOY-BLOCKING BUG THIS FILE FOUND.
   *
   *     164 declared a self-referencing CTE without `recursive`, so this
   *     function raised 42P01 `relation "chain" does not exist` on EVERY
   *     call. It is the only function `src/lib/config/flags.ts` calls, so
   *     on real Postgres every flag read would have failed, `getConfig()`
   *     would have failed closed, and every gated feature in the product
   *     would have appeared switched off. 169 fixes it.
   *
   *     `create function` does not resolve relations inside a plpgsql
   *     body, so applying all 169 migrations cleanly proves nothing here.
   *     The function has to be CALLED. Asserting a non-empty result
   *     rather than merely "did not throw", because a broken hierarchy
   *     could also silently return zero rows.
   */
  it("resolves feature flags through the real function (164 could not)", async () => {
    const rows = await withSession(as(ALICE), async (sql) => {
      const res = await sql.query<{ key: string; enabled: boolean; source: string }>(
        "select key, enabled, source from public.feature_flags_for_current_user()",
      );
      return res.rows;
    });
    expect(rows.length).toBeGreaterThan(50);
    for (const row of rows.slice(0, 5)) {
      expect(typeof row.key).toBe("string");
      expect(typeof row.enabled).toBe("boolean");
      expect(typeof row.source).toBe("string");
    }
  });
});
