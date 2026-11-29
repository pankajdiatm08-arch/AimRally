/**
 * ═══════════════════════════════════════════════════════════════════════
 *  AN ATTENDED LEARNER CAN SEE THE REVIEW FORM (final review F-02)
 * ═══════════════════════════════════════════════════════════════════════
 *  The class page decided "did I attend?" from `sessions.participants()`,
 *  which is fetched for the MENTOR only. For a learner it was `[]`, so every
 *  learner read as absent and the review form never appeared to the people
 *  who are the only ones allowed to use it.
 *
 *  `sessionsRepo.attendedBy` reads the learner's OWN row, which
 *  `participants_visible` grants (014, narrowed by 278):
 *
 *      user_id = auth.uid() or is_admin() or may_read_session_roster(session_id)
 *
 *  Run on real Postgres, through the real repository method, because the
 *  claim is about a policy and the mock only simulates policies.
 *
 *  ⚠️  EVERY NEGATIVE IS PAIRED WITH A POSITIVE: the other learner's row is
 *      first proven to EXIST (as service_role) and only then proven
 *      unreadable — absence proves nothing against an empty table.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";
import { PgBridgeQuery } from "./query";
import { sessionsRepo } from "../repositories/sessions";
import type { Client } from "../repositories/support";

const U = {
  MENTOR: "f0200000-0000-4000-8000-000000000001",
  ATTENDED: "f0200000-0000-4000-8000-000000000002",
  ABSENT: "f0200000-0000-4000-8000-000000000003",
  STRANGER: "f0200000-0000-4000-8000-000000000004",
} as const;
const SESSION = "f0200000-0000-4000-8000-0000000000a1";

const service: SessionContext = { role: "service_role", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });

/** The real repository, its client bound to one caller's Postgres session. */
const repoAs = (ctx: SessionContext) =>
  sessionsRepo(async () => ({ from: (t: string) => new PgBridgeQuery(t, async () => ctx) }) as unknown as Client);

const BOOT_MS = 240_000;

beforeAll(async () => {
  await withSession(service, async (sql) => {
    await sql.exec("reset role");
    await sql.exec("alter table public.sessions disable trigger trg_commitment_limits");
    await sql.exec("alter table public.session_participants disable trigger trg_attendance_rollup");
    await sql.query("update public.verticals set enabled = true where key = 'tech'");
    for (const [name, uid] of Object.entries(U)) {
      await sql.query(
        `insert into auth.users (id, email, raw_user_meta_data) values ($1::uuid, $2, jsonb_build_object('full_name', $3::text)) on conflict (id) do nothing`,
        [uid, `${uid.slice(-4)}@f02.test`, `F02 ${name}`],
      );
      await sql.query(
        `insert into public.profiles (id, full_name) values ($1::uuid, $2) on conflict (id) do nothing`,
        [uid, `F02 ${name}`],
      );
      await sql.query(
        `insert into public.role_memberships (user_id, role, status) values ($1::uuid, 'learner', 'active') on conflict (user_id, role) do update set status = 'active'`,
        [uid],
      );
    }
    await sql.query(
      `insert into public.role_memberships (user_id, role, status) values ($1::uuid, 'mentor', 'active') on conflict (user_id, role) do update set status = 'active'`,
      [U.MENTOR],
    );
    await sql.query(
      `insert into public.mentor_profiles (user_id, verified_title, domain, bio) values ($1::uuid, 'Analyst', 'tech', 'F02') on conflict (user_id) do nothing`,
      [U.MENTOR],
    );
    await sql.query(
      `insert into public.sessions (id, mentor_id, title, vertical_key, price_paise, mode, language, scheduled_at, duration_minutes, timezone, floor_learners, capacity, status, completed_at)
       values ($1::uuid, $2::uuid, 'F02 finished class', 'tech', 0, 'video', 'en', now() - interval '3 days', 60, 'Asia/Kolkata', 1, 10, 'completed', now() - interval '3 days')
       on conflict (id) do nothing`,
      [SESSION, U.MENTOR],
    );
    for (const [uid, attended] of [[U.ATTENDED, true], [U.ABSENT, false]] as const) {
      await sql.query(
        `insert into public.session_participants (session_id, user_id, seat_status, response, attended)
         values ($1::uuid, $2::uuid, 'confirmed', 'accepted', $3) on conflict do nothing`,
        [SESSION, uid, attended],
      );
    }
    await sql.exec("alter table public.sessions enable trigger trg_commitment_limits");
    await sql.exec("alter table public.session_participants enable trigger trg_attendance_rollup");
  });
}, BOOT_MS);

describe("F-02: attendance as the learner reads it", () => {
  it("the attended learner reads their own attendance as true", async () => {
    expect(await repoAs(as(U.ATTENDED)).attendedBy(SESSION, U.ATTENDED)).toBe(true);
  });

  it("an enrolled learner who did not attend reads false", async () => {
    expect(await repoAs(as(U.ABSENT)).attendedBy(SESSION, U.ABSENT)).toBe(false);
  });

  it("someone not on the class cannot read whether a learner attended", async () => {
    // The positive half first: the row exists and says attended.
    expect(await repoAs(service).attendedBy(SESSION, U.ATTENDED)).toBe(true);
    expect(await repoAs(as(U.STRANGER)).attendedBy(SESSION, U.ATTENDED)).toBe(false);
  });

  it("a CLASSMATE cannot read it (278)", async () => {
    /*
     * ⚠️  THIS WAS PINNED THE OTHER WAY UNTIL 278. `is_session_party` (014)
     *     is true for anyone holding a row on the class, so classmates read
     *     each other's seat rows, `attended` included (bug ledger row 64, an
     *     open question). An external release review settled it: a learner
     *     reads their own seat only. The partner, an accepted co-mentor and
     *     staff read the roster. sessionParticipantsPrivacy278.test.ts has
     *     the before/after.
     */
    expect(await repoAs(service).attendedBy(SESSION, U.ATTENDED)).toBe(true);
    expect(await repoAs(as(U.ABSENT)).attendedBy(SESSION, U.ATTENDED)).toBe(false);
  });

  it("the partner who ran it can read their learners' attendance", async () => {
    expect(await repoAs(as(U.MENTOR)).attendedBy(SESSION, U.ATTENDED)).toBe(true);
    expect(await repoAs(as(U.MENTOR)).attendedBy(SESSION, U.ABSENT)).toBe(false);
  });
});
