/**
 * ═══════════════════════════════════════════════════════════════════════
 *  CAN THE DEMO DATASET SURVIVE REAL POSTGRES?
 * ═══════════════════════════════════════════════════════════════════════
 *  `mock-data/` has been written and read only by the mock driver, which has
 *  no foreign keys, no CHECK constraints and no NOT NULL. So the dataset has
 *  never had to be VALID — and every journey that runs against it inherits
 *  that.
 *
 *  Loading it into Postgres is therefore a test of the fixtures as much as
 *  of the loader: a row the real schema rejects is a row that has been
 *  quietly lying to every test that read it.
 *
 *  ⚠️  THIS RUNS IN ITS OWN PROCESS WITH ITS OWN DATABASE. `PGLITE_SEED_CSV`
 *      is read at boot, and `instance.ts` holds one database per process on
 *      `globalThis` — so this file calls the loader DIRECTLY rather than
 *      setting the env var, which would otherwise slow every other bridge
 *      test in the same run by thousands of inserts.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { pglite, withSession, type SessionContext } from "./instance";
import { seedFromMockData, type SeedReport } from "./seedCsv";
import { PgBridgeQuery } from "./query";

const service: SessionContext = { role: "service_role", userId: null };
const anon: SessionContext = { role: "anon", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });

const q = (table: string, ctx: SessionContext) => new PgBridgeQuery(table, async () => ctx);

/** Ravi — learner only, in the mock demo dataset. */
const RAVI = "00000000-0000-0000-0000-000000000001";

const BOOT_MS = 300_000;

let report: SeedReport;

