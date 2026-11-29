/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE OWNER'S CALLING SUITE (S5) — THE PARTS ONLY REAL POSTGRES CAN SHOW
 * ═══════════════════════════════════════════════════════════════════════
 *  `scripts/probe-owner-calls.mjs` drives the suite over HTTP and in real
 *  browsers. These are the cases a probe cannot reach from outside, run on
 *  real rows with real RLS (and, for 240's two rules, replayed through the
 *  mock driver too):
 *
 *    #114  several accounts cannot ring one person past the per-callee
 *          hour (240), and switching class does not reset a pair's budget;
 *    #10   an open or upheld safety report keeps two people apart both
 *          ways, including a ring that is accepted after the report (240);
 *    #33   the per-caller daily allowance, with the limit lowered;
 *    #103  1,000 call records: the eligibility / rate-limit / incoming
 *          queries stay fast, and the counts are served by indexes;
 *    #96   deleting an account removes its call records with it;
 *    #17   no call table has a phone-shaped column, and no call answer
 *          carries either person's phone number;
 *    #60-68, #74  a whole call changes NO table outside the call feature —
 *          every public table is counted before and after;
 *    #28, #108  an ended call cannot be revived by a late accept, answer or
 *          "connected" report.
 *
 *  ⚠️  THE FLAG IS ON FOR THESE PEOPLE ONLY (`rollout = 'listed'` plus an
 *      override per fixture person), and every call_settings change is put
 *      back in `finally`, so no other test in this worker sees either.
 *  ⚠️  EACH TEST BUILDS ITS OWN WORLD, so one test's calls never make
 *      another's partner busy or rate-limited.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";
import { callRpc } from "../mock/rpc";
import { seededStore } from "../mock/store";
import { mockCallState } from "../mock/callsRpc";

const service: SessionContext = { role: "service_role", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });
const BOOT_MS = 300_000;
const FLAG = "enableInAppCalls";

type Json = Record<string, unknown>;
type Q = { query: <T = Record<string, unknown>>(q: string, p?: unknown[]) => Promise<{ rows: T[] }> };
type Outcome = { ok: true; data: Json } | { ok: false; error: string };

const obj = (v: unknown): Json => (v && typeof v === "object" ? (v as Json) : {});
const callOf = (o: Outcome): Json => (o.ok ? obj(o.data.call) : {});

async function rpc(ctx: SessionContext, fn: string, args: unknown[] = [], casts: string[] = []): Promise<Outcome> {
  const params = args.map((_, i) => `$${i + 1}${casts[i] ? `::${casts[i]}` : ""}`).join(", ");
  try {
    return await withSession(ctx, async (sql) => {
      const { rows } = await sql.query<{ r: unknown }>(`select public.${fn}(${params}) as r`, args);
      return { ok: true as const, data: obj(rows[0]?.r) };
    });
  } catch (e) {
    return { ok: false as const, error: String((e as Error).message) };
  }
}

const start = (who: string, session: string, callee: string | null = null) =>
  rpc(as(who), "start_in_app_call", [session, callee], ["uuid", "uuid"]);
const end = (who: string, call: string, reason = "hangup") =>
  rpc(as(who), "end_in_app_call", [call, reason], ["uuid", "text"]);
const poll = (who: string, call: string, since = 0) =>
  rpc(as(who), "poll_in_app_call", [call, since], ["uuid", "bigint"]);
const respond = (who: string, call: string, action: string, device = "owner-suite-device") =>
  rpc(as(who), "respond_in_app_call", [call, action, device], ["uuid", "text", "text"]);
const signal = (who: string, call: string, kind: string, payload: Json) =>
  rpc(as(who), "post_in_app_call_signal", [call, kind, JSON.stringify(payload)], ["uuid", "text", "jsonb"]);
const incoming = (who: string) => rpc(as(who), "in_app_call_incoming");
const targets = (who: string, session: string) => rpc(as(who), "in_app_call_targets", [session], ["uuid"]);
const connected = (who: string, call: string) => rpc(as(who), "mark_in_app_call_connected", [call], ["uuid"]);

