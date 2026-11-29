import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

/**
 * Migration 224: add_co_mentor called a two-argument assert_can_publish_in
 * that never existed (42883), so adding a co-teacher never worked on real
 * Postgres. The wrong-domain case is the point: a version that merely
 * dropped the first argument would check the LEAD, pass the success case,
 * and let the lead add any unverified stranger to a payout split.
 */
const service: SessionContext = { role: "service_role", userId: null };
const BOOT_MS = 300_000;

type Q = { query: <T = Record<string, unknown>>(q: string, p?: unknown[]) => Promise<{ rows: T[] }> };

async function arrange(sql: Q) {
  const { rows: tracks } = await sql.query<{ key: string }>(
    `select key from public.verticals where enabled and key <> 'general' order by key limit 2`,
  );
  const track = tracks[0]?.key;
  const other = tracks[1]?.key;
  if (!track || !other) throw new Error("fewer than two enabled tracks to tell apart");
  const { rows } = await sql.query<Record<string, string>>(
    `select gen_random_uuid() a, gen_random_uuid() b, gen_random_uuid() c,
            gen_random_uuid() d, gen_random_uuid() e, gen_random_uuid() f`,
  );
  const id = (k: string): string => String(rows[0]![k]);
  const [lead, right, wrong, bare, sess, gsess] = [id("a"), id("b"), id("c"), id("d"), id("e"), id("f")] as [string, string, string, string, string, string];
  await sql.query(`insert into auth.users (id) values ($1), ($2), ($3), ($4)`, [lead, right, wrong, bare]);
  await sql.query(
    `insert into public.profiles (id, full_name) values
       ($1,'224 lead'), ($2,'224 right'), ($3,'224 wrong'), ($4,'224 bare')
     on conflict (id) do update set full_name = excluded.full_name`,
    [lead, right, wrong, bare],
  );
  // `bare` has an active mentor role and NO credential at all.
  await sql.query(
    `insert into public.role_memberships (user_id, role, status) values
       ($1,'mentor','active'), ($2,'mentor','active'), ($3,'mentor','active'), ($4,'mentor','active')
     on conflict (user_id, role) do nothing`,
    [lead, right, wrong, bare],
  );
  await sql.query(
    `insert into public.mentor_profiles (user_id, verified_title) values
       ($1,'224 q'), ($2,'224 q'), ($3,'224 q')`,
    [lead, right, wrong],
  );
  await sql.query(
    `insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class) values
       ($1,$4,'224 q','document'), ($2,$4,'224 q','document'), ($3,$5,'224 q','document')`,
    [lead, right, wrong, track, other],
  );
  await sql.query(
    `insert into public.sessions
       (id, mentor_id, title, vertical_key, price_paise, mode, language,
        scheduled_at, duration_minutes, timezone, floor_learners, capacity, status)
     values ($1,$3,'224 class',$4,10000,'video','en', now() + interval '10 days', 60,'Asia/Kolkata',1,10,'scheduled'),
            ($2,$3,'224 general class','general',10000,'video','en', now() + interval '30 days', 60,'Asia/Kolkata',1,10,'scheduled')`,
    [sess, gsess, lead, track],
  );
  return { lead, right, wrong, bare, sess, gsess, track, other };
}

async function become(sql: Q, userId: string) {
  await sql.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId]);
  await sql.query(
    `select set_config('request.jwt.claims',
       json_build_object('sub', $1::text, 'role', 'authenticated')::text, true)`,
    [userId],
  );
}

/** Savepoint, because a raise aborts the surrounding transaction (25P02). */
async function refusalOf(sql: Q, statement: string, params: unknown[]): Promise<string> {
  await sql.query(`savepoint probe_224`);
  try {
    await sql.query(statement, params);
    await sql.query(`release savepoint probe_224`);
    return "NOT REFUSED";
  } catch (e) {
    await sql.query(`rollback to savepoint probe_224`);
    return String((e as Error).message);
  }
}

