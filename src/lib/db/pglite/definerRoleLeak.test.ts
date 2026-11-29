/**
 * ═══════════════════════════════════════════════════════════════════════
 *  DOES A `security definer` CALL LEAVE THE NEXT RLS READ UNFILTERED?
 * ═══════════════════════════════════════════════════════════════════════
 *  This file exists to TEST A CLAIM I MADE, not to confirm it.
 *
 *  While mutation-testing migration 200's fix I removed the corrected
 *  count and left the now-unused `campaign_learner_counts` call in place —
 *  and the broken row-count read came back CORRECT. Removing the definer
 *  call entirely reproduced the defect at once. I attributed that to
 *  PGlite being a single connection and role state from a
 *  `security definer` function persisting afterwards, and wrote it into
 *  `CLAUDE.md` and the regression register as a documented trap.
 *
 *  ⚠️  THE ATTRIBUTION IS PROBABLY WRONG, WHICH IS WHY THIS IS A TEST AND
 *      NOT A GUARD. `withSession` does `set local role` INSIDE an explicit
 *      `db.transaction(...)`, and `SET LOCAL` reverts on commit — so the
 *      role should not survive the call at all. A definer function running
 *      as its owner and bypassing RLS *inside its own body* is correct and
 *      ordinary; it leaking outward would be a serious PGlite defect.
 *
 *      So: assert the honest thing. If the read AFTER a definer call is
 *      still filtered, there is no stickiness, the documentation is wrong,
 *      and it gets corrected. If it is not filtered, the trap is real and
 *      this is the guard for it. Either outcome is worth having; what is
 *      not worth having is a documented mechanism nobody checked.
 *
 *  ⚠️  PAIRED ASSERTIONS, as `visibility.test.ts` insists: the row is first
 *      proved to EXIST as `service_role`, because "the stranger sees
 *      nothing" is satisfied by an empty table.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

/*
 * ⚠️  SELF-SEEDED, BECAUSE VITEST DOES NOT LOAD `mock-data/`.
 *
 *     The first draft used the seeded pool `…0002`, and the
 *     `service_role` read came back with ZERO members — `PGLITE_SEED_CSV`
 *     is set by `npm run dev:pglite` and not by vitest, so the CSVs were
 *     never loaded. Every "the stranger sees nothing" assertion was then
 *     trivially true against an empty table, which is precisely the
 *     vacuity the paired existence check exists to catch. It caught it.
 */
const POOL = "22222222-2222-4222-8222-0000000f0001";
const ORIGINATOR = "00000000-0000-4000-8000-0000000f0001";
const MEMBER_A = "00000000-0000-4000-8000-0000000f0002";
const MEMBER_B = "00000000-0000-4000-8000-0000000f0003";
/** A learner who is NOT in that pool, so RLS must hide its member rows. */
const STRANGER = "00000000-0000-4000-8000-0000000f0004";

const asStranger: SessionContext = { role: "authenticated", userId: STRANGER };
const asService: SessionContext = { role: "service_role", userId: null };

/** How many member rows THIS session can see. */
const visibleMembers = (ctx: SessionContext) =>
  withSession(ctx, async (sql) => {
    const res = await sql.query(
      "select count(*)::int as n from public.campaign_members where campaign_id = $1",
      [POOL]
    );
    return Number((res.rows[0] as { n: number }).n);
  });

let actual = 0;

beforeAll(async () => {
  await withSession(asService, async (sql) => {
    /*
     * ⚠️  `auth.users` FIRST. `profiles.id` references it
     *     (`profiles_id_fkey`), so inserting a profile directly fails with
     *     23503 "Key (id)=… is not present in table users". Migration 005
     *     puts a trigger on `auth.users` that creates the matching profile,
     *     so this arranges the fixture through a real trigger rather than
     *     around it — the same reason `bridge.test.ts` does it this way.
     */
    for (const [id, name] of [
      [ORIGINATOR, "Pool Starter"], [MEMBER_A, "Member A"],
      [MEMBER_B, "Member B"], [STRANGER, "Unrelated Learner"],
    ] as const) {
      await sql.query(
        `insert into auth.users (id, email, raw_user_meta_data)
         values ($1::uuid, $2::text, jsonb_build_object('full_name', $3::text))
         on conflict (id) do nothing`,
        [id, `${id.slice(-6)}@leak.test`, name]
      );
      await sql.query(
        `insert into public.role_memberships (user_id, role, status)
         values ($1, 'learner', 'active') on conflict do nothing`,
        [id]
      );
    }
    /* `open_to_mentors` so `campaign_learner_counts`' status gate admits it. */
    await sql.query(
      `insert into public.campaigns
         (id, originator_id, title, vertical_key, per_learner_paise,
          viability_paise, floor_learners, status, expires_at, visibility)
       values ($1, $2, 'Role-leak fixture pool', 'bpsc', 100000,
               200000, 2, 'open_to_mentors', now() + interval '10 days', 'public')
       on conflict (id) do nothing`,
      [POOL, ORIGINATOR]
    );
    for (const uid of [MEMBER_A, MEMBER_B]) {
      await sql.query(
        `insert into public.campaign_members (campaign_id, user_id, invite_depth, joined_at)
         values ($1, $2, 0, now()) on conflict do nothing`,
        [POOL, uid]
      );
    }
    return null;
  });

  actual = await visibleMembers(asService);
}, 180_000);

describe("a security-definer call and the RLS read after it", () => {
  it("the rows exist, so a zero below means RLS and not an empty table", () => {
    expect(actual, "the seeded pool should have members").toBeGreaterThan(0);
  });

  it("a stranger cannot see the member rows", async () => {
    expect(await visibleMembers(asStranger)).toBe(0);
  });

  it("the definer aggregate tells that same stranger the count anyway", async () => {
    const n = await withSession(asStranger, async (sql) => {
      const res = await sql.query(
        "select learner_count from public.campaign_learner_counts(array[$1]::uuid[])",
        [POOL]
      );
      return res.rows.length === 0
        ? null
        : Number((res.rows[0] as { learner_count: number }).learner_count);
    });
    // This is the whole point of 200: know how many, not who.
    expect(n).toBe(actual);
  });

  /*
   * ⚠️  THE ASSERTION THIS FILE WAS WRITTEN FOR.
   *
   *     If the definer call left the connection privileged, the read after
   *     it would return `actual` instead of 0 — and every RLS conclusion
   *     drawn on this driver after any definer call would be worthless.
   */
  it("and the read AFTER it is still filtered", async () => {
    await withSession(asStranger, async (sql) => {
      await sql.query(
        "select * from public.campaign_learner_counts(array[$1]::uuid[])",
        [POOL]
      );
      return null;
    });

    const after = await visibleMembers(asStranger);
    expect(
      after,
      `saw ${after} member row(s) after a security-definer call; ` +
      `0 means no role leak, ${actual} means the documented trap is real`
    ).toBe(0);
  });

  /*
   * And within ONE session, in case the leak is intra-transaction rather
   * than across them — which is the only place `SET LOCAL` could plausibly
   * be undone by a definer function.
   */
  it("…including inside the same session as the definer call", async () => {
    const after = await withSession(asStranger, async (sql) => {
      await sql.query(
        "select * from public.campaign_learner_counts(array[$1]::uuid[])",
        [POOL]
      );
      const res = await sql.query(
        "select count(*)::int as n from public.campaign_members where campaign_id = $1",
        [POOL]
      );
      return Number((res.rows[0] as { n: number }).n);
    });
    expect(after, "a definer call must not unfilter its own caller's session").toBe(0);
  });
});
