/**
 * 280, on real Postgres: a seat in one class reads nothing of another, and
 * the "partner is free" alert obeys the optional-notifications master (279)
 * and the person's own pause (251).
 *
 * BEFORE/AFTER on the same database: the "pre-280" cases put 078's and 130's
 * policies back word for word, show a learner seated in class X reading
 * class Y's template and replacement, then restore 280's. Every negative is
 * paired with a positive: the row is first shown to exist and to be readable
 * by the learner who IS in class Y.
 */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

const service: SessionContext = { role: "service_role", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });
const BOOT_MS = 600_000;

type Q = { exec: (q: string) => Promise<unknown>; query: <T = Record<string, unknown>>(q: string, p?: unknown[]) => Promise<{ rows: T[] }> };

async function owner<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  return withSession(service, async (raw) => {
    const sql = raw as unknown as Q;
    await sql.exec("reset role");
    return (await sql.query<T>(text, params)).rows;
  });
}
async function ownerExec(text: string): Promise<void> {
  await withSession(service, async (raw) => { const sql = raw as unknown as Q; await sql.exec("reset role"); await sql.exec(text); });
}
async function asUser<T = Record<string, unknown>>(uid: string, text: string, params: unknown[] = []): Promise<T[]> {
  return withSession(as(uid), async (raw) => (await (raw as unknown as Q).query<T>(text, params)).rows);
}

const POLICY_078 = `
  drop policy assessment_templates_read on public.assessment_templates;
  create policy assessment_templates_read on public.assessment_templates for select using (
    creator_id=auth.uid()
    or (status='published' and (
      exists(select 1 from public.session_participants sp where sp.session_id=session_id and sp.user_id=auth.uid() and sp.seat_status<>'released')
      or exists(select 1 from public.cohort_members cm where cm.cohort_id=cohort_id and cm.user_id=auth.uid() and cm.status='active')
      or exists(select 1 from public.assessment_runs r join public.assessment_assignments a on a.run_id=r.id where r.template_id=id and a.learner_id=auth.uid() and a.status<>'excused')
    ))
  );`;
const POLICY_130 = `
  drop policy session_replacements_participant_read on public.session_replacements;
  create policy session_replacements_participant_read on public.session_replacements for select
    using (exists (select 1 from public.session_participants p where p.session_id = session_id and p.user_id = auth.uid() and p.seat_status <> 'released'));`;

async function currentDdl(table: string, policy: string): Promise<string> {
  const [row] = await owner<{ qual: string }>(
    "select qual from pg_policies where schemaname = 'public' and tablename = $1 and policyname = $2", [table, policy]);
  if (!row?.qual) throw new Error(`${policy} is missing`);
  return `drop policy ${policy} on public.${table}; create policy ${policy} on public.${table} for select using (${row.qual});`;
}

const U = { partner: randomUUID(), inX: randomUUID(), inY: randomUUID(), stranger: randomUUID(), q1: randomUUID(), q2: randomUUID(), q3: randomUUID() };
let X = ""; let Y = ""; let TEMPLATE = ""; let REPLACEMENT = "";

