/**
 * ═══════════════════════════════════════════════════════════════════════
 *  274 ON REAL POSTGRES — APPLYING, THE OPEN TRACK, AND A PENDING ACCEPT
 * ═══════════════════════════════════════════════════════════════════════
 *  Each write is the one the app makes, as the role that makes it:
 *
 *    applying     `submitVerification` (verification/service.ts) ends with
 *                 `upsertMentorProfile` (identity.ts:382) — a PostgREST upsert,
 *                 INSERT … ON CONFLICT DO UPDATE, as `authenticated`. 210's
 *                 insert policy demanded an ACTIVE mentor role, which nobody
 *                 applying for the first time holds, so the upsert was refused
 *                 AFTER the submission had been written.
 *    open track   `sessionsRepo.create` — a direct insert as `authenticated`.
 *                 014's policy demanded a verified title, so the `general`
 *                 track `assert_can_publish_in` (129) grants was unreachable.
 *    accept       `mentor_accept_campaign` as a pending applicant: the refusal
 *                 is VERIFICATION_PENDING, not ROLE_NOT_HELD.
 *
 *  And the guard the first fix needs: a client never writes `verified_title`
 *  — only the review does, once.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

const id = (n: number) => `f2740000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const U = {
  APPLICANT: id(1),   // learner; mentor role PENDING; mentor_profiles row from request_mentor_role
  OPEN: id(2),        // active mentor role, no title, no credential
  LEARNER: id(3),     // learner only
  STARTER: id(4),     // started the pool
  LEGACY: id(5),      // pending mentor role and NO mentor_profiles row yet
} as const;
const POOL = id(100);

const service: SessionContext = { role: "service_role", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });
const BOOT_MS = 240_000;

type Outcome = { rows: Record<string, unknown>[]; error: null } | { rows: null; error: string };

async function run(ctx: SessionContext, text: string, params: unknown[] = []): Promise<Outcome> {
  try {
    const { rows } = await withSession(ctx, (sql) => sql.query<Record<string, unknown>>(text, params));
    return { rows, error: null };
  } catch (e) {
    return { rows: null, error: String((e as { message?: string }).message ?? e) };
  }
}

async function owner(text: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
  const { rows } = await withSession(service, async (sql) => {
    await sql.exec("reset role");
    return sql.query<Record<string, unknown>>(text, params);
  });
  return rows;
}

/** Exactly what `upsertMentorProfile` sends for an application. */
const applyUpsert = (uid: string, domain: string) => run(
  as(uid),
  `insert into public.mentor_profiles (user_id, domain, service_status)
   values ($1::uuid, $2, 'selected_not_joined')
   on conflict (user_id) do update set domain = excluded.domain, service_status = excluded.service_status
   returning user_id`,
  [uid, domain],
);

beforeAll(async () => {
  await withSession(service, async (sql) => {
    await sql.exec("reset role");
    for (const [name, uid] of Object.entries(U)) {
      await sql.query(
        `insert into auth.users (id, email, raw_user_meta_data) values ($1::uuid, $2, jsonb_build_object('full_name', $3::text)) on conflict (id) do nothing`,
        [uid, `${uid.slice(-4)}@a274.test`, `A274 ${name}`],
      );
      await sql.query(`insert into public.profiles (id, full_name) values ($1::uuid, $2) on conflict (id) do nothing`, [uid, `A274 ${name}`]);
      await sql.query(
        `insert into public.role_memberships (user_id, role, status) values ($1::uuid, 'learner', 'active') on conflict (user_id, role) do update set status = 'active'`,
        [uid],
      );
    }
    await sql.query("update public.verticals set enabled = true where key in ('general', 'bpsc')");
    // What request_mentor_role (125:296) leaves behind: a pending role and an empty profile row.
    await sql.query(
      `insert into public.role_memberships (user_id, role, status) values ($1::uuid, 'mentor', 'pending'), ($2::uuid, 'mentor', 'pending')
       on conflict (user_id, role) do update set status = 'pending'`,
      [U.APPLICANT, U.LEGACY],
    );
    await sql.query(`insert into public.mentor_profiles (user_id) values ($1::uuid) on conflict (user_id) do nothing`, [U.APPLICANT]);
    await sql.query(
      `insert into public.role_memberships (user_id, role, status) values ($1::uuid, 'mentor', 'active') on conflict (user_id, role) do update set status = 'active'`,
      [U.OPEN],
    );
    await sql.query(`insert into public.mentor_profiles (user_id) values ($1::uuid) on conflict (user_id) do nothing`, [U.OPEN]);
    await sql.query(
      `insert into public.campaigns (id, originator_id, title, vertical_key, per_learner_paise, viability_paise, floor_learners, status, expires_at)
       values ($1::uuid, $2::uuid, 'A274 pool', 'bpsc', 9900, 29700, 3, 'open_to_mentors', now() + interval '7 days')
       on conflict (id) do nothing`,
      [POOL, U.STARTER],
    );
  });
}, BOOT_MS);