const add = `select public.add_co_mentor($1, $2, $3)`;
const count = `select count(*)::int as n from public.session_co_mentors where session_id = $1 and mentor_id = $2`;

describe("224 - add_co_mentor runs and checks the co-mentor, against real Postgres", () => {
  it("(a) adds a co-mentor verified in the session's domain", async () => {
    const r = await withSession(service, async (sql) => {
      const f = await arrange(sql);
      await become(sql, f.lead);
      const refusal = await refusalOf(sql, add, [f.sess, f.right, 3000]);
      const { rows } = await sql.query<{ n: number }>(count, [f.sess, f.right]);
      return { refusal, n: rows[0]!.n };
    });
    expect(r.refusal).toBe("NOT REFUSED");
    expect(r.n).toBe(1);
  }, BOOT_MS);

  it("(b) REFUSES a co-mentor verified only in a different domain", async () => {
    const r = await withSession(service, async (sql) => {
      const f = await arrange(sql);
      await become(sql, f.lead);
      const refusal = await refusalOf(sql, add, [f.sess, f.wrong, 2000]);
      const { rows } = await sql.query<{ n: number }>(count, [f.sess, f.wrong]);
      return { refusal, n: rows[0]!.n };
    });
    expect(r.refusal).toMatch(/NOT_VERIFIED_IN_DOMAIN/);
    expect(r.n).toBe(0);
  }, BOOT_MS);

  it("(c) a general-domain session accepts an active mentor with no credential", async () => {
    const r = await withSession(service, async (sql) => {
      const f = await arrange(sql);
      await become(sql, f.lead);
      const refusal = await refusalOf(sql, add, [f.gsess, f.bare, 2000]);
      const { rows } = await sql.query<{ n: number }>(count, [f.gsess, f.bare]);
      return { refusal, n: rows[0]!.n };
    });
    expect(r.refusal).toBe("NOT REFUSED");
    expect(r.n).toBe(1);
  }, BOOT_MS);

  it("(d) the helper is not executable by authenticated or anon", async () => {
    // instance.ts ends with a blanket `grant execute on all functions ... to
    // anon, authenticated`, a harness shim that undoes EVERY revoke, so the
    // live ACL here proves nothing. Instead replay the migration's own
    // revoke statement (read from the file, so editing it breaks this) on
    // top of that blanket grant and read the result. The migration also
    // asserts the same thing itself before the shim runs.
    const file = readFileSync(
      resolve(__dirname, "../../../../supabase/migrations/224_add_co_mentor_checks_the_co_mentor_and_can_run.sql"),
      "utf8",
    );
    const revoke = file.match(/revoke all on function public\.assert_mentor_may_teach_in[^;]*;/)?.[0];
    expect(revoke).toBeDefined();
    const r = await withSession(service, async (sql) => {
      // The function owner revokes; service_role is not the owner.
      await sql.query(`reset role`);
      await sql.query(revoke!);
      const { rows } = await sql.query<{ role: string; ok: boolean }>(
        `select r as role,
                has_function_privilege(r, 'public.assert_mentor_may_teach_in(uuid,text)', 'execute') as ok
           from unnest(array['authenticated','anon']) r`,
      );
      return rows;
    });
    expect(r).toHaveLength(2);
    for (const row of r) expect(row.ok, row.role).toBe(false);
  }, BOOT_MS);
  it("(e) the lead cannot add themselves (CONFLICT); a non-owner is FORBIDDEN", async () => {
    const r = await withSession(service, async (sql) => {
      const f = await arrange(sql);
      await become(sql, f.lead);
      const self = await refusalOf(sql, add, [f.sess, f.lead, 1000]);
      await become(sql, f.right);
      const stranger = await refusalOf(sql, add, [f.sess, f.wrong, 1000]);
      return { self, stranger };
    });
    expect(r.self).toMatch(/CONFLICT/);
    expect(r.stranger).toMatch(/FORBIDDEN/);
  }, BOOT_MS);
});