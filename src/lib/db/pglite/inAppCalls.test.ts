/**
 * ═══════════════════════════════════════════════════════════════════════
 *  229 — IN-APP CALLS, AGAINST REAL POSTGRES (and the mock, side by side)
 * ═══════════════════════════════════════════════════════════════════════
 *  Every rule the owner set for in-app calls, asserted on real rows with
 *  real RLS: who may ring whom (and every way of not being allowed to), the
 *  IDOR refusal, idempotent double taps, rate limits, expiry, the size cap,
 *  that a third person reads NOTHING, that nobody writes a call table
 *  directly, and that a call touches no recommendation, search, LeadOps or
 *  payment table.
 *
 *  ⚠️  THE FLAG IS TURNED ON FOR THESE PEOPLE ONLY. `rollout = 'listed'` plus
 *      a per-user override for each fixture person, restored in afterAll, so
 *      no other test file sharing this worker's database sees calls on.
 *
 *  ⚠️  EACH TEST BUILDS ITS OWN WORLD — a fresh partner, class and learners —
 *      so one test's live call can never make another's partner "busy".
 *
 *  The last block replays one world through the MOCK driver and asserts the
 *  two drivers give the same answer to the same sequence (mock parity).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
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

/** One RPC as one person, in its own transaction — exactly what the bridge does per request. */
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
const poll = (who: string, call: string, since = 0) =>
  rpc(as(who), "poll_in_app_call", [call, since], ["uuid", "bigint"]);
const respond = (who: string, call: string, action: string, device = "test-device-01") =>
  rpc(as(who), "respond_in_app_call", [call, action, device], ["uuid", "text", "text"]);
const end = (who: string, call: string, reason = "hangup") =>
  rpc(as(who), "end_in_app_call", [call, reason], ["uuid", "text"]);
const signal = (who: string, call: string, kind: string, payload: Json) =>
  rpc(as(who), "post_in_app_call_signal", [call, kind, JSON.stringify(payload)], ["uuid", "text", "jsonb"]);
const incoming = (who: string) => rpc(as(who), "in_app_call_incoming");
const targets = (who: string, session: string) => rpc(as(who), "in_app_call_targets", [session], ["uuid"]);

/** The `in_app_call=` detail of a refusal, or a status for a success. */
function detail(o: Outcome): string {
  if (o.ok) return `ok:${String(callOf(o).status ?? "")}`;
  const code = /^([A-Z_]+)/.exec(o.error)?.[1] ?? "ERROR";
  const reason = /in_app_call=([a-z_]+)/.exec(o.error)?.[1];
  return reason ? `${code}:${reason}` : code;
}

type World = {
  track: string;
  partner: string; learner: string; unpaid: string; refunded: string; withdrawn: string;
  suspended: string; blocked: string; stranger: string;
  session: string; cancelled: string; old: string;
};

async function uuids(sql: Q, n: number): Promise<string[]> {
  const { rows } = await sql.query<{ id: string }>(`select gen_random_uuid()::text as id from generate_series(1, $1::int)`, [n]);
  return rows.map((r) => r.id);
}

/**
 * A partner with one upcoming paid class, and one learner per way of being
 * (in)eligible. Every person gets an override so the flag is on for them.
 */
