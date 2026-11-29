/**
 * ═══════════════════════════════════════════════════════════════════════
 *  278 — A LEARNER READS THEIR OWN SEAT; ONLY THE TEACHERS READ THE ROSTER
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  `participants_visible` (014) granted `is_session_party(session_id)`, which
 *  is true for anybody seated in the class, so every classmate could read
 *  every seat row: attendance, seat status, refund flags, joined_at. 278
 *  replaces that branch with `may_read_session_roster` (the partner, or a
 *  co-mentor who accepted).
 *
 *  Driven through the REAL repository on real Postgres, one transaction per
 *  call exactly as the app makes them, because the claim is about a policy
 *  and the mock only simulates policies.
 *
 *  BEFORE/AFTER, on the same database: the "pre-278" cases put 014's policy
 *  back (inside a rolled-back savepoint, or committed and then restored) and
 *  show the leak the current policy closes. The demo-dataset case does the
 *  same across every seated learner in `mock-data/` and asserts that every
 *  seat count a learner is shown ("N joined", seats left, "will run") is
 *  IDENTICAL before and after. That is the pool-counts class of bug, checked
 *  at the repository rather than over HTTP (`probe:pool-counts` needs a server).
 *
 *  ⚠️  EVERY NEGATIVE IS PAIRED WITH A POSITIVE: a row is first proven to
 *      exist (as service_role) and only then proven unreadable.
 */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";
import { createPgliteClientFor } from "./client";
import { sessionsRepo } from "../repositories/sessions";
import type { Client } from "../repositories/support";

const service: SessionContext = { role: "service_role", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });
const anon: SessionContext = { role: "anon", userId: null };
const BOOT_MS = 600_000;

type Q = {
  query: <T = Record<string, unknown>>(q: string, p?: unknown[]) => Promise<{ rows: T[] }>;
  exec: (q: string) => Promise<unknown>;
};

const repoAs = (ctx: SessionContext) => {
  const c = createPgliteClientFor(ctx);
  return sessionsRepo(async () => c as unknown as Client);
};

async function owner<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  return withSession(service, async (sql) => {
    await sql.exec("reset role");
    return (await sql.query<T>(text, params)).rows;
  });
}

/** Several statements, as the owner, committed. */
async function ownerExec(text: string): Promise<void> {
  await withSession(service, async (sql) => {
    await sql.exec("reset role");
    await sql.exec(text);
  });
}

/** 014's policy, word for word. The thing 278 replaces. */
const POLICY_014 = `
  drop policy participants_visible on public.session_participants;
  create policy participants_visible on public.session_participants
    for select using (
      user_id = auth.uid() or public.is_admin() or public.is_session_party(session_id)
    );`;

async function currentPolicyDdl(): Promise<string> {
  const [row] = await owner<{ qual: string }>(
    `select qual from pg_policies
      where schemaname = 'public' and tablename = 'session_participants' and policyname = 'participants_visible'`);
  if (!row?.qual) throw new Error("participants_visible is missing");
  return `
    drop policy participants_visible on public.session_participants;
    create policy participants_visible on public.session_participants for select using (${row.qual});`;
}

const U = {
  partner: randomUUID(), a: randomUUID(), b: randomUUID(),
  co: randomUUID(), invited: randomUUID(), stranger: randomUUID(),
};
let SESSION = "";
let ADMIN = "";

