import { describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  MIGRATION 222 ACTUALLY RUNS — AND THE READABLE PART IS THE REFUSAL
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  WHY THIS FILE EXISTS, AND WHY `npm run test:db` IS NOT ENOUGH.
 *
 *      `create function` validates plpgsql syntactically and never resolves
 *      identifiers, so a function applies cleanly and can be incapable of
 *      running. This repository has shipped that defect SEVEN times (164,
 *      065, 117, 060, 125, 207, 211). 222 ships its own `do $$ … $$` probe,
 *      but a migration's NOTICE does not reach stdout through the cucumber
 *      runner — so that probe carries its evidence into a void. This file
 *      is where the result becomes readable.
 *
 *  ⚠️  AND THE SWEEP CANNOT SEE THIS ONE EITHER. `npm run test:bridge`
 *      calls every function UNAUTHENTICATED, and both functions here raise
 *      `UNAUTHENTICATED` on the first line — which the sweep correctly
 *      files as a business refusal. The guard sits four checks past that,
 *      behind `auth.uid()`, which is exactly why 117 was invisible.
 *
 *  ⚠️  THE DEFECT 222 CLOSES. `mentor_accept_campaign` (010) checked
 *      `verified_title is not null` and `confirm_campaign_session` (014)
 *      checked `is_verified_mentor(uid)`. Both mean "verified AT ALL".
 *      Neither looked at `campaigns.vertical_key`, so a BPSC-credentialed
 *      partner could accept a CUET pool and confirm it into a real class.
 *      Migration 026's own header described that exact scenario as the
 *      thing `assert_can_publish_in` exists to prevent and named
 *      `confirm_campaign_session` as a caller. It was never made one.
 *
 *  ⚠️  THE WRONG-TRACK CASES ARE THE POINT. A test that only drove the
 *      happy path would pass with the guard deleted. The `general` case is
 *      the inverse assertion and matters just as much: a guard that refused
 *      everything would satisfy every refusal here while closing the open
 *      track, and a partner would be locked out of "Anything else" with an
 *      error about a credential that track does not require.
 */

const service: SessionContext = { role: "service_role", userId: null };

/** 222 migrations against a WASM Postgres is not a millisecond operation. */
const BOOT_MS = 300_000;

type Fixture = {
  right: string;
  wrong: string;
  learner: string;
  track: string;
  other: string;
  tracked: string;
  grandfathered: string;
  general: string;
};

/**
 * Built fresh per test. Nothing is deleted afterwards — `audit_log` is
 * append-only and a referential action would fire its trigger — so every
 * row is disposable and named, exactly as 211 taught.
 */
async function arrange(sql: {
  query: <T = Record<string, unknown>>(q: string, p?: unknown[]) => Promise<{ rows: T[] }>;
}): Promise<Fixture> {
  const { rows: tracks } = await sql.query<{ key: string }>(
    `select key from public.verticals
      where enabled and key <> 'general' order by key limit 2`,
  );
  const track = tracks[0]?.key;
  const other = tracks[1]?.key;
  if (!track || !other) throw new Error("fewer than two enabled tracks to tell apart");

  const { rows: ids } = await sql.query<{ r: string; w: string; l: string }>(
    `select gen_random_uuid() as r, gen_random_uuid() as w, gen_random_uuid() as l`,
  );
  const right = String(ids[0]!.r);
  const wrong = String(ids[0]!.w);
  const learner = String(ids[0]!.l);

  /**
   * ⚠️  `insert into auth.users` FIRES `handle_new_user()` (005), which
   *     already creates the profile, an ACTIVE learner membership and a
   *     bare `learner_profiles` row. The first draft of this file inserted
   *     the profile afterwards and every test died on `profiles_pkey` — the
   *     same husk that made the Supabase seed loader report "835 rows
   *     inserted, 0 refused" over 17 null usernames. Upsert, do not insert.
   */
  await sql.query(`insert into auth.users (id) values ($1), ($2), ($3)`, [right, wrong, learner]);
  await sql.query(
    `insert into public.profiles (id, full_name) values
       ($1, '222 bridge - right track'), ($2, '222 bridge - wrong track'),
       ($3, '222 bridge - originator')
     on conflict (id) do update set full_name = excluded.full_name`,
    [right, wrong, learner],
  );
  await sql.query(
    `insert into public.role_memberships (user_id, role, status) values
       ($1, 'mentor', 'active'), ($2, 'mentor', 'active'), ($3, 'learner', 'active')
     on conflict (user_id, role) do nothing`,
    [right, wrong, learner],
  );
  // Both are fully verified partners. The ONLY difference is the track.
  await sql.query(
    `insert into public.mentor_profiles (user_id, verified_title) values
       ($1, '222 bridge qualifier'), ($2, '222 bridge qualifier')`,
    [right, wrong],
  );
  await sql.query(
    `insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class)
     values ($1, $2, '222 bridge qualifier', 'document'),
            ($3, $4, '222 bridge qualifier', 'document')`,
    [right, track, wrong, other],
  );

  const pool = async (title: string, vertical: string): Promise<string> => {
    const { rows } = await sql.query<{ id: string }>(
      `insert into public.campaigns
         (originator_id, title, vertical_key, per_learner_paise, viability_paise,
          floor_learners, status, expires_at)
       values ($1, $2, $3, 0, 0, 1, 'open_to_mentors', now() + interval '30 days')
       returning id`,
      [learner, title, vertical],
    );
    const id = String(rows[0]!.id);
    await sql.query(
      `insert into public.campaign_members (campaign_id, user_id, invite_depth)
       values ($1, $2, 0)`,
      [id, learner],
    );
    return id;
  };

  return {
    right, wrong, learner, track, other,
    tracked: await pool("222 bridge pool - tracked", track),
    grandfathered: await pool("222 bridge pool - grandfathered", track),
    general: await pool("222 bridge pool - open track", "general"),
  };
}

/**
 * Run a statement that is EXPECTED to raise, and return the message.
 *
 * ⚠️  THE SAVEPOINT IS NOT TIDINESS. `withSession` runs the whole callback
 *     inside one explicit transaction, so a raised exception leaves it
 *     aborted and every later statement answers `25P02 current transaction
 *     is aborted` — which is how the first draft of this file reported two
 *     failures that were the harness, not the subject. Rolling back to a
 *     savepoint restores the session so the assertion can still be read.
 *
 * ⚠️  AND IT MEANS THE "NOTHING WAS WRITTEN" READS BELOW ARE A CONSISTENCY
 *     CHECK, NOT THE PROOF. Postgres unwinds a failed statement on its own,
 *     so a guard placed after the UPDATE would also leave no row behind
 *     in-transaction. The load-bearing assertion is the CODE: specifically
 *     `NOT_VERIFIED_IN_DOMAIN`, and not some unrelated failure that would
 *     make a broken guard look like a working one.
 */
async function refusalOf(
  sql: { query: (q: string, p?: unknown[]) => Promise<unknown> },
  statement: string,
  params: unknown[],
): Promise<string> {
  await sql.query(`savepoint probe_222`);
  try {
    await sql.query(statement, params);
    await sql.query(`release savepoint probe_222`);
    return "NOT REFUSED";
  } catch (e) {
    await sql.query(`rollback to savepoint probe_222`);
    return String((e as Error).message);
  }
}

/** `auth.uid()` reads the JWT claims, so becoming somebody is setting them. */
async function become(
  sql: { query: (q: string, p?: unknown[]) => Promise<unknown> },
  userId: string,
): Promise<void> {
  await sql.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId]);
  await sql.query(
    `select set_config('request.jwt.claims',
       json_build_object('sub', $1::text, 'role', 'authenticated')::text, true)`,
    [userId],
  );
}