async function arrangeWorld(opts: { allowCalls?: boolean } = {}): Promise<World> {
  return withSession(service, async (sql) => {
    const { rows: tracks } = await sql.query<{ key: string }>(
      `select key from public.verticals where enabled and key <> 'general' order by key limit 1`,
    );
    const track = tracks[0]?.key;
    if (!track) throw new Error("no enabled track to hang a class from");

    const [partner, learner, unpaid, refunded, withdrawn, suspended, blocked, stranger, session, cancelled, old] =
      (await uuids(sql, 11)) as [string, string, string, string, string, string, string, string, string, string, string];
    const people: Array<[string, string]> = [
      [partner, "Calls Partner"], [learner, "Calls Learner"], [unpaid, "Calls Unpaid"],
      [refunded, "Calls Refunded"], [withdrawn, "Calls Withdrawn"], [suspended, "Calls Suspended"],
      [blocked, "Calls Blocked"], [stranger, "Calls Stranger"],
    ];
    for (const [id, name] of people) {
      await sql.query(
        `insert into auth.users (id, email, raw_user_meta_data)
         values ($1::uuid, $2::text, jsonb_build_object('full_name', $3::text))`,
        [id, `${id}@calls.test`, name],
      );
      await sql.query(
        `insert into public.role_memberships (user_id, role, status) values ($1, 'learner', 'active')
         on conflict (user_id, role) do update set status = 'active'`,
        [id],
      );
    }
    await sql.query(
      `insert into public.role_memberships (user_id, role, status) values ($1, 'mentor', 'active')
       on conflict (user_id, role) do update set status = 'active'`,
      [partner],
    );
    await sql.query(`insert into public.mentor_profiles (user_id, verified_title) values ($1, '229 test qualifier')`, [partner]);
    await sql.query(
      `insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class)
       values ($1, $2, '229 test qualifier', 'document')`,
      [partner, track],
    );
    await sql.query(
      `insert into public.sessions
         (id, mentor_id, title, vertical_key, price_paise, mode, language,
          scheduled_at, duration_minutes, timezone, floor_learners, capacity, status, completed_at)
       values ($1, $4, '229 test class', $5, 10000, 'audio', 'en', now() + interval '3 days', 60, 'Asia/Kolkata', 1, 20, 'scheduled', null),
              ($2, $4, '229 test cancelled class', $5, 10000, 'audio', 'en', now() + interval '6 days', 60, 'Asia/Kolkata', 1, 20, 'cancelled', null),
              ($3, $4, '229 test old class', $5, 10000, 'audio', 'en', now() - interval '20 days', 60, 'Asia/Kolkata', 1, 20, 'completed', now() - interval '20 days')`,
      [session, cancelled, old, partner, track],
    );
    await sql.query(
      `insert into public.session_participants (session_id, user_id, seat_status) values
         ($1, $2, 'confirmed'), ($1, $3, 'reserved'), ($1, $4, 'confirmed'), ($1, $5, 'released'),
         ($1, $6, 'confirmed'), ($1, $7, 'confirmed'),
         ($8, $2, 'confirmed'), ($9, $2, 'confirmed')`,
      [session, learner, unpaid, refunded, withdrawn, suspended, blocked, cancelled, old],
    );
    await sql.query(
      `insert into public.payment_orders
         (session_id, learner_id, payer_user_id, mentor_id, amount_paise, platform_fee_paise,
          mentor_amount_paise, status, refunded_paise)
       values ($1, $2, $2, $3, 10000, 0, 10000, 'refunded', 10000)`,
      [session, refunded, partner],
    );
    await sql.query(`update public.role_memberships set status = 'suspended' where user_id = $1 and role = 'learner'`, [suspended]);
    // After the seat: a block refuses enrolment, so it has to come second.
    await sql.query(`insert into public.user_blocks (blocker_id, blocked_id, reason) values ($1, $2, '229 test')`, [blocked, partner]);
    if (opts.allowCalls !== false) {
      await sql.query(`insert into public.partner_call_preferences (user_id, allow_learner_calls) values ($1, true)`, [partner]);
    }
    for (const [id] of people) {
      await sql.query(
        `insert into public.feature_flag_user_overrides (flag_key, user_id, enabled, reason, updated_by)
         values ($1, $2, true, '229 test', $3) on conflict (flag_key, user_id) do update set enabled = true`,
        [FLAG, id, partner],
      );
    }
    return { track, partner, learner, unpaid, refunded, withdrawn, suspended, blocked, stranger, session, cancelled, old };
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

describe("229 — who may call whom", () => {
  it("a confirmed learner rings the class's partner; the partner's open app moves it to ringing", async () => {
    const w = await arrangeWorld();
    const started = await start(w.learner, w.session);
    expect(detail(started)).toBe("ok:requested");
    expect(callOf(started).myRole).toBe("caller");
    expect(callOf(started).otherName).toBe("Calls Partner");

    const rung = await incoming(w.partner);
    expect(detail(rung)).toBe("ok:ringing");
    expect(callOf(rung).id).toBe(callOf(started).id);
    expect(callOf(rung).myRole).toBe("callee");
  }, BOOT_MS);

  it("a double tap returns the SAME call — one row, `existing: true`", async () => {
    const w = await arrangeWorld();
    const first = await start(w.learner, w.session);
    const second = await start(w.learner, w.session, w.partner);
    expect(callOf(second).id).toBe(callOf(first).id);
    expect(second.ok && second.data.existing).toBe(true);
    const n = await withSession(service, async (sql) =>
      (await sql.query<{ n: number }>(`select count(*)::int as n from public.call_sessions where session_id = $1`, [w.session])).rows[0]!.n);
    expect(n).toBe(1);
  }, BOOT_MS);

  it("IDOR: a target that is not derived from the class relationship is refused, either direction", async () => {
    const w = await arrangeWorld();
    // A learner naming somebody who is not this class's partner.
    expect(detail(await start(w.learner, w.session, w.stranger))).toBe("FORBIDDEN:not_eligible");
    // ...or a random id that is nobody at all — the same answer.
    expect(detail(await start(w.learner, w.session, "7d0a3f0e-0000-4000-8000-000000000229"))).toBe("FORBIDDEN:not_eligible");
    // A partner naming somebody with no seat, or an unpaid one.
    expect(detail(await start(w.partner, w.session, w.stranger))).toBe("FORBIDDEN:not_eligible");
    expect(detail(await start(w.partner, w.session, w.unpaid))).toBe("FORBIDDEN:not_eligible");
    // The partner may ring a confirmed learner.
    expect(detail(await start(w.partner, w.session, w.learner))).toBe("ok:requested");
  }, BOOT_MS);

  it("unpaid, refunded, withdrawn and suspended learners are refused, each with its own reason", async () => {
    const w = await arrangeWorld();
    expect(detail(await start(w.unpaid, w.session))).toBe("FORBIDDEN:seat_not_confirmed");
    expect(detail(await start(w.refunded, w.session))).toBe("FORBIDDEN:seat_refunded");
    expect(detail(await start(w.withdrawn, w.session))).toBe("FORBIDDEN:seat_not_confirmed");
    expect(detail(await start(w.suspended, w.session))).toBe("FORBIDDEN:learner_suspended");
    expect(detail(await start(w.blocked, w.session))).toBe("FORBIDDEN:unavailable");
  }, BOOT_MS);

  it("an unrelated signed-in person learns nothing — not even whether the class exists", async () => {
    const w = await arrangeWorld();
    expect(detail(await start(w.stranger, w.session, w.partner))).toBe("FORBIDDEN:not_eligible");
    expect(detail(await start(w.stranger, "7d0a3f0e-0000-4000-8000-00000000c1a5"))).toBe("FORBIDDEN:not_eligible");
    const t = await targets(w.stranger, w.session);
    expect(t.ok && t.data.side).toBeNull();
    expect(t.ok && t.data.eligible).toBe(false);
    expect(t.ok && (t.data.targets as unknown[]).length).toBe(0);
  }, BOOT_MS);

  it("a class that was cancelled, or ended more than seven days ago, is closed to calls", async () => {
    const w = await arrangeWorld();
    expect(detail(await start(w.learner, w.cancelled))).toBe("FORBIDDEN:class_closed");
    expect(detail(await start(w.learner, w.old))).toBe("FORBIDDEN:class_window_closed");
  }, BOOT_MS);

  it("the partner's switch is OFF by default, and a learner is told so", async () => {
    const w = await arrangeWorld({ allowCalls: false });
    expect(detail(await start(w.learner, w.session))).toBe("FORBIDDEN:partner_calls_off");
    expect(detail(await start(w.partner, w.session, w.learner))).toBe("FORBIDDEN:partner_calls_off");
    // Only a partner may flip it.
    expect(detail(await rpc(as(w.learner), "set_partner_call_preference", [true], ["boolean"]))).toBe("ROLE_NOT_HELD");
    expect((await rpc(as(w.partner), "set_partner_call_preference", [true], ["boolean"])).ok).toBe(true);
    expect(detail(await start(w.learner, w.session))).toBe("ok:requested");
  }, BOOT_MS);

  it("targets list only the people the database allows — the partner sees confirmed, unrefunded, unblocked learners", async () => {
    const w = await arrangeWorld();
    const p = await targets(w.partner, w.session);
    expect(p.ok && p.data.side).toBe("partner");
    const ids = ((p.ok ? p.data.targets : []) as Json[]).map((t) => t.userId);
    expect(ids).toEqual([w.learner]);
    const l = await targets(w.learner, w.session);
    expect(l.ok && l.data.eligible).toBe(true);
    expect(((l.ok ? l.data.targets : []) as Json[]).map((t) => t.userId)).toEqual([w.partner]);
    const u = await targets(w.unpaid, w.session);
    expect(u.ok && u.data.eligible).toBe(false);
    expect(u.ok && u.data.reason).toBe("seat_not_confirmed");
  }, BOOT_MS);
});

describe("229 — the call itself", () => {
  it("requested → ringing → accepted → connected → ended, with a duration; a duplicate hang-up is harmless", async () => {
    const w = await arrangeWorld();
    const id = String(callOf(await start(w.learner, w.session)).id);
    await incoming(w.partner);
    expect((await signal(w.learner, id, "offer", { type: "offer", sdp: "v=0 test" })).ok).toBe(true);
    const accepted = await respond(w.partner, id, "accept", "tab-alpha-0001");
    expect(detail(accepted)).toBe("ok:accepted");
    expect(accepted.ok && accepted.data.claimed).toBe(true);
    // A second tab of the same person is told it was answered elsewhere.
    const other = await respond(w.partner, id, "accept", "tab-bravo-0002");
    expect(other.ok && other.data.claimed).toBe(false);

    const seen = await poll(w.partner, id, 0);
    expect(((seen.ok ? seen.data.signals : []) as Json[]).map((s) => s.kind)).toEqual(["offer"]);
    expect((await signal(w.partner, id, "answer", { type: "answer", sdp: "v=0 test" })).ok).toBe(true);
    expect(detail(await rpc(as(w.learner), "mark_in_app_call_connected", [id], ["uuid"]))).toBe("ok:connected");

    const ended = await end(w.learner, id);
    expect(detail(ended)).toBe("ok:ended");
    expect(typeof callOf(ended).durationSeconds).toBe("number");
    const again = await end(w.partner, id);
    expect(again.ok && again.data.alreadyEnded).toBe(true);

    const after = await poll(w.learner, id, 0);
    const events = (after.ok ? after.data.events : []) as Json[];
    expect(events.map((e) => e.to)).toEqual(["requested", "ringing", "accepted", "connected", "ended"]);
    const signals = await withSession(service, async (sql) =>
      (await sql.query<{ n: number }>(`select count(*)::int as n from public.call_signals where call_id = $1`, [id])).rows[0]!.n);
    expect(signals, "SDP carries IP addresses; it must not outlive the call").toBe(0);
  }, BOOT_MS);

  it("unanswered calls expire: requested → expired, ringing → missed, accepted → failed, connected → ended at the cap", async () => {
    const w = await arrangeWorld();
    const age = (id: string, set: string) =>
      withSession(service, (sql) => sql.query(`update public.call_sessions set ${set} where id = $1`, [id]));

    // Nobody had the app open.
    const a = String(callOf(await start(w.learner, w.session)).id);
    await age(a, "ring_expires_at = now() - interval '1 second'");
    expect(detail(await poll(w.learner, a))).toBe("ok:expired");

    // The app was open and nobody answered.
    const b = String(callOf(await start(w.learner, w.session)).id);
    await incoming(w.partner);
    await age(b, "ring_expires_at = now() - interval '1 second'");
    expect(detail(await poll(w.learner, b))).toBe("ok:missed");

    // Answered, never connected.
    const c = String(callOf(await start(w.learner, w.session)).id);
    await respond(w.partner, c, "accept");
    await age(c, "answered_at = now() - interval '2 minutes'");
    expect(detail(await poll(w.learner, c))).toBe("ok:failed");

    // Connected past the 15-minute cap: ended, and the duration is the cap.
    const d = String(callOf(await start(w.learner, w.session)).id);
    await respond(w.partner, d, "accept");
    await rpc(as(w.partner), "mark_in_app_call_connected", [d], ["uuid"]);
    await age(d, "connected_at = now() - interval '20 minutes', answered_at = now() - interval '21 minutes', created_at = now() - interval '22 minutes'");
    const capped = await poll(w.learner, d);
    expect(detail(capped)).toBe("ok:ended");
    expect(callOf(capped).endReason).toBe("max_duration");
    expect(callOf(capped).durationSeconds).toBe(900);
  }, BOOT_MS);

  it("rate limits: per pair per hour, and per caller per day", async () => {
    const w = await arrangeWorld();
    // Six calls already this hour from this learner to this partner.
    await withSession(service, async (sql) => {
      for (let i = 0; i < 6; i++) {
        await sql.query(
          `insert into public.call_sessions
             (session_id, caller_id, callee_id, learner_id, partner_id, status, ring_expires_at,
              max_call_seconds, ended_at, end_reason, created_at)
           values ($1, $2, $3, $2, $3, 'ended', now(), 900, now(), 'cancelled', now() - interval '10 minutes')`,
          [w.session, w.learner, w.partner],
        );
      }
    });
    expect(detail(await start(w.learner, w.session))).toBe("RATE_LIMITED:pair_limit");

    // The partner calling the learner is a different direction, so a different pair budget.
    expect(detail(await start(w.partner, w.session, w.learner))).toBe("ok:requested");

    const v = await arrangeWorld();
    await withSession(service, async (sql) => {
      for (let i = 0; i < 30; i++) {
        await sql.query(
          `insert into public.call_sessions
             (session_id, caller_id, callee_id, learner_id, partner_id, status, ring_expires_at,
              max_call_seconds, ended_at, end_reason, created_at)
           values ($1, $2, $3, $2, $3, 'ended', now(), 900, now(), 'cancelled', now() - interval '3 hours')`,
          [v.session, v.learner, v.partner],
        );
      }
    });
    expect(detail(await start(v.learner, v.session))).toBe("RATE_LIMITED:daily_limit");
  }, BOOT_MS);

  it("signals are capped in size and refused to anybody but the two participants", async () => {
    const w = await arrangeWorld();
    const id = String(callOf(await start(w.learner, w.session)).id);
    expect(detail(await signal(w.learner, id, "ice", { candidate: "x".repeat(17_000) }))).toBe("VALIDATION_FAILED:signal_too_large");
    expect(detail(await signal(w.stranger, id, "ice", { candidate: "candidate:1" }))).toBe("NOT_FOUND:no_such_call");
    expect(detail(await signal(w.partner, id, "offer", { type: "offer", sdp: "v=0" }))).toBe("FORBIDDEN:offer_from_callee");
    expect(detail(await signal(w.partner, id, "answer", { type: "answer", sdp: "v=0" }))).toBe("CONFLICT:answer_before_accept");
  }, BOOT_MS);

  it("switching the flag off refuses NEW calls, while ending an existing one still works", async () => {
    const w = await arrangeWorld();
    const id = String(callOf(await start(w.learner, w.session)).id);
    await withSession(service, (sql) =>
      sql.query(`update public.feature_flag_user_overrides set enabled = false where flag_key = $1 and user_id = any($2::uuid[])`,
        [FLAG, [w.learner, w.partner]]));
    expect(detail(await start(w.learner, w.session))).toBe("FEATURE_DISABLED");
    expect(detail(await incoming(w.partner))).toBe("ok:");
    const polled = await poll(w.learner, id);
    expect(polled.ok && polled.data.featureOn).toBe(false);
    const ended = await end(w.learner, id);
    expect(detail(ended)).toBe("ok:ended");
    expect(callOf(ended).endReason).toBe("cancelled");
  }, BOOT_MS);
});

describe("229 — row level security: only the two participants, and nobody writes directly", () => {
  it("a third person reads no call, signal or event; a participant reads their own", async () => {
    const w = await arrangeWorld();
    const id = String(callOf(await start(w.learner, w.session)).id);
    await signal(w.learner, id, "offer", { type: "offer", sdp: "v=0" });

    const count = (who: SessionContext, table: string, column: string) =>
      withSession(who, async (sql) =>
        (await sql.query<{ n: number }>(`select count(*)::int as n from public.${table} where ${column} = $1`, [id])).rows[0]!.n);

    // Paired with the service-role count, so a zero below means RLS, not an empty table.
    expect(await count(service, "call_sessions", "id")).toBe(1);
    expect(await count(service, "call_signals", "call_id")).toBe(1);
    expect(await count(service, "call_events", "call_id")).toBeGreaterThan(0);

    expect(await count(as(w.stranger), "call_sessions", "id")).toBe(0);
    expect(await count(as(w.stranger), "call_signals", "call_id")).toBe(0);
    expect(await count(as(w.stranger), "call_events", "call_id")).toBe(0);
    expect(detail(await poll(w.stranger, id))).toBe("NOT_FOUND:no_such_call");
    expect(detail(await end(w.stranger, id))).toBe("NOT_FOUND:no_such_call");
    expect(detail(await respond(w.stranger, id, "accept"))).toBe("NOT_FOUND:no_such_call");

    expect(await count(as(w.learner), "call_sessions", "id")).toBe(1);
    expect(await count(as(w.partner), "call_signals", "call_id")).toBe(1);
  }, BOOT_MS);

  it("a participant cannot insert or update a call table directly — every write is an RPC", async () => {
    const w = await arrangeWorld();
    const id = String(callOf(await start(w.learner, w.session)).id);

    /** Savepoint, because a refusal aborts the surrounding transaction (25P02). */
    const refusal = (statement: string, params: unknown[]) =>
      withSession(as(w.learner), async (sql) => {
        await sql.query(`savepoint direct_write_229`);
        try {
          await sql.query(statement, params);
          await sql.query(`release savepoint direct_write_229`);
          return "NOT REFUSED";
        } catch (e) {
          await sql.query(`rollback to savepoint direct_write_229`);
          return String((e as Error).message);
        }
      });

    const insert = await refusal(
      `insert into public.call_sessions (session_id, caller_id, callee_id, learner_id, partner_id, ring_expires_at, max_call_seconds)
       values ($1, $2, $3, $2, $3, now(), 900)`,
      [w.session, w.learner, w.partner],
    );
    expect(insert).toMatch(/row-level security|permission denied/i);

    // An UPDATE with no UPDATE policy matches nothing and reports success —
    // so assert on the row, not on the absence of an error.
    await withSession(as(w.learner), (sql) =>
      sql.query(`update public.call_sessions set status = 'connected' where id = $1`, [id]));
    const status = await withSession(service, async (sql) =>
      (await sql.query<{ status: string }>(`select status from public.call_sessions where id = $1`, [id])).rows[0]!.status);
    expect(status).toBe("requested");

    const sig = await refusal(
      `insert into public.call_signals (call_id, sender_id, kind, payload) values ($1, $2, 'ice', '{}')`,
      [id, w.learner],
    );
    expect(sig).toMatch(/row-level security|permission denied/i);
  }, BOOT_MS);

  it("the migration revokes every function from anon and the helpers from authenticated, by name", () => {
    // The harness re-grants EXECUTE on everything after the chain, so the
    // live ACL here proves nothing; the migration asserts the real ACL
    // in-chain. This pins the statements that do it.
    const file = readFileSync(
      resolve(__dirname, "../../../../supabase/migrations/229_in_app_calls_keep_both_numbers_private.sql"), "utf8");
    expect(file).toContain("execute format('revoke all on function public.%s from public, anon, authenticated', sig);");
    expect(file).toMatch(/'call_flag_on_for\(uuid,text\)'/);
    expect(file).toMatch(/has_function_privilege\('anon', v_fn\.oid, 'execute'\)/);
  });
});

describe("229 — calls feed nothing else", () => {
  it("a whole call leaves recommendation, search, LeadOps and payment tables exactly as they were", async () => {
    const w = await arrangeWorld();
    const tables = [
      "product_events", "learner_search_signals", "recommendation_feedback", "recommendation_digest_items",
      "recommendation_digest_state", "recommendation_preferences", "payment_orders", "payment_events",
      "refunds", "audit_log",
    ];
    const counts = () => withSession(service, async (sql) => {
      const out: Record<string, number> = {};
      for (const t of tables) {
        const { rows } = await sql.query<{ n: number }>(`select count(*)::int as n from public.${t}`);
        out[t] = rows[0]!.n;
      }
      const { rows } = await sql.query<{ name: string }>(
        `select table_name as name from information_schema.tables
          where table_schema = 'public' and (table_name like 'lead%' or table_name like 'crm%')`,
      );
      for (const { name } of rows) {
        out[name] = (await sql.query<{ n: number }>(`select count(*)::int as n from public.${name}`)).rows[0]!.n;
      }
      return out;
    });

    const before = await counts();
    const id = String(callOf(await start(w.learner, w.session)).id);
    await incoming(w.partner);
    await signal(w.learner, id, "offer", { type: "offer", sdp: "v=0" });
    await respond(w.partner, id, "accept");
    await signal(w.partner, id, "answer", { type: "answer", sdp: "v=0" });
    await rpc(as(w.partner), "mark_in_app_call_connected", [id], ["uuid"]);
    await end(w.partner, id);
    const after = await counts();
    expect(after).toEqual(before);
  }, BOOT_MS);
});

describe("229 — the suite catches a broken rule (mutation check)", () => {
  it("dropping the confirmed-seat condition lets an unpaid learner call — and the test sees it", async () => {
    const w = await arrangeWorld();
    const verdict = await withSession(service, async (sql) => {
      await sql.query(`savepoint mutation_229`);
      try {
        // The owner of the function is the boot superuser; service_role cannot replace it.
        await sql.query(`reset role`);
        await sql.query(
          `create or replace function public.in_app_call_learner_reason(p_session_id uuid, p_learner uuid)
           returns text language sql stable security definer set search_path = public as $m$
             select case when exists (select 1 from public.session_participants sp
                                       where sp.session_id = p_session_id and sp.user_id = p_learner)
                         then null else 'not_eligible' end;
           $m$`,
        );
        await sql.query(`select set_config('request.jwt.claim.sub', $1, true)`, [w.unpaid]);
        const { rows } = await sql.query<{ r: Json }>(`select public.start_in_app_call($1::uuid, null) as r`, [w.session]);
        return String(obj(rows[0]?.r.call).status ?? "refused");
      } catch (e) {
        return `refused: ${(e as Error).message}`;
      } finally {
        await sql.query(`rollback to savepoint mutation_229`);
      }
    });
    // Mutated: the unpaid learner gets through. That is the defect the
    // unpaid assertion above exists to catch.
    expect(verdict).toBe("requested");
    // And with the real function restored, they are refused again.
    expect(detail(await start(w.unpaid, w.session))).toBe("FORBIDDEN:seat_not_confirmed");
  }, BOOT_MS);
});

/* ═══════════════════════════════════════════════════════════════════════
 *  MOCK PARITY — the same world, the same sequence, both drivers.
 * ═══════════════════════════════════════════════════════════════════════ */

type MockWorld = { store: ReturnType<typeof seededStore>; w: World };

function mockWorld(w: World): MockWorld {
  const store = seededStore();
  const now = Date.now();
  const iso = (ms: number) => new Date(ms).toISOString();
  const day = 86_400_000;
  const names: Record<string, string> = {
    [w.partner]: "Calls Partner", [w.learner]: "Calls Learner", [w.unpaid]: "Calls Unpaid",
    [w.refunded]: "Calls Refunded", [w.withdrawn]: "Calls Withdrawn", [w.suspended]: "Calls Suspended",
    [w.blocked]: "Calls Blocked", [w.stranger]: "Calls Stranger",
  };
  for (const [id, full_name] of Object.entries(names)) {
    store.rows("profiles").push({ id, full_name, email: `${id}@calls.test` });
    store.rows("role_memberships").push({ user_id: id, role: "learner", status: id === w.suspended ? "suspended" : "active" });
  }
  store.rows("role_memberships").push({ user_id: w.partner, role: "mentor", status: "active" });
  store.rows("sessions").push(
    { id: w.session, mentor_id: w.partner, title: "229 test class", status: "scheduled", scheduled_at: iso(now + 3 * day), duration_minutes: 60, completed_at: null, price_paise: 10000 },
    { id: w.cancelled, mentor_id: w.partner, title: "229 test cancelled class", status: "cancelled", scheduled_at: iso(now + 6 * day), duration_minutes: 60, completed_at: null, price_paise: 10000 },
    { id: w.old, mentor_id: w.partner, title: "229 test old class", status: "completed", scheduled_at: iso(now - 20 * day), duration_minutes: 60, completed_at: iso(now - 20 * day), price_paise: 10000 },
  );
  const seat = (session_id: string, user_id: string, seat_status: string) =>
    store.rows("session_participants").push({ session_id, user_id, seat_status });
  seat(w.session, w.learner, "confirmed"); seat(w.session, w.unpaid, "reserved");
  seat(w.session, w.refunded, "confirmed"); seat(w.session, w.withdrawn, "released");
  seat(w.session, w.suspended, "confirmed"); seat(w.session, w.blocked, "confirmed");
  seat(w.cancelled, w.learner, "confirmed"); seat(w.old, w.learner, "confirmed");
  store.rows("payment_orders").push({ id: "33333333-0000-4000-8000-000000000229", session_id: w.session, learner_id: w.refunded, status: "refunded" });
  store.rows("user_blocks").push({ blocker_id: w.blocked, blocked_id: w.partner });
  const flag = store.rows("feature_flags").find((f) => f.key === FLAG);
  if (!flag) throw new Error("enableInAppCalls is missing from the mock seed");
  Object.assign(flag, { rollout: "all", enabled: true, learner_enabled: true, mentor_enabled: true });
  mockCallState(store).prefs.set(w.partner, true);
  return { store, w };
}

async function mockRpc(m: MockWorld, uid: string | null, fn: string, params: Json): Promise<Outcome> {
  const res = await callRpc(m.store, fn, params, uid);
  return res.error ? { ok: false, error: res.error.message } : { ok: true, data: obj(res.data) };
}

describe("229 — the mock driver gives the same answers as Postgres", () => {
  it("replays one world through both drivers and compares every outcome", async () => {
    const w = await arrangeWorld();
    const m = mockWorld(w);

    type Step = { label: string; pg: () => Promise<Outcome>; mock: () => Promise<Outcome>; key?: (o: Outcome) => string };
    const startBoth = (who: string, session: string, callee: string | null = null) => ({
      pg: () => start(who, session, callee),
      mock: () => mockRpc(m, who, "start_in_app_call", { p_session_id: session, p_callee_id: callee }),
    });
    let pgCall = "";
    let mockCall = "";
    const remember = (o: Outcome, set: (id: string) => void) => {
      const id = callOf(o).id;
      if (typeof id === "string") set(id);
      return o;
    };
    const ids = (o: Outcome) => (((o.ok ? o.data.targets : []) as Json[]).map((t) => String(t.userId))).join(",");

    const steps: Step[] = [
      { label: "learner rings the partner", pg: async () => remember(await start(w.learner, w.session), (i) => { pgCall = i; }),
        mock: async () => remember(await mockRpc(m, w.learner, "start_in_app_call", { p_session_id: w.session, p_callee_id: null }), (i) => { mockCall = i; }) },
      { label: "double tap", ...startBoth(w.learner, w.session), key: (o) => `${detail(o)}:${o.ok ? String(o.data.existing) : ""}` },
      { label: "IDOR target", ...startBoth(w.learner, w.session, w.stranger) },
      { label: "unpaid", ...startBoth(w.unpaid, w.session) },
      { label: "refunded", ...startBoth(w.refunded, w.session) },
      { label: "withdrawn", ...startBoth(w.withdrawn, w.session) },
      { label: "suspended", ...startBoth(w.suspended, w.session) },
      { label: "blocked", ...startBoth(w.blocked, w.session) },
      { label: "stranger", ...startBoth(w.stranger, w.session, w.partner) },
      { label: "cancelled class", ...startBoth(w.learner, w.cancelled) },
      { label: "old class", ...startBoth(w.learner, w.old) },
      { label: "partner names an unpaid learner", ...startBoth(w.partner, w.session, w.unpaid) },
      { label: "partner's targets", pg: () => targets(w.partner, w.session),
        mock: () => mockRpc(m, w.partner, "in_app_call_targets", { p_session_id: w.session }), key: ids },
      { label: "learner's targets", pg: () => targets(w.learner, w.session),
        mock: () => mockRpc(m, w.learner, "in_app_call_targets", { p_session_id: w.session }), key: ids },
      { label: "partner's app picks it up", pg: () => incoming(w.partner),
        mock: () => mockRpc(m, w.partner, "in_app_call_incoming", {}) },
      { label: "stranger polls", pg: () => poll(w.stranger, pgCall),
        mock: () => mockRpc(m, w.stranger, "poll_in_app_call", { p_call_id: mockCall, p_since: 0 }) },
      { label: "oversized signal", pg: () => signal(w.learner, pgCall, "ice", { candidate: "x".repeat(17_000) }),
        mock: () => mockRpc(m, w.learner, "post_in_app_call_signal", { p_call_id: mockCall, p_kind: "ice", p_payload: { candidate: "x".repeat(17_000) } }) },
      { label: "answer before accept", pg: () => signal(w.partner, pgCall, "answer", { type: "answer", sdp: "v=0" }),
        mock: () => mockRpc(m, w.partner, "post_in_app_call_signal", { p_call_id: mockCall, p_kind: "answer", p_payload: { type: "answer", sdp: "v=0" } }) },
      { label: "partner accepts", pg: () => respond(w.partner, pgCall, "accept"),
        mock: () => mockRpc(m, w.partner, "respond_in_app_call", { p_call_id: mockCall, p_action: "accept", p_device: "test-device-01" }) },
      { label: "connected", pg: () => rpc(as(w.learner), "mark_in_app_call_connected", [pgCall], ["uuid"]),
        mock: () => mockRpc(m, w.learner, "mark_in_app_call_connected", { p_call_id: mockCall }) },
      { label: "learner hangs up", pg: () => end(w.learner, pgCall),
        mock: () => mockRpc(m, w.learner, "end_in_app_call", { p_call_id: mockCall, p_reason: "hangup" }) },
      { label: "duplicate hang-up", pg: () => end(w.partner, pgCall),
        mock: () => mockRpc(m, w.partner, "end_in_app_call", { p_call_id: mockCall, p_reason: "hangup" }),
        key: (o) => `${detail(o)}:${o.ok ? String(o.data.alreadyEnded) : ""}` },
      { label: "a learner cannot set the partner switch", pg: () => rpc(as(w.learner), "set_partner_call_preference", [true], ["boolean"]),
        mock: () => mockRpc(m, w.learner, "set_partner_call_preference", { p_allow: true }) },
    ];

    const mismatches: string[] = [];
    for (const step of steps) {
      const key = step.key ?? detail;
      const pg = key(await step.pg());
      const mock = key(await step.mock());
      if (pg !== mock) mismatches.push(`${step.label}: postgres=${pg} mock=${mock}`);
    }
    expect(mismatches).toEqual([]);
  }, BOOT_MS);
});