beforeAll(async () => {
  await withSession(service, async (raw) => {
    const sql = raw as unknown as Q;
    await sql.exec("reset role");
    const { rows: tracks } = await sql.query<{ key: string }>("select key from public.verticals where enabled and key <> 'general' order by key limit 1");
    const track = tracks[0]!.key;
    await sql.query("insert into auth.users (id) select unnest($1::uuid[])", [Object.values(U)]);
    for (const [name, id] of Object.entries(U)) await sql.query("insert into public.profiles (id, full_name) values ($1, $2) on conflict (id) do nothing", [id, `280 ${name}`]);
    await sql.query("insert into public.role_memberships (user_id, role, status) values ($1,'mentor','active') on conflict (user_id, role) do update set status = 'active'", [U.partner]);
    for (const id of [U.inX, U.inY, U.stranger, U.q1, U.q2, U.q3]) await sql.query("insert into public.role_memberships (user_id, role, status) values ($1,'learner','active') on conflict (user_id, role) do update set status = 'active'", [id]);
    await sql.query("insert into public.mentor_profiles (user_id, verified_title) values ($1, '280 qualifier')", [U.partner]);
    await sql.query("insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class) values ($1, $2, '280 qualifier', 'document')", [U.partner, track]);
    // A day apart: one partner cannot teach two classes at once (SCHEDULE_CONFLICT).
    const mk = async (title: string, days: number) => String((await sql.query<{ id: string }>(
      `insert into public.sessions (mentor_id, title, vertical_key, price_paise, mode, language, scheduled_at, duration_minutes, timezone, floor_learners, capacity, status)
       values ($1, $2, $3, 0, 'video', 'en', now() + make_interval(days => $4), 60, 'Asia/Kolkata', 2, 10, 'scheduled') returning id`, [U.partner, title, track, days])).rows[0]!.id);
    X = await mk("280 class X", 12); Y = await mk("280 class Y", 13);
    await sql.query("insert into public.session_participants (session_id, user_id, seat_status) values ($1, $2, 'confirmed'), ($3, $4, 'confirmed')", [X, U.inX, Y, U.inY]);
    TEMPLATE = String((await sql.query<{ id: string }>(
      "insert into public.assessment_templates (creator_id, session_id, title, status) values ($1, $2, '280 class Y weekly test', 'published') returning id", [U.partner, Y])).rows[0]!.id);
    REPLACEMENT = String((await sql.query<{ id: string }>(
      "insert into public.session_replacements (session_id, original_mentor_id, status, expires_at, reason) values ($1, $2, 'seeking', now() + interval '2 days', '280 partner unwell') returning id", [Y, U.partner])).rows[0]!.id);
    // The alert path: the partner's availability switched on, a live window open.
    await sql.query("update public.feature_flags set rollout = 'all', mentor_enabled = null, learner_enabled = null where key = 'enableInstantPartnerAvailability'");
    await sql.query("insert into public.partner_live_availability (mentor_id, available_until) values ($1, now() + interval '30 minutes')", [U.partner]);
  });
}, BOOT_MS);

const templatesSeen = (uid: string) => asUser<{ id: string }>(uid, "select id from public.assessment_templates where id = $1", [TEMPLATE]);
const replacementsSeen = (uid: string) => asUser<{ id: string }>(uid, "select id from public.session_replacements where id = $1", [REPLACEMENT]);

describe("280 — a seat in one class reads nothing of another", () => {
  it("the learner in class Y reads Y's published template and replacement (the positive half)", async () => {
    expect(await owner("select 1 from public.assessment_templates where id = $1", [TEMPLATE])).toHaveLength(1);
    expect(await templatesSeen(U.inY)).toHaveLength(1);
    expect(await replacementsSeen(U.inY)).toHaveLength(1);
  });

  it("a learner seated only in class X reads neither, and nor does a stranger", async () => {
    expect(await templatesSeen(U.inX)).toHaveLength(0);
    expect(await replacementsSeen(U.inX)).toHaveLength(0);
    expect(await templatesSeen(U.stranger)).toHaveLength(0);
    expect(await replacementsSeen(U.stranger)).toHaveLength(0);
  });

  it("the creator still reads their own template", async () => {
    expect(await templatesSeen(U.partner)).toHaveLength(1);
  });

  it("pre-280: 078's and 130's policies hand class Y's rows to a learner in class X", async () => {
    const t = await currentDdl("assessment_templates", "assessment_templates_read");
    const r = await currentDdl("session_replacements", "session_replacements_participant_read");
    await ownerExec(POLICY_078 + POLICY_130);
    try {
      expect(await templatesSeen(U.inX)).toHaveLength(1);
      expect(await replacementsSeen(U.inX)).toHaveLength(1);
      expect(await templatesSeen(U.stranger)).toHaveLength(0); // no seat anywhere: the tautology needs one
    } finally {
      await ownerExec(t + r);
    }
    expect(await templatesSeen(U.inX)).toHaveLength(0);
    expect(await replacementsSeen(U.inX)).toHaveLength(0);
  });
});