function detail(o: Outcome): string {
  if (o.ok) return `ok:${String(callOf(o).status ?? "")}`;
  const code = /^([A-Z_]+)/.exec(o.error)?.[1] ?? "ERROR";
  const reason = /in_app_call=([a-z_]+)/.exec(o.error)?.[1];
  return reason ? `${code}:${reason}` : code;
}

/** One RPC, start then hang up — a whole short call as far as the counters care. */
async function ringAndHangUp(who: string, session: string, callee: string | null = null): Promise<string> {
  const o = await start(who, session, callee);
  const id = callOf(o).id;
  if (typeof id === "string") await end(who, id);
  return detail(o);
}

async function setting(column: string, value: number): Promise<void> {
  await withSession(service, (sql) => sql.query(`update public.call_settings set ${column} = $1 where id = 1`, [value]));
}

type World = {
  partner: string; learners: [string, string, string, string]; stranger: string;
  session: string; second: string; names: Record<string, string>; phones: Record<string, string>;
};

async function uuids(sql: Q, n: number): Promise<string[]> {
  const { rows } = await sql.query<{ id: string }>(`select gen_random_uuid()::text as id from generate_series(1, $1::int)`, [n]);
  return rows.map((r) => r.id);
}

/** One partner, two classes, four confirmed learners, one stranger; flag on for all of them. */
async function arrangeWorld(tag: string): Promise<World> {
  return withSession(service, async (sql) => {
    const { rows: tracks } = await sql.query<{ key: string }>(
      `select key from public.verticals where enabled and key <> 'general' order by key limit 1`);
    const track = tracks[0]?.key;
    if (!track) throw new Error("no enabled track to hang a class from");
    const [partner, l1, l2, l3, l4, stranger, session, second] = (await uuids(sql, 8)) as
      [string, string, string, string, string, string, string, string];
    const names: Record<string, string> = {
      [partner]: `S5 ${tag} Partner`, [l1]: `S5 ${tag} Learner One`, [l2]: `S5 ${tag} Learner Two`,
      [l3]: `S5 ${tag} Learner Three`, [l4]: `S5 ${tag} Learner Four`, [stranger]: `S5 ${tag} Stranger`,
    };
    const phones: Record<string, string> = {};
    for (const [id, name] of Object.entries(names)) {
      // profiles.phone is UNIQUE (002), so every world needs its own numbers.
      const phone = `+9197${String(parseInt(id.replace(/-/g, "").slice(0, 10), 16) % 100_000_000).padStart(8, "0")}`;
      phones[id] = phone;
      await sql.query(
        `insert into auth.users (id, email, raw_user_meta_data)
         values ($1::uuid, $2::text, jsonb_build_object('full_name', $3::text))`,
        [id, `${id}@s5.test`, name]);
      await sql.query(`update public.profiles set phone = $2 where id = $1`, [id, phone]);
      await sql.query(
        `insert into public.role_memberships (user_id, role, status) values ($1, 'learner', 'active')
         on conflict (user_id, role) do update set status = 'active'`, [id]);
      await sql.query(
        `insert into public.feature_flag_user_overrides (flag_key, user_id, enabled, reason, updated_by)
         values ($1, $2, true, 'S5 owner suite', $2) on conflict (flag_key, user_id) do update set enabled = true`,
        [FLAG, id]);
    }
    await sql.query(
      `insert into public.role_memberships (user_id, role, status) values ($1, 'mentor', 'active')
       on conflict (user_id, role) do update set status = 'active'`, [partner]);
    await sql.query(`insert into public.mentor_profiles (user_id, verified_title) values ($1, 'S5 qualifier')`, [partner]);
    await sql.query(
      `insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class)
       values ($1, $2, 'S5 qualifier', 'document')`, [partner, track]);
    await sql.query(
      `insert into public.sessions
         (id, mentor_id, title, vertical_key, price_paise, mode, language,
          scheduled_at, duration_minutes, timezone, floor_learners, capacity, status)
       values ($1, $3, 'S5 class', $4, 10000, 'audio', 'en', now() + interval '3 days', 60, 'Asia/Kolkata', 1, 20, 'scheduled'),
              ($2, $3, 'S5 second class', $4, 10000, 'audio', 'en', now() + interval '5 days', 60, 'Asia/Kolkata', 1, 20, 'scheduled')`,
      [session, second, partner, track]);
    for (const l of [l1, l2, l3, l4]) {
      await sql.query(
        `insert into public.session_participants (session_id, user_id, seat_status) values ($1, $2, 'confirmed')`, [session, l]);
    }
    await sql.query(
      `insert into public.session_participants (session_id, user_id, seat_status) values ($1, $2, 'confirmed')`, [second, l1]);
    await sql.query(`insert into public.partner_call_preferences (user_id, allow_learner_calls) values ($1, true)`, [partner]);
    return { partner, learners: [l1, l2, l3, l4], stranger, session, second, names, phones };
  });
}