describe("222 — a pool partner is verified in the pool's own track, against real Postgres", () => {
  it(
    "REFUSES a partner verified only in another track from accepting the pool",
    async () => {
      const result = await withSession(service, async (sql) => {
        const f = await arrange(sql);
        await become(sql, f.wrong);
        const code = await refusalOf(
          sql, `select public.mentor_accept_campaign($1, 'an outline')`, [f.tracked],
        );
        const { rows } = await sql.query<{ mentor_id: string | null; status: string }>(
          `select mentor_id, status from public.campaigns where id = $1`,
          [f.tracked],
        );
        return { code, row: rows[0]! };
      });

      expect(result.code).toMatch(/NOT_VERIFIED_IN_DOMAIN/);
      // A refusal that nonetheless wrote the partner on would be worse than
      // the original bug — the pool would read as claimed and never run.
      expect(result.row.mentor_id).toBeNull();
      expect(result.row.status).toBe("open_to_mentors");
    },
    BOOT_MS,
  );

  it(
    "REFUSES a wrong-track partner from confirming a pool that was already accepted",
    async () => {
      const result = await withSession(service, async (sql) => {
        const f = await arrange(sql);
        // The grandfathered shape: the status is moved DIRECTLY, which is
        // what a row accepted before 222 looks like, and is also the
        // `set_campaign_status_if` path.
        await sql.query(
          `update public.campaigns set status = 'mentor_accepted', mentor_id = $1 where id = $2`,
          [f.wrong, f.grandfathered],
        );
        await become(sql, f.wrong);
        const code = await refusalOf(
          sql,
          `select public.confirm_campaign_session($1, now() + interval '7 days', 60,
                                                  'Asia/Kolkata', 'video')`,
          [f.grandfathered],
        );
        const { rows } = await sql.query<{ n: number }>(
          `select count(*)::int as n from public.sessions where campaign_id = $1`,
          [f.grandfathered],
        );
        return { code, sessions: rows[0]!.n };
      });

      expect(result.code).toMatch(/NOT_VERIFIED_IN_DOMAIN/);
      expect(result.sessions).toBe(0);
    },
    BOOT_MS,
  );

  it(
    "ALLOWS the partner who holds the track to accept AND confirm, end to end",
    async () => {
      const result = await withSession(service, async (sql) => {
        const f = await arrange(sql);
        await become(sql, f.right);
        const { rows: accepted } = await sql.query<{ r: Record<string, unknown> }>(
          `select public.mentor_accept_campaign($1, 'a real outline') as r`,
          [f.tracked],
        );
        const { rows: confirmed } = await sql.query<{ r: Record<string, unknown> }>(
          `select public.confirm_campaign_session($1, now() + interval '14 days', 90,
                                                  'Asia/Kolkata', 'video') as r`,
          [f.tracked],
        );
        const { rows: session } = await sql.query<{
          mentor_id: string; vertical_key: string; seats: number;
        }>(
          `select s.mentor_id, s.vertical_key,
                  (select count(*)::int from public.session_participants p
                    where p.session_id = s.id) as seats
             from public.sessions s where s.campaign_id = $1`,
          [f.tracked],
        );
        return { f, accepted: accepted[0]!.r, confirmed: confirmed[0]!.r, session: session[0] };
      });

      expect(String((result.accepted as { mentor_id?: string }).mentor_id)).toBe(result.f.right);
      expect((result.confirmed as { session_id?: string }).session_id).toBeTruthy();
      expect(result.session).toBeDefined();
      expect(result.session!.mentor_id).toBe(result.f.right);
      expect(result.session!.vertical_key).toBe(result.f.track);
      // Confirming means the pool's members became seats. If that stopped
      // happening the gate would be "working" and the product broken.
      expect(result.session!.seats).toBe(1);
    },
    BOOT_MS,
  );

  it(
    "leaves the `general` open track open — asserted as the partner who holds NO credential for it",
    async () => {
      const result = await withSession(service, async (sql) => {
        const f = await arrange(sql);
        await become(sql, f.wrong);
        const { rows } = await sql.query<{ r: Record<string, unknown> }>(
          `select public.mentor_accept_campaign($1, 'anything else') as r`,
          [f.general],
        );
        const { rows: back } = await sql.query<{ mentor_id: string | null }>(
          `select mentor_id from public.campaigns where id = $1`,
          [f.general],
        );
        return { f, accepted: rows[0]!.r, mentorId: back[0]!.mentor_id };
      });

      // 026 made `general` ("Anything else") carry no credential claim, so
      // any active partner may take it. A hand-rolled `is_verified_in_domain`
      // check in 222 would have closed it by accident.
      expect((result.accepted as { campaign_id?: string }).campaign_id).toBe(result.f.general);
      expect(result.mentorId).toBe(result.f.wrong);
    },
    BOOT_MS,
  );

  it(
    "still refuses an UNVERIFIED partner with VERIFICATION_PENDING, not a track error",
    async () => {
      // Order of checks is behaviour. A partner with no title at all must
      // not be told they are missing a track — they are missing the title,
      // and `paidPooledJourney.test.ts` asserts that code on the mock side.
      const code = await withSession(service, async (sql) => {
        const f = await arrange(sql);
        const { rows } = await sql.query<{ id: string }>(`select gen_random_uuid() as id`);
        const bare = String(rows[0]!.id);
        await sql.query(`insert into auth.users (id) values ($1)`, [bare]);
        await sql.query(
          `insert into public.role_memberships (user_id, role, status)
           values ($1, 'mentor', 'active') on conflict (user_id, role) do nothing`,
          [bare],
        );
        await become(sql, bare);
        return refusalOf(sql, `select public.mentor_accept_campaign($1, 'x')`, [f.tracked]);
      });

      expect(code).toMatch(/VERIFICATION_PENDING/);
      expect(code).not.toMatch(/NOT_VERIFIED_IN_DOMAIN/);
    },
    BOOT_MS,
  );
});
