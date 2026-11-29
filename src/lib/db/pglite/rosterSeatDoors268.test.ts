import { describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  268 — A ROSTER CLASS IS CLOSED AT EVERY SEAT DOOR, LOCALLY TOO
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  THIS WAS CAUGHT ON SUPABASE QA, NOT HERE. After 267 rewrote
 *      `create_payment_order` from its last FULL definition (190), the
 *      roster check 248 had PATCHED into the body in place was gone, and the
 *      QA behaviour check "H. a roster class is closed at every seat door"
 *      failed: an outsider could open a payment order for a private class.
 *      Nothing local noticed — the mock has no RLS and cannot enforce the
 *      boundary (rpc.ts says so), the chain only proves migrations apply, and
 *      `verify:redefinitions` compares full definitions only.
 *
 *      So the same three doors are driven here, on real Postgres, as the
 *      outsider. 268's migration proof checks the TEXT of all six doors;
 *      this checks the BEHAVIOUR of the three a learner reaches first.
 */

const service: SessionContext = { role: "service_role", userId: null };
const BOOT_MS = 300_000;

type Sql = { query: <T = Record<string, unknown>>(q: string, p?: unknown[]) => Promise<{ rows: T[] }> };

async function refusalOf(sql: Sql, statement: string, params: unknown[]): Promise<string> {
  await sql.query(`savepoint probe_268`);
  try {
    await sql.query(statement, params);
    await sql.query(`release savepoint probe_268`);
    return "NOT REFUSED";
  } catch (e) {
    await sql.query(`rollback to savepoint probe_268`);
    return String((e as Error).message);
  }
}

async function become(sql: Sql, userId: string): Promise<void> {
  await sql.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId]);
  await sql.query(
    `select set_config('request.jwt.claims', json_build_object('sub', $1::text, 'role', 'authenticated')::text, true)`,
    [userId],
  );
}

/** A verified partner with a roster-only, priced class in a track they hold, and an outsider. */
async function arrange(sql: Sql): Promise<{ partner: string; outsider: string; session: string }> {
  const { rows: tracks } = await sql.query<{ key: string }>(
    `select key from public.verticals where enabled and key <> 'general' order by key limit 1`);
  const track = tracks[0]?.key;
  if (!track) throw new Error("no enabled track");
  const { rows: ids } = await sql.query<{ p: string; o: string }>(`select gen_random_uuid() as p, gen_random_uuid() as o`);
  const partner = String(ids[0]!.p), outsider = String(ids[0]!.o);
  await sql.query(`insert into auth.users (id) values ($1), ($2)`, [partner, outsider]);
  await sql.query(
    `insert into public.profiles (id, full_name) values ($1, '268 partner'), ($2, '268 outsider')
     on conflict (id) do update set full_name = excluded.full_name`, [partner, outsider]);
  await sql.query(
    `insert into public.role_memberships (user_id, role, status) values ($1, 'mentor', 'active'), ($2, 'learner', 'active')
     on conflict (user_id, role) do nothing`, [partner, outsider]);
  await sql.query(`insert into public.mentor_profiles (user_id, verified_title) values ($1, '268 qualifier')`, [partner]);
  await sql.query(
    `insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class) values ($1, $2, '268 qualifier', 'document')`,
    [partner, track]);
  const { rows } = await sql.query<{ id: string }>(
    `insert into public.sessions
       (mentor_id, title, vertical_key, price_paise, mode, language, scheduled_at, duration_minutes,
        timezone, floor_learners, capacity, status, visibility)
     values ($1, '268 roster class', $2, 49900, 'video', 'en', now() + interval '10 days', 60,
        'Asia/Kolkata', 1, 10, 'scheduled', 'roster')
     returning id`, [partner, track]);
  return { partner, outsider, session: String(rows[0]!.id) };
}

describe("268 — an outsider is refused at a roster class's seat doors, on real Postgres", () => {
  it("cannot open a payment order, join the waitlist, or advance it", async () => {
    const r = await withSession(service, async (sql) => {
      const f = await arrange(sql);
      await become(sql, f.outsider);
      const order = await refusalOf(sql, `select public.create_payment_order($1)`, [f.session]);
      const queue = await refusalOf(sql, `select public.join_waitlist($1)`, [f.session]);
      const lever = await refusalOf(sql, `select public.offer_next_waitlist_seat($1)`, [f.session]);
      const { rows: seats } = await sql.query<{ n: number }>(
        `select count(*)::int as n from public.session_participants where session_id = $1 and user_id = $2`,
        [f.session, f.outsider]);
      return { order, queue, lever, seats: seats[0]!.n };
    });
    // NOT_FOUND, not FORBIDDEN: the door is no oracle for which roster classes exist (248).
    expect(r.order).toMatch(/NOT_FOUND/);
    expect(r.queue).toMatch(/NOT_FOUND/);
    expect(r.lever).toMatch(/FORBIDDEN/);
    expect(r.seats).toBe(0);
  }, BOOT_MS);
});