beforeAll(async () => {
  // The demo dataset is loaded for the "on the seed" comparison below, READ-ONLY
  // and only for the boot (functions.test.ts explains why the window is closed).
  const before = { seed: process.env.PGLITE_SEED_CSV, dir: process.env.MOCK_DATA_DIR, ro: process.env.MOCK_DATA_READONLY };
  process.env.PGLITE_SEED_CSV = "1";
  process.env.MOCK_DATA_DIR = "mock-data";
  process.env.MOCK_DATA_READONLY = "1";
  try {
    await owner(`select 1`);
  } finally {
    for (const [key, value] of [["PGLITE_SEED_CSV", before.seed], ["MOCK_DATA_DIR", before.dir], ["MOCK_DATA_READONLY", before.ro]] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }

  await withSession(service, async (raw) => {
    const sql = raw as unknown as Q;
    await sql.exec("reset role");
    const { rows: tracks } = await sql.query<{ key: string }>(
      `select key from public.verticals where enabled and key <> 'general' order by key limit 1`);
    const track = tracks[0]?.key;
    if (!track) throw new Error("no enabled track");
    const ids = Object.values(U);
    await sql.query(`insert into auth.users (id) select unnest($1::uuid[])`, [ids]);
    for (const [name, id] of Object.entries(U)) {
      await sql.query(
        `insert into public.profiles (id, full_name) values ($1, $2)
         on conflict (id) do update set full_name = excluded.full_name`, [id, `278 ${name}`]);
    }
    await sql.query(
      `insert into public.role_memberships (user_id, role, status) values
         ($1,'mentor','active'), ($2,'mentor','active'), ($3,'mentor','active'),
         ($4,'learner','active'), ($5,'learner','active'), ($6,'learner','active')
       on conflict (user_id, role) do update set status = 'active'`,
      [U.partner, U.co, U.invited, U.a, U.b, U.stranger]);
    await sql.query(`insert into public.mentor_profiles (user_id, verified_title) values ($1, '278 qualifier')`, [U.partner]);
    await sql.query(
      `insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class) values ($1, $2, '278 qualifier', 'document')`,
      [U.partner, track]);
    const { rows } = await sql.query<{ id: string }>(
      `insert into public.sessions
         (mentor_id, title, vertical_key, price_paise, mode, language, scheduled_at, duration_minutes,
          timezone, floor_learners, capacity, status)
       values ($1, '278 class', $2, 0, 'video', 'en', now() + interval '12 days', 60, 'Asia/Kolkata', 3, 10, 'scheduled')
       returning id`, [U.partner, track]);
    SESSION = String(rows[0]!.id);
    await sql.query(
      `insert into public.session_participants (session_id, user_id, seat_status, attended, joined_at) values
         ($1, $2, 'confirmed', false, null), ($1, $3, 'confirmed', true, now())`,
      [SESSION, U.a, U.b]);
    await sql.query(
      `insert into public.session_co_mentors (session_id, mentor_id, share_bps, accepted_at) values
         ($1, $2, 3000, now()), ($1, $3, 2000, null)`,
      [SESSION, U.co, U.invited]);
    const { rows: admins } = await sql.query<{ user_id: string }>(
      `select user_id from public.role_memberships where role = 'admin' and status = 'active' order by user_id limit 1`);
    ADMIN = String(admins[0]?.user_id ?? "");
  });
  if (!ADMIN) throw new Error("the pglite boot bootstrapped no admin");
}, BOOT_MS);

const ids = (rows: { userId: string }[]) => rows.map((r) => r.userId).sort();
const both = () => [U.a, U.b].sort();

describe("278 — who reads a class's seat rows, on real Postgres", () => {
  it("both rows exist (the positive half)", async () => {
    expect(ids(await repoAs(service).participants(SESSION))).toEqual(both());
  });

  it("a learner reads their OWN row and nothing of a classmate's", async () => {
    expect(ids(await repoAs(as(U.a)).participants(SESSION))).toEqual([U.a]);
    expect(ids(await repoAs(as(U.b)).participants(SESSION))).toEqual([U.b]);
    // Learner B's row exists and says attended — and A cannot read it.
    expect(await repoAs(service).attendedBy(SESSION, U.b)).toBe(true);
    expect(await repoAs(as(U.a)).attendedBy(SESSION, U.b)).toBe(false);
    expect(await repoAs(as(U.a)).hasSeatRow(SESSION, U.b)).toBe(false);
    expect(await repoAs(as(U.a)).isParticipant(SESSION, U.b)).toBe(false);
  });

  it("a learner's questions about THEMSELVES still answer", async () => {
    const a = repoAs(as(U.a));
    const b = repoAs(as(U.b));
    expect(await a.isParticipant(SESSION, U.a)).toBe(true);
    expect(await a.hasSeatRow(SESSION, U.a)).toBe(true);
    expect(await a.myHold(SESSION, U.a)).toEqual({ seatStatus: "confirmed", reservedUntil: null });
    expect((await a.myConfirmedSessionIds(U.a)).has(SESSION)).toBe(true);
    expect((await a.listForLearner(U.a)).map((s) => s.id)).toContain(SESSION);
    expect(await b.attendedBy(SESSION, U.b)).toBe(true);
    expect(await a.attendedBy(SESSION, U.a)).toBe(false);
  });

  it("the count a learner is shown is still the whole class (191's projection)", async () => {
    for (const ctx of [as(U.a), as(U.stranger), anon, as(U.partner)]) {
      const s = await repoAs(ctx).summary(SESSION);
      expect({ enrolled: s?.enrolledCount, left: s?.seatsLeft, floor: s?.meetsFloor })
        .toEqual({ enrolled: 2, left: 8, floor: false });
    }
  });

  it("the partner reads the whole roster", async () => {
    expect(ids(await repoAs(as(U.partner)).participants(SESSION))).toEqual(both());
    expect(await repoAs(as(U.partner)).attendedBy(SESSION, U.b)).toBe(true);
  });

  it("an ACCEPTED co-mentor reads the roster; an invited one, a stranger and anon read nothing", async () => {
    expect(ids(await repoAs(as(U.co)).participants(SESSION))).toEqual(both());
    expect(await repoAs(as(U.invited)).participants(SESSION)).toEqual([]);
    expect(await repoAs(as(U.stranger)).participants(SESSION)).toEqual([]);
    expect(await repoAs(anon).participants(SESSION)).toEqual([]);
  });

  it("an admin is unchanged: reads the roster", async () => {
    expect(ids(await repoAs(as(ADMIN)).participants(SESSION))).toEqual(both());
  });

  it("the partner can still mark attendance (the update path reads rows too)", async () => {
    await repoAs(as(U.partner)).markAttendance(SESSION, [U.a], true);
    expect(await repoAs(service).attendedBy(SESSION, U.a)).toBe(true);
    await repoAs(as(U.partner)).markAttendance(SESSION, [U.a], false);
    expect(await repoAs(service).attendedBy(SESSION, U.a)).toBe(false);
  });

  it("pre-278 (014's policy, in a rolled-back savepoint): a classmate read the WHOLE roster — the defect", async () => {
    const r = await withSession(service, async (raw) => {
      const sql = raw as unknown as Q;
      const read = async (uid: string) => {
        await sql.query(`select set_config('request.jwt.claim.sub', $1, true),
                                set_config('request.jwt.claims', $2, true)`,
          [uid, JSON.stringify({ sub: uid, role: "authenticated" })]);
        await sql.exec("set local role authenticated");
        const { rows } = await sql.query<{ user_id: string; attended: boolean }>(
          `select user_id, attended from public.session_participants where session_id = $1 order by user_id`, [SESSION]);
        await sql.exec("reset role");
        return rows;
      };
      await sql.exec("reset role");
      await sql.query("savepoint pre_278");
      await sql.exec(POLICY_014);
      const leaked = await read(U.a);
      const coBefore = await read(U.co);
      await sql.query("rollback to savepoint pre_278");
      const closed = await read(U.a);
      return { leaked, coBefore, closed };
    });
    // 014: learner A saw B's row, attendance included.
    expect(r.leaked.map((x) => x.user_id).sort()).toEqual(both());
    expect(r.leaked.find((x) => x.user_id === U.b)?.attended).toBe(true);
    // 014 gave a co-mentor nothing (they hold no seat): the one widening 278 makes.
    expect(r.coBefore).toEqual([]);
    // 278, after the rollback: their own row only.
    expect(r.closed.map((x) => x.user_id)).toEqual([U.a]);
  });
});

describe("278 on the demo dataset — every count a learner is shown is unchanged", () => {
  type Seen = Record<string, unknown>;

  /** Everything a seated learner's screens derive from this table, read as that learner. */
  async function snapshot(pairs: { session_id: string; user_id: string }[], learners: string[]) {
    const out: { counts: Seen; rosters: Record<string, string[]> } = { counts: {}, rosters: {} };
    for (const p of pairs) {
      const repo = repoAs(as(p.user_id));
      const s = await repo.summary(p.session_id);
      out.counts[`summary ${p.session_id} as ${p.user_id}`] =
        s && { enrolled: s.enrolledCount, left: s.seatsLeft, floor: s.meetsFloor };
      out.counts[`self ${p.session_id} as ${p.user_id}`] = {
        participant: await repo.isParticipant(p.session_id, p.user_id),
        attended: await repo.attendedBy(p.session_id, p.user_id),
        row: await repo.hasSeatRow(p.session_id, p.user_id),
        hold: await repo.myHold(p.session_id, p.user_id),
      };
      out.rosters[`${p.session_id} as ${p.user_id}`] = ids(await repo.participants(p.session_id));
    }
    for (const uid of [...learners, null]) {
      const repo = repoAs(uid ? as(uid) : anon);
      out.counts[`catalogue as ${uid ?? "anon"}`] = (await repo.listUpcoming(200))
        .map((s) => [s.id, s.enrolledCount, s.seatsLeft, s.meetsFloor]);
      if (uid) {
        out.counts[`mine as ${uid}`] = (await repo.listForLearner(uid))
          .map((s) => [s.id, s.enrolledCount, s.seatsLeft, s.meetsFloor]).sort();
        out.counts[`confirmed ids as ${uid}`] = [...(await repo.myConfirmedSessionIds(uid))].sort();
      }
    }
    return out;
  }

  it("before (014) and after (278): identical counts and self-answers; the roster narrows to the learner's own row", async () => {
    // Seated LEARNERS only: a row whose holder also teaches that class is not the case under test.
    const pairs = await owner<{ session_id: string; user_id: string }>(
      `select p.session_id::text, p.user_id::text from public.session_participants p
         join public.sessions s on s.id = p.session_id
        where p.seat_status <> 'released' and s.mentor_id <> p.user_id
          and s.title not like '278 %'
          and not exists (select 1 from public.session_co_mentors cm
                           where cm.session_id = p.session_id and cm.mentor_id = p.user_id)
          and not exists (select 1 from public.role_memberships m
                           where m.user_id = p.user_id and m.role = 'admin' and m.status = 'active')
        order by 1, 2`);
    // The dataset really loaded, and really has shared classes — or this proves nothing.
    expect(pairs.length).toBeGreaterThanOrEqual(10);
    const learners = [...new Set(pairs.map((p) => p.user_id))];

    const after278 = await currentPolicyDdl();
    let before: Awaited<ReturnType<typeof snapshot>>;
    await ownerExec(POLICY_014);
    try {
      before = await snapshot(pairs, learners);
    } finally {
      await ownerExec(after278);
    }
    const after = await snapshot(pairs, learners);

    // Every count and every answer about oneself: the same, key for key.
    expect(after.counts).toEqual(before.counts);

    // The leak existed on the seed (some learner read a classmate's row)...
    const leaked = Object.entries(before.rosters).filter(([, r]) => r.length > 1);
    expect(leaked.length).toBeGreaterThan(0);
    // ...and now every learner reads exactly their own row.
    for (const p of pairs) {
      expect(after.rosters[`${p.session_id} as ${p.user_id}`]).toEqual([p.user_id]);
    }
  }, BOOT_MS);
});