let previousRollout = "none";

beforeAll(async () => {
  previousRollout = await withSession(service, async (sql) => {
    const { rows } = await sql.query<{ rollout: string }>(`select rollout from public.feature_flags where key = $1`, [FLAG]);
    await sql.query(`update public.feature_flags set rollout = 'listed' where key = $1`, [FLAG]);
    return rows[0]?.rollout ?? "none";
  });
}, BOOT_MS);

afterAll(async () => {
  await withSession(service, (sql) =>
    sql.query(`update public.feature_flags set rollout = $2 where key = $1`, [FLAG, previousRollout]));
});

/* ═══════════════════════════════════════════════════════════════════════ */

describe("S5 #114 — the rate limits cannot be multiplied by more accounts or devices (240)", () => {
  it("three accounts of one class ring one partner up to the per-callee hour, then every caller is refused", async () => {
    const w = await arrangeWorld("114");
    const [l1, l2, l3, l4] = w.learners;
    await setting("callee_hourly_limit", 3);
    try {
      expect(await ringAndHangUp(l1, w.session)).toBe("ok:requested");
      expect(await ringAndHangUp(l2, w.session)).toBe("ok:requested");
      expect(await ringAndHangUp(l3, w.session)).toBe("ok:requested");
      // A fourth account, whose own day and pair budgets are untouched.
      expect(detail(await start(l4, w.session))).toBe("RATE_LIMITED:callee_limit");
      // And the first account again: refused for the callee, not its pair (1 of 6).
      expect(detail(await start(l1, w.session))).toBe("RATE_LIMITED:callee_limit");
      // The limit belongs to the callee: the partner may still ring a learner.
      expect(await ringAndHangUp(w.partner, w.session, l4)).toBe("ok:requested");
    } finally {
      await setting("callee_hourly_limit", 10);
    }
  }, BOOT_MS);

  it("a second class with the same partner does not reset the pair's hourly budget", async () => {
    const w = await arrangeWorld("114b");
    const [l1] = w.learners;
    await setting("pair_hourly_limit", 2);
    try {
      expect(await ringAndHangUp(l1, w.session)).toBe("ok:requested");
      expect(await ringAndHangUp(l1, w.second)).toBe("ok:requested");
      expect(detail(await start(l1, w.session))).toBe("RATE_LIMITED:pair_limit");
      expect(detail(await start(l1, w.second))).toBe("RATE_LIMITED:pair_limit");
    } finally {
      await setting("pair_hourly_limit", 6);
    }
  }, BOOT_MS);

  it("the mock driver refuses the same fourth account the same way", async () => {
    const store = seededStore();
    const flag = store.rows("feature_flags").find((f) => f.key === FLAG);
    if (!flag) throw new Error("enableInAppCalls is missing from the mock seed");
    Object.assign(flag, { rollout: "all", enabled: true, learner_enabled: true, mentor_enabled: true });
    const P = "5e5e0000-0000-4000-8000-000000000001";
    const L = ["5e5e0000-0000-4000-8000-000000000011", "5e5e0000-0000-4000-8000-000000000012",
      "5e5e0000-0000-4000-8000-000000000013", "5e5e0000-0000-4000-8000-000000000014"];
    const S = "5e5e0000-0000-4000-8000-0000000000c1";
    store.rows("profiles").push({ id: P, full_name: "Mock Partner" }, ...L.map((id, i) => ({ id, full_name: `Mock Learner ${i}` })));
    store.rows("role_memberships").push({ user_id: P, role: "mentor", status: "active" },
      ...L.map((id) => ({ user_id: id, role: "learner", status: "active" })));
    store.rows("sessions").push({ id: S, mentor_id: P, title: "Mock S5", status: "scheduled",
      scheduled_at: new Date(Date.now() + 3 * 86_400_000).toISOString(), duration_minutes: 60, completed_at: null, price_paise: 10000 });
    for (const id of L) store.rows("session_participants").push({ session_id: S, user_id: id, seat_status: "confirmed" });
    const state = mockCallState(store);
    state.prefs.set(P, true);
    // CallSettings mirrors a readonly `as const` default, so swap the object.
    state.settings = { ...state.settings, calleeHourlyLimit: 3 };
    const outcome = async (uid: string) => {
      const r = await callRpc(store, "start_in_app_call", { p_session_id: S, p_callee_id: null }, uid);
      if (r.error) return /in_app_call=([a-z_]+)/.exec(r.error.message)?.[1] ?? r.error.message;
      const id = String(obj(obj(r.data).call).id);
      await callRpc(store, "end_in_app_call", { p_call_id: id, p_reason: "hangup" }, uid);
      return "ok";
    };
    expect([await outcome(L[0]!), await outcome(L[1]!), await outcome(L[2]!), await outcome(L[3]!)])
      .toEqual(["ok", "ok", "ok", "callee_limit"]);
  });
});