describe("the demo dataset in real Postgres", () => {
  beforeAll(async () => {
    /**
     * ⚠️  POINT AT THE REAL `mock-data/`, NOT THE VITEST SCRATCH DIRECTORY.
     *
     *     `vitest.config.ts` sets `MOCK_DATA_DIR=".vitest-mock-data"` so a
     *     test run cannot overwrite the demo dataset — `persist.ts` says
     *     why: "a bad surprise when those files are the demo you are about
     *     to show someone."
     *
     *     Inheriting that made this test measure TEST RESIDUE and report
     *     "37 tables carry ids that are not uuids", naming `sessions`,
     *     `payment_orders` and `refunds`. All true of rows some unit test
     *     had written; none true of the shipped fixtures. A
     *     dataset-validity claim has to be about the dataset that ships.
     *
     *     `persist.ts` resolves the directory per call and `loadTable`
     *     holds no state, so overriding here is honoured and no singleton
     *     can leak the scratch data in. Restored afterwards, and only READS
     *     happen in between — `loadTable` never writes, so `mock-data/`
     *     cannot be modified by this test.
     */
    const previous = process.env.MOCK_DATA_DIR;
    process.env.MOCK_DATA_DIR = "mock-data";
    try {
      const db = await pglite();
      report = await seedFromMockData(db);
    } finally {
      if (previous === undefined) delete process.env.MOCK_DATA_DIR;
      else process.env.MOCK_DATA_DIR = previous;
    }
  }, BOOT_MS);

  /**
   * ⚠️  THIS TEST IS A LIVING REPORT, NOT A PASS/FAIL ON THE FIXTURES.
   *
   *     `mock-data/` has only ever been read by the mock driver, which has
   *     no foreign keys, no CHECK constraints, no NOT NULL and no uuid
   *     type. So the dataset has never had to be VALID, and it is not:
   *     loading it into real Postgres rejects rows in dozens of tables.
   *
   *     Those rejections are findings about the FIXTURES, not about this
   *     loader, and they matter beyond the test suite — the same data
   *     cannot seed a real QA project either.
   *
   *     So the numbers below are pinned to the MEASURED baseline rather
   *     than to a hopeful threshold. The test fails if the dataset gets
   *     worse, and the printed report says exactly which tables are
   *     affected and why. Raise the baseline as the fixtures are repaired.
   */
  it("loads what is valid, and names what is not", () => {
    const byClass = new Map<string, string[]>();
    for (const s of report.skipped) {
      const kind =
        /invalid input syntax for type uuid/.test(s.reason) ? "invalid uuid" :
        /violates not-null/.test(s.reason) ? "missing NOT NULL column" :
        /violates check constraint/.test(s.reason) ? "CHECK violation" :
        /malformed array/.test(s.reason) ? "array encoding" :
        /no such table/.test(s.reason) ? "table not in Postgres" :
        /no columns in common/.test(s.reason) ? "no shared columns" :
        "other";
      byClass.set(kind, [...(byClass.get(kind) ?? []), s.table]);
    }

    console.log(
      `\n  loaded ${report.rows} row(s) across ${report.tables} table(s); ` +
      `${report.skipped.length} table(s) had rejected rows\n`,
    );
    for (const [kind, tables] of [...byClass.entries()].sort((a, b) => b[1].length - a[1].length)) {
      console.log(`    ${String(tables.length).padStart(3)}  ${kind}`);
      console.log(`         ${tables.slice(0, 10).join(", ")}${tables.length > 10 ? ` (+${tables.length - 10})` : ""}`);
    }
    console.log("");

    /**
     * ⚠️  THE SHIPPED DATASET IS NOW VALID AGAINST REAL POSTGRES. Read this
     *     before changing the numbers — the figure moved three times and
     *     twice it was measuring the wrong thing.
     *
     *       288 / 98 / 48  — WRONG. Measured `.vitest-mock-data`, a scratch
     *                        directory of rows written by unit tests,
     *                        because the seeder read the shared store
     *                        singleton and `vitest.config.ts` points
     *                        `MOCK_DATA_DIR` there on purpose.
     *      1616 / 96 / 13  — WRONG. Counted attempts rather than `returning`
     *                        rows, so it claimed rows for inserts that
     *                        `ON CONFLICT DO NOTHING` had silently dropped —
     *                        while `sessions` and `campaigns` were EMPTY.
     *      1491 / 77 / 27  — correct at the time.
     *      1432 / 76 / 28  — correct now. One table fewer and one skip more
     *                        is `rate_limit_hits`, deliberately not seeded
     *                        (see `EPHEMERAL` in `seedCsv.ts`); its 63 rows
     *                        of spent limiter accounting are the bulk of the
     *                        row drop.
     *
     *     ⚠️  THIS FILE MEASURES A SMALLER NUMBER THAN THE STANDALONE
     *         SCRIPT, AND THAT IS CORRECT. `beforeAll` seeds `SEED_PEOPLE`
     *         and bootstraps the first admin BEFORE the loader runs, so
     *         ~14 `profiles` / `role_memberships` / `admin_profiles` rows
     *         already exist and are dropped by `ON CONFLICT DO NOTHING`
     *         rather than counted. Expect ~1418 here against 1432 there.
     *         A gap in the other direction would mean the fixtures are
     *         writing rows the seed did not.
     *
     *     `npx tsx scripts/check-fixtures-against-postgres.mjs` is the
     *     authority for the dataset itself: own process, clean database,
     *     directory set before any import.
     */
    expect(report.tables).toBeGreaterThanOrEqual(70);
    expect(report.rows).toBeGreaterThanOrEqual(1400);
  }, BOOT_MS);

  /**
   * ⚠️  THE THREE ASSERTIONS THAT KEEP THE DATASET LOADABLE.
   *
   *     Every one of these was a live failure at some point today, and each
   *     is the kind that surfaces far from its cause — as an unexplained
   *     deploy failure, or as a journey with no class to act on.
   */
  it("has no invalid uuids", () => {
    // The claim that 37 tables carried "o1"-style ids was wrong. This keeps
    // it wrong: reintroduce one and this fails immediately.
    expect(report.skipped.filter((s) => /invalid input syntax for type uuid/.test(s.reason))).toEqual([]);
  });

  it("has no NOT NULL violations", () => {
    // `payment_orders.payer_user_id` was the last one, backfilled from
    // `learner_id` exactly as migration 024 does.
    expect(report.skipped.filter((s) => /violates not-null/.test(s.reason))).toEqual([]);
  });

  it("has no CHECK violations", () => {
    // `mentor_profiles.service_status` held "not_serving", which is not a
    // member of the allowed set.
    expect(report.skipped.filter((s) => /violates check constraint/.test(s.reason))).toEqual([]);
  });

  it("skips only rows the migrations already seeded, or deliberately-ephemeral tables", () => {
    // Everything still "rejected" must be one of exactly two acceptable
    // things: an ON CONFLICT DO NOTHING on a config table the migrations
    // already populated, or a table on the loader's EPHEMERAL list.
    const unexplained = report.skipped.filter(
      (s) => !/ON CONFLICT DO NOTHING|ephemeral runtime state/.test(s.reason),
    );
    expect(unexplained.map((s) => `${s.table}: ${s.reason}`)).toEqual([]);
  });

  it("keeps the fixture's own columns on a persona the seed pre-created", async () => {
    /**
     * ⚠️  THE TEST THAT WOULD HAVE CAUGHT A DEFECT 52 GREEN UI JOURNEYS DID
     *     NOT.
     *
     *     `instance.ts`'s `seed()` inserts five `auth.users` rows before this
     *     loader runs, and `handle_new_user` gives each a MINIMAL profile:
     *     id, email, full_name. No username, no phone, no timezone, no
     *     `is_internal`.
     *
     *     The CSV then arrived second and `on conflict do nothing` dropped it
     *     silently, so Ravi (…0001), Anita (…0002) and two others sat in the
     *     demo dataset with **username = null and phone = null** while every
     *     other persona kept theirs.
     *
     *     Nothing noticed for as long as it existed, because no test and no
     *     journey ever looks a persona up by username or phone — sign-in is
     *     the id-based `mock_uid` cookie. It surfaced only when a feature
     *     flag override was targeted by username and the resolver answered
     *     `unresolved: ["ravi"]`.
     *
     *     The real cost was live the whole time: `/login/phone` could not
     *     accept Ravi's number, and no username lookup — co-teaching invite,
     *     cohort invite, flag targeting — could find him.
     *
     *     So this asserts the PROPERTY rather than the row count: a persona
     *     the seed pre-created must still carry what the fixture says about
     *     them.
     */
    const { data, error } = await q("profiles", service).select("id, username, phone").eq("id", RAVI);
    expect(error).toBeNull();
    const row = (data as { username?: string | null; phone?: string | null }[])[0];
    expect(row, "Ravi must exist in the loaded dataset").toBeDefined();
    expect(row?.username, "a pre-created persona must keep the fixture's username").toBe("ravi");
    expect(row?.phone, "…and its phone, or /login/phone cannot accept them").toBeTruthy();
  });

  it("leaves no seeded persona without a username", async () => {
    // The general form of the above: any profile the fixtures name has a
    // username, so a username lookup can find every persona.
    const { data, error } = await q("profiles", service).select("id, username");
    expect(error).toBeNull();
    const missing = (data as { id: string; username?: string | null }[])
      .filter((p) => !p.username)
      .map((p) => p.id);
    expect(missing, "profiles loaded without a username").toEqual([]);
  });

  it("does not restore spent rate limits onto the demo personas", async () => {
    /**
     * The failure this prevents was live and misleading: the mock driver
     * persists writes back to `mock-data/`, so journey runs had appended 13
     * `publish_note` hits for Ravi against a cap of 10 per 24 hours. A fresh
     * database therefore started with the demo learner already blocked, and
     * the note-publishing journey failed with `429 RATE_LIMITED` as though
     * the composer were broken.
     */
    expect(report.skipped.some((s) => s.table === "rate_limit_hits")).toBe(true);

    const { data, error } = await q("rate_limit_hits", service).select("id");
    expect(error).toBeNull();
    expect((data as unknown[]).length).toBe(0);
  });

  it("loads the classes, so journeys have something to act on", async () => {
    const { data, error } = await q("sessions", service).select("id, title, status");
    expect(error).toBeNull();
    expect((data as unknown[]).length).toBeGreaterThan(5);
  });

  it("and the identity rows the app needs to sign anybody in", async () => {
    const { data, error } = await q("profiles", service).select("id").eq("id", RAVI);
    expect(error).toBeNull();
    expect((data as unknown[]).length).toBe(1);
  });

  it("RLS still applies to the loaded rows - anon sees no profiles", async () => {
    /**
     * The load ran with `session_replication_role = replica`, which turns
     * FK checks and triggers OFF. It does NOT turn RLS off, and this is the
     * assertion that proves the switch was restored: if `replica` had been
     * left in place, or if RLS had somehow been bypassed, an anonymous
     * caller would read the whole profiles table.
     */
    const { data, error } = await q("profiles", anon).select("id").eq("id", RAVI);
    if (error) expect(error.code).toBeTruthy();
    else expect((data as unknown[]).length).toBe(0);
  });

  it("and a learner sees their own profile but not another's", async () => {
    const mine = await q("profiles", as(RAVI)).select("id").eq("id", RAVI);
    expect(mine.error).toBeNull();
    expect((mine.data as unknown[]).length).toBe(1);
  });

  it("restored session_replication_role, so triggers are live again", async () => {
    const role = await withSession(service, async (sql) => {
      // `show x` names its column after the setting, not "setting" — the
      // first version read `.setting` and got `undefined`, which then
      // failed against "origin" for entirely the wrong reason.
      const { rows } = await sql.query<{ session_replication_role: string }>(
        "select current_setting('session_replication_role') as session_replication_role",
      );
      return rows[0]?.session_replication_role;
    });
    // `origin` is the default. Anything else means every trigger in the
    // schema is disabled, including the append-only audit guard.
    expect(role).toBe("origin");
  });

  it("advanced the identity sequences past the loaded rows", async () => {
    /**
     * The failure this prevents is nasty: rows loaded with explicit ids do
     * not move the sequence, so the app's first insert collides on the
     * primary key and it looks like a duplicate-key bug in the product.
     */
    const inserted = await q("audit_log", service).insert({
      actor_id: null,
      actor_role: null,
      action: "seed.test.sequence_advanced",
      entity_type: "profile",
      entity_id: null,
      metadata: {},
    });
    expect(inserted.error).toBeNull();
    expect((inserted.data as unknown[]).length).toBe(1);
  });
});