describe("274 (3) — a first-time applicant can record their application", () => {
  it("the application upsert lands for a pending applicant whose row exists", async () => {
    const r = await applyUpsert(U.APPLICANT, "bpsc");
    expect(r.error).toBeNull();
    expect(r.rows).toHaveLength(1);
  }, BOOT_MS);

  it("and for a pending applicant with no row yet", async () => {
    const r = await applyUpsert(U.LEGACY, "bpsc");
    expect(r.error).toBeNull();
    expect(r.rows).toHaveLength(1);
  }, BOOT_MS);

  it("a learner who never applied still cannot make a partner record", async () => {
    const r = await applyUpsert(U.LEARNER, "bpsc");
    expect(r.error).toMatch(/row-level security/);
  }, BOOT_MS);

  it("an applicant cannot give themselves a verified title — not by insert, not by update", async () => {
    const upd = await run(as(U.APPLICANT),
      "update public.mentor_profiles set verified_title = 'BPSC Topper' where user_id = $1 returning user_id", [U.APPLICANT]);
    expect(upd.error).toMatch(/FORBIDDEN: a verified title is written by the verification review/);
    const ups = await run(as(U.APPLICANT),
      `insert into public.mentor_profiles (user_id, verified_title) values ($1::uuid, 'BPSC Topper')
       on conflict (user_id) do update set verified_title = excluded.verified_title returning user_id`, [U.APPLICANT]);
    expect(ups.error).not.toBeNull();
    const [row] = await owner("select verified_title from public.mentor_profiles where user_id = $1", [U.APPLICANT]);
    expect(row?.verified_title).toBeNull();
  }, BOOT_MS);
});

describe("274 (1) — the open track needs a partner role, not a credential", () => {
  const publish = (uid: string, sid: string, track: string) => run(
    as(uid),
    `insert into public.sessions (id, mentor_id, title, vertical_key, price_paise, scheduled_at, floor_learners, capacity, status)
     values ($1::uuid, $2::uuid, 'A274 class', $3, 49900, now() + interval '3 days', 1, 10, 'scheduled') returning id`,
    [sid, uid, track],
  );

  it("an active partner with no credential publishes in general", async () => {
    const r = await publish(U.OPEN, id(200), "general");
    expect(r.error).toBeNull();
    expect(r.rows).toHaveLength(1);
  }, BOOT_MS);

  it("but not in a credentialed track", async () => {
    expect((await publish(U.OPEN, id(201), "bpsc")).error).toMatch(/NOT_VERIFIED_IN_DOMAIN/);
  }, BOOT_MS);

  it("and a learner still cannot publish in general", async () => {
    expect((await publish(U.LEARNER, id(202), "general")).error).toMatch(/VERIFICATION_REQUIRED/);
  }, BOOT_MS);
});

describe("274 (2) — a pending applicant hears VERIFICATION_PENDING", () => {
  it("is refused for the right reason, and the pool keeps no partner", async () => {
    const r = await run(as(U.APPLICANT), "select public.mentor_accept_campaign($1::uuid, 'An outline for the class') as r", [POOL]);
    expect(r.error).toMatch(/^VERIFICATION_PENDING/);
    const [pool] = await owner("select mentor_id, status from public.campaigns where id = $1", [POOL]);
    expect(pool).toMatchObject({ mentor_id: null, status: "open_to_mentors" });
  }, BOOT_MS);

  it("a learner who never applied is refused too", async () => {
    const r = await run(as(U.LEARNER), "select public.mentor_accept_campaign($1::uuid, 'An outline for the class') as r", [POOL]);
    expect(r.error).toMatch(/^(VERIFICATION_PENDING|ROLE_NOT_HELD)/);
  }, BOOT_MS);
});