describe("S5 #10 — an open or upheld report keeps two people apart, both ways (240)", () => {
  it("refuses the reporter and the reported, hides them from each other's targets, and lifts on dismissal", async () => {
    const w = await arrangeWorld("10");
    const [l1, l2] = w.learners;
    const report = await withSession(service, async (sql) => (await sql.query<{ id: string }>(
      `insert into public.safety_reports (reporter_id, reported_id, session_id, category, detail)
       values ($1, $2, $3, 'harassment', 'S5 owner suite: a report between the two') returning id`,
      [l1, w.partner, w.session])).rows[0]!.id);

    expect(detail(await start(l1, w.session))).toBe("FORBIDDEN:unavailable");
    expect(detail(await start(w.partner, w.session, l1))).toBe("FORBIDDEN:unavailable");
    const mine = await targets(l1, w.session);
    const partnerTarget = ((mine.ok ? mine.data.targets : []) as Json[])[0] ?? {};
    expect(partnerTarget.callable).toBe(false);
    expect(partnerTarget.reason).toBe("unavailable");
    const theirs = await targets(w.partner, w.session);
    expect(((theirs.ok ? theirs.data.targets : []) as Json[]).map((t) => t.userId)).not.toContain(l1);
    // Nobody else is affected.
    expect(await ringAndHangUp(l2, w.session)).toBe("ok:requested");

    await withSession(service, (sql) => sql.query(
      `update public.safety_reports set status = 'upheld', resolution = 'S5', resolved_at = now() where id = $1`, [report]));
    expect(detail(await start(l1, w.session))).toBe("FORBIDDEN:unavailable");

    await withSession(service, (sql) => sql.query(
      `update public.safety_reports set status = 'dismissed' where id = $1`, [report]));
    expect(await ringAndHangUp(l1, w.session)).toBe("ok:requested");
  }, BOOT_MS);

  it("a ring accepted AFTER a report is filed does not connect — accept re-checks the pair", async () => {
    const w = await arrangeWorld("10b");
    const [, , l3] = w.learners;
    const id = String(callOf(await start(l3, w.session)).id);
    expect(detail(await incoming(w.partner))).toBe("ok:ringing");
    await withSession(service, (sql) => sql.query(
      `insert into public.safety_reports (reporter_id, reported_id, session_id, category, detail)
       values ($1, $2, $3, 'spam', 'S5 owner suite: reported while it rang')`, [w.partner, l3, w.session]));
    const accepted = await respond(w.partner, id, "accept");
    expect(detail(accepted)).toBe("ok:failed");
    expect(callOf(accepted).endReason).toBe("ineligible");
    expect(accepted.ok && accepted.data.claimed).toBe(false);
  }, BOOT_MS);

  it("the mock driver applies the same report rule", async () => {
    const store = seededStore();
    const flag = store.rows("feature_flags").find((f) => f.key === FLAG);
    if (!flag) throw new Error("enableInAppCalls is missing from the mock seed");
    Object.assign(flag, { rollout: "all", enabled: true, learner_enabled: true, mentor_enabled: true });
    const P = "5e5e0000-0000-4000-8000-000000000021";
    const L = "5e5e0000-0000-4000-8000-000000000022";
    const S = "5e5e0000-0000-4000-8000-0000000000c2";
    store.rows("profiles").push({ id: P, full_name: "Mock Partner" }, { id: L, full_name: "Mock Learner" });
    store.rows("role_memberships").push({ user_id: P, role: "mentor", status: "active" }, { user_id: L, role: "learner", status: "active" });
    store.rows("sessions").push({ id: S, mentor_id: P, title: "Mock S5", status: "scheduled",
      scheduled_at: new Date(Date.now() + 3 * 86_400_000).toISOString(), duration_minutes: 60, completed_at: null, price_paise: 10000 });
    store.rows("session_participants").push({ session_id: S, user_id: L, seat_status: "confirmed" });
    mockCallState(store).prefs.set(P, true);
    const report = { id: "5e5e0000-0000-4000-8000-0000000000f1", reporter_id: L, reported_id: P, status: "open" };
    store.rows("safety_reports").push(report);
    const reason = async (uid: string, callee: string | null) => {
      const r = await callRpc(store, "start_in_app_call", { p_session_id: S, p_callee_id: callee }, uid);
      return r.error ? (/in_app_call=([a-z_]+)/.exec(r.error.message)?.[1] ?? r.error.message) : "ok";
    };
    expect(await reason(L, null)).toBe("unavailable");
    expect(await reason(P, L)).toBe("unavailable");
    report.status = "dismissed";
    expect(await reason(L, null)).toBe("ok");
  });
});