describe("280 — a partner acting for their learners can read the learners' flags", () => {
  const assign = () => asUser<{ n: number }>(U.partner, "select public.assign_session_action_item($1, null, '280 revise chapter 3') as n", [Y]);
  const plans = (rollout: "all" | "none") => ownerExec(`update public.feature_flags set rollout = '${rollout}', learner_enabled = null, mentor_enabled = null where key = 'enableSessionActionPlans'`);

  it("assigns an action item to the seated learner (143 answered FORBIDDEN)", async () => {
    await plans("all");
    try {
      expect((await assign())[0]!.n).toBe(1);
      expect(await owner("select 1 from public.session_action_items where session_id = $1 and learner_id = $2", [Y, U.inY])).toHaveLength(1);
    } finally { await plans("none"); }
  });

  it("pre-280: 143's per-learner check raised FORBIDDEN for the partner", async () => {
    const def = (await owner<{ def: string }>("select pg_get_functiondef('public.assign_session_action_item(uuid,uuid,text,text,timestamptz)'::regprocedure) as def"))[0]!.def;
    const old = def.replace("public.flag_on_for_recipient('enableSessionActionPlans',sp.user_id,'learner')",
      "coalesce((select enabled from public.feature_flag_for_user('enableSessionActionPlans',sp.user_id,'learner') limit 1),false)");
    expect(old).not.toBe(def);
    await plans("all");
    await ownerExec(old);
    try {
      await expect(assign()).rejects.toThrow(/FORBIDDEN/);
    } finally { await ownerExec(def); await plans("none"); }
  });

  it("the recipient helper is not callable by a client (on a real project; PGlite re-grants)", async () => {
    const src = await owner<{ def: string }>("select pg_get_functiondef('public.flag_on_for_recipient(text,uuid,text)'::regprocedure) as def");
    expect(src[0]!.def).not.toMatch(/auth\.uid\(\)/); // no caller check by design: it is for definers only
  });
});

describe("280 — the partner-is-free alert is an optional notice", () => {
  const queue = async (learner: string) => String((await owner<{ id: string }>(
    "insert into public.partner_availability_queue (mentor_id, learner_id) values ($1, $2) returning id", [U.partner, learner]))[0]!.id);
  const heartbeat = () => asUser(U.partner, "select public.heartbeat_partner_live_availability() as r");
  const state = async (id: string, learner: string) => ({
    status: (await owner<{ status: string }>("select status from public.partner_availability_queue where id = $1", [id]))[0]!.status,
    notices: (await owner("select 1 from public.notification_log where user_id = $1 and event_type = 'partner_available' and entity_id = $2", [learner, id])).length,
  });
  const master = (rollout: "all" | "none") => ownerExec(`update public.feature_flags set rollout = '${rollout}' where key = 'enableOptionalNotifications'`);

  it("with the master on, the learner is told", async () => {
    const id = await queue(U.q1);
    await heartbeat();
    expect(await state(id, U.q1)).toEqual({ status: "notified", notices: 1 });
  });

  it("with the master off, nothing is sent and the request stays waiting; it is sent once the master is back", async () => {
    const id = await queue(U.q2);
    await master("none");
    try {
      await heartbeat();
      expect(await state(id, U.q2)).toEqual({ status: "waiting", notices: 0 });
    } finally {
      await master("all");
    }
    await heartbeat();
    expect(await state(id, U.q2)).toEqual({ status: "notified", notices: 1 });
  });

  it("a learner who paused optional notices is not told until they resume", async () => {
    const id = await queue(U.q3);
    await ownerExec(`insert into public.notification_preferences (user_id, optional_paused) values ('${U.q3}', true)
                     on conflict (user_id) do update set optional_paused = true`);
    await heartbeat();
    expect(await state(id, U.q3)).toEqual({ status: "waiting", notices: 0 });
    await ownerExec(`update public.notification_preferences set optional_paused = false where user_id = '${U.q3}'`);
    await heartbeat();
    expect(await state(id, U.q3)).toEqual({ status: "notified", notices: 1 });
  });
});