describe("S5 #33 — the per-caller daily allowance", () => {
  it("refuses the next call once a caller has used the day's allowance, across different callees", async () => {
    const w = await arrangeWorld("33");
    await setting("caller_daily_limit", 3);
    try {
      const [l1, l2, l3] = w.learners;
      // The partner is the caller here, ringing three different learners.
      expect(await ringAndHangUp(w.partner, w.session, l1)).toBe("ok:requested");
      expect(await ringAndHangUp(w.partner, w.session, l2)).toBe("ok:requested");
      expect(await ringAndHangUp(w.partner, w.session, l3)).toBe("ok:requested");
      expect(detail(await start(w.partner, w.session, w.learners[3]))).toBe("RATE_LIMITED:daily_limit");
    } finally {
      await setting("caller_daily_limit", 30);
    }
  }, BOOT_MS);
});

describe("S5 #103 — 1,000 call records", () => {
  it("rate-limit, incoming and target queries stay fast, and the per-person counts are served by indexes", async () => {
    const w = await arrangeWorld("103");
    // 1,000 finished calls over the last 48 hours: 100 synthetic callers,
    // 20 synthetic callees, plus the world's partner as a busy callee.
    await withSession(service, async (sql) => {
      await sql.query(`
        insert into auth.users (id, email, raw_user_meta_data)
        select ('5f000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid,
               'bulk' || g || '@s5.test', jsonb_build_object('full_name', 'S5 bulk ' || g)
          from generate_series(1, 120) g`);
      await sql.query(`
        insert into public.call_sessions
          (session_id, caller_id, callee_id, learner_id, partner_id, status, created_at,
           ring_expires_at, ended_at, end_reason, max_call_seconds)
        select $1::uuid,
               ('5f000000-0000-4000-8000-' || lpad((1 + (g % 100))::text, 12, '0'))::uuid,
               case when g % 10 = 0 then $2::uuid
                    else ('5f000000-0000-4000-8000-' || lpad((101 + (g % 20))::text, 12, '0'))::uuid end,
               ('5f000000-0000-4000-8000-' || lpad((1 + (g % 100))::text, 12, '0'))::uuid,
               case when g % 10 = 0 then $2::uuid
                    else ('5f000000-0000-4000-8000-' || lpad((101 + (g % 20))::text, 12, '0'))::uuid end,
               'ended', now() - make_interval(mins => g * 2),
               now() - make_interval(mins => g * 2) + interval '45 seconds',
               now() - make_interval(mins => g * 2) + interval '30 seconds', 'cancelled', 900
          from generate_series(1, 1000) g`, [w.session, w.partner]);
      await sql.query(`analyze public.call_sessions`);
    });
    const total = await withSession(service, async (sql) =>
      (await sql.query<{ n: number }>(`select count(*)::int as n from public.call_sessions`)).rows[0]!.n);
    expect(total).toBeGreaterThanOrEqual(1000);

    // The four per-person queries 229/240 run on every start/incoming, as plans.
    const plans = await withSession(service, async (sql) => {
      const out: Record<string, { ms: number; text: string }> = {};
      const shapes: Record<string, string> = {
        callerDay: `select count(*) from public.call_sessions c where c.caller_id = '5f000000-0000-4000-8000-000000000007' and c.created_at > now() - interval '1 day'`,
        pairHour: `select count(*) from public.call_sessions c where c.caller_id = '5f000000-0000-4000-8000-000000000007' and c.callee_id = '${w.partner}' and c.created_at > now() - interval '1 hour'`,
        calleeHour: `select count(*) from public.call_sessions c where c.callee_id = '${w.partner}' and c.created_at > now() - interval '1 hour'`,
        incoming: `select * from public.call_sessions c where c.callee_id = '${w.partner}' and c.status in ('requested','ringing') order by c.created_at desc limit 1`,
      };
      for (const [name, q] of Object.entries(shapes)) {
        const { rows } = await sql.query<{ "QUERY PLAN": unknown }>(`explain (analyze, format json) ${q}`);
        const plan = JSON.stringify(rows[0]?.["QUERY PLAN"] ?? rows[0]);
        const ms = Number(/"Execution Time":\s*([\d.]+)/.exec(plan)?.[1] ?? "NaN");
        out[name] = { ms, text: plan };
      }
      return out;
    });
    for (const [name, p] of Object.entries(plans)) {
      expect(p.ms, `${name} execution time`).toBeLessThan(50);
    }
    // The per-person counts use the indexes that lead with that person.
    expect(plans.calleeHour!.text).toMatch(/call_sessions_by_callee|call_sessions_incoming/);
    expect(plans.callerDay!.text).toMatch(/call_sessions_by_caller/);

    // The real RPCs, end to end, over the 1,000 rows.
    const timed = async (fn: () => Promise<Outcome>) => {
      const t = performance.now();
      const o = await fn();
      return { o, ms: performance.now() - t };
    };
    const [l1] = w.learners;
    const t1 = await timed(() => targets(l1, w.session));
    const t2 = await timed(() => targets(w.partner, w.session));
    const t3 = await timed(() => start(l1, w.session));
    const t4 = await timed(() => incoming(w.partner));
    expect(t1.o.ok && t2.o.ok).toBe(true);
    // 100 of the 1,000 rows were calls TO this partner, all more than an hour old except a few.
    expect(["ok:requested", "RATE_LIMITED:callee_limit"]).toContain(detail(t3.o));
    expect(t4.o.ok).toBe(true);
    for (const t of [t1, t2, t3, t4]) expect(t.ms).toBeLessThan(1500);
  }, BOOT_MS);
});

describe("S5 #96 — deleting an account removes its call records", () => {
  it("call sessions, signals and events go with the person (on delete cascade)", async () => {
    const w = await arrangeWorld("96");
    const [l1] = w.learners;
    const id = String(callOf(await start(l1, w.session)).id);
    await incoming(w.partner);
    await signal(l1, id, "offer", { type: "offer", sdp: "v=0 s5" });
    const count = (table: string, column: string) => withSession(service, async (sql) =>
      (await sql.query<{ n: number }>(`select count(*)::int as n from public.${table} where ${column} = $1`, [id])).rows[0]!.n);
    expect(await count("call_sessions", "id")).toBe(1);
    expect(await count("call_signals", "call_id")).toBe(1);
    expect(await count("call_events", "call_id")).toBeGreaterThan(0);

    await withSession(service, (sql) => sql.query(`delete from auth.users where id = $1`, [l1]));

    expect(await count("call_sessions", "id")).toBe(0);
    expect(await count("call_signals", "call_id")).toBe(0);
    expect(await count("call_events", "call_id")).toBe(0);
  }, BOOT_MS);
});

describe("S5 #17, #60-68, #74, #28, #108 — a whole call, measured", () => {
  it("no call table has a phone-shaped column", async () => {
    const cols = await withSession(service, async (sql) => (await sql.query<{ t: string; c: string }>(
      `select table_name as t, column_name as c from information_schema.columns
        where table_schema = 'public'
          and table_name in ('call_sessions','call_signals','call_events','call_settings','partner_call_preferences')`)).rows);
    expect(cols.length).toBeGreaterThan(20);
    expect(cols.filter((r) => /phone|mobile|msisdn|e164|contact/i.test(r.c))).toEqual([]);
  }, BOOT_MS);

  it("a whole call changes no table outside the call feature, carries no phone number, and cannot be revived", async () => {
    const w = await arrangeWorld("whole");
    const [l1] = w.learners;
    const CALL_TABLES = new Set(["call_sessions", "call_signals", "call_events", "call_settings", "partner_call_preferences"]);
    const counts = () => withSession(service, async (sql) => {
      const { rows: tables } = await sql.query<{ name: string }>(
        `select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relkind = 'r' order by 1`);
      const out: Record<string, number> = {};
      for (const { name } of tables) {
        out[name] = (await sql.query<{ n: number }>(`select count(*)::int as n from public.${name}`)).rows[0]!.n;
      }
      return out;
    });

    const before = await counts();
    const answers: Outcome[] = [];
    const keep = (o: Outcome) => { answers.push(o); return o; };
    const id = String(callOf(keep(await start(l1, w.session))).id);
    keep(await incoming(w.partner));
    keep(await signal(l1, id, "offer", { type: "offer", sdp: "v=0 s5" }));
    keep(await respond(w.partner, id, "accept"));
    keep(await poll(w.partner, id));
    keep(await signal(w.partner, id, "answer", { type: "answer", sdp: "v=0 s5" }));
    keep(await connected(l1, id));
    keep(await poll(l1, id));
    const ended = keep(await end(l1, id));
    expect(detail(ended)).toBe("ok:ended");
    keep(await targets(l1, w.session));
    keep(await targets(w.partner, w.session));
    const after = await counts();

    const changed = Object.keys({ ...before, ...after })
      .filter((t) => before[t] !== after[t] && !CALL_TABLES.has(t))
      .map((t) => `${t}: ${before[t]} -> ${after[t]}`);
    expect(changed, "a call must touch nothing but the call tables").toEqual([]);

    // Neither person's phone number is in any answer either of them got.
    const text = JSON.stringify(answers);
    for (const phone of Object.values(w.phones)) expect(text).not.toContain(phone.slice(-10));
    expect(text).not.toMatch(/"phone[A-Za-z]*"\s*:/);

    // The signalling (SDP/ICE carry IP addresses) went with the call.
    const signals = await withSession(service, async (sql) =>
      (await sql.query<{ n: number }>(`select count(*)::int as n from public.call_signals where call_id = $1`, [id])).rows[0]!.n);
    expect(signals).toBe(0);

    // A late accept, "connected" report or answer cannot revive it, and adds no transition.
    const events = async () => ((await poll(l1, id)).ok ? ((await poll(l1, id)) as { ok: true; data: Json }).data.events as unknown[] : []).length;
    const eventsBefore = await events();
    expect(detail(await respond(w.partner, id, "accept"))).toBe("ok:ended");
    expect(detail(await connected(w.partner, id))).toBe("ok:ended");
    expect(detail(await signal(w.partner, id, "answer", { type: "answer", sdp: "v=0 late" }))).toBe("CONFLICT:call_over");
    expect(await events()).toBe(eventsBefore);
  }, BOOT_MS);
});
