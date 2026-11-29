/**
 * Mock mirrors of migration 229 — in-app voice calls.
 *
 * Kept out of `rpc.ts` so that file gains a block of `case` lines and
 * nothing else. The eligibility rule and the clock come from
 * `@/lib/calls/rules` and `@/lib/calls/stateMachine`, which restate the SQL
 * step for step; the refusal strings here are the SQL's own, character for
 * character, because `codeFromMessage` maps them to HTTP statuses by
 * substring and `errors.ts` reads the `in_app_call=` detail out of them.
 *
 * ⚠️  CALL STATE IS NOT A CSV TABLE, AND THAT IS DELIBERATE.
 *
 *     Every other mock table persists to `mock-data/` so separate Next module
 *     instances converge through the disk. Calls must converge too — the
 *     call is started by one route and polled by another — but writing them
 *     to `mock-data/` would litter the demo dataset with call rows, and the
 *     PGlite seeder would then restore stale calls (and their rate-limit
 *     counts) into a fresh database: exactly the `rate_limit_hits` trap
 *     `seedCsv.ts` documents. So the app's call state lives on `globalThis`,
 *     which every module instance in the process shares (the same reason the
 *     PGlite holder lives there), and is simply empty after a restart —
 *     correct for something as short-lived as a ringing call.
 *
 *     A test's `seededStore()` is ephemeral and gets its OWN state, keyed by
 *     the store instance, so tests cannot see each other's calls. That
 *     relies on MockStore's `ephemeral` constructor flag, read below.
 */
import { randomUUID } from "crypto";
import type { MockStore, Row } from "./store";
import {
  CALL_SETTINGS_DEFAULTS, MAX_SIGNAL_BYTES, durationSeconds, endOutcome, isLive, isTerminal, settle,
  type CallSettings,
} from "@/lib/calls/stateMachine";
import {
  classReason, isPartnerOf, learnerReason, pairReason, partnerReason, relationshipReason,
  type RelationshipFacts, type SessionFacts,
} from "@/lib/calls/rules";
import { CLIENT_END_REASONS, type CallEndReason, type CallStatus, type ClientEndReason } from "@/lib/calls/types";

type RpcResult = { data: unknown; error: { message: string } | null };
const ok = (data: unknown): RpcResult => ({ data, error: null });
const fail = (message: string): RpcResult => ({ data: null, error: { message } });

export type InAppCallMockHelpers = {
  /** The service-role client (no session, `serviceStore()`). */
  isService: boolean;
  /** `enableInAppCalls` for a person in a role — the same resolver the rest of the mock uses. */
  flagOn: (userId: string, role: "learner" | "mentor") => boolean;
  isAdmin: (userId: string) => boolean;
  /** Injected by tests that need the clock to move. */
  now?: () => number;
};

type CallRow = {
  id: string;
  session_id: string;
  caller_id: string;
  callee_id: string;
  learner_id: string;
  partner_id: string;
  status: CallStatus;
  created_at: number;
  ringing_at: number | null;
  ring_expires_at: number;
  answered_at: number | null;
  answer_device: string | null;
  connected_at: number | null;
  ended_at: number | null;
  ended_by: string | null;
  end_reason: CallEndReason | null;
  duration_seconds: number | null;
  max_call_seconds: number;
  caller_seen_at: number;
  callee_seen_at: number | null;
};

type SignalRow = {
  id: number; call_id: string; sender_id: string; kind: string;
  payload: Record<string, unknown>; created_at: number;
};

type EventRow = {
  id: number; call_id: string; actor_id: string | null;
  from_status: CallStatus | null; to_status: CallStatus; reason: string | null; created_at: number;
};

export type MockCallState = {
  calls: CallRow[];
  signals: SignalRow[];
  events: EventRow[];
  /** partner_call_preferences: user id -> allow_learner_calls. */
  prefs: Map<string, boolean>;
  nextSignalId: number;
  nextEventId: number;
  settings: CallSettings;
};

const GLOBAL_KEY = "__mentorpool_mock_in_app_calls__";
const perStore = new WeakMap<object, MockCallState>();

function freshState(): MockCallState {
  return {
    calls: [], signals: [], events: [], prefs: new Map(),
    nextSignalId: 1, nextEventId: 1, settings: { ...CALL_SETTINGS_DEFAULTS },
  };
}

/** The call state a store sees. Exported so tests can move the clock on a row or change a setting. */
export function mockCallState(store: MockStore): MockCallState {
  const ephemeral = (store as unknown as { ephemeral?: unknown }).ephemeral === true;
  if (ephemeral) {
    let state = perStore.get(store);
    if (!state) {
      state = freshState();
      perStore.set(store, state);
    }
    return state;
  }
  const holder = globalThis as unknown as Record<string, MockCallState | undefined>;
  return (holder[GLOBAL_KEY] ??= freshState());
}

const LIVE: readonly CallStatus[] = ["requested", "ringing", "accepted", "connected"];
const TERMINAL: readonly CallStatus[] = ["ended", "missed", "declined", "failed", "expired"];
const present = (v: unknown): boolean => v !== null && v !== undefined && v !== "";
const iso = (ms: number): string => new Date(ms).toISOString();
const isoOrNull = (ms: number | null): string | null => (ms === null ? null : iso(ms));
const maskName = (v: unknown): string | null => {
  if (!present(v)) return null;
  const name = String(v);
  return /[0-9]{6,}/.test(name) ? null : name;
};

/* ── the relationship, from the store's rows ─────────────────────────── */

function sessionFacts(store: MockStore, sessionId: string): SessionFacts | null {
  const s = store.rows("sessions").find((r) => r.id === sessionId);
  if (!s) return null;
  const chapterMinutes = store.rows("session_chapters")
    .filter((c) => c.session_id === sessionId)
    .reduce((sum, c) => sum + Number(c.duration_minutes ?? 0), 0);
  return {
    id: String(s.id),
    mentorId: String(s.mentor_id),
    status: String(s.status),
    scheduledAt: Date.parse(String(s.scheduled_at)),
    durationMinutes: Number(s.duration_minutes ?? 0),
    chapterMinutes,
    completedAt: present(s.completed_at) ? Date.parse(String(s.completed_at)) : null,
  };
}

function factsFor(store: MockStore, state: MockCallState, sessionId: string): RelationshipFacts {
  const covers = (order: Row, userId: string) =>
    order.learner_id === userId
    || store.rows("order_beneficiaries").some((b) => b.order_id === order.id && b.user_id === userId);
  return {
    session: sessionFacts(store, sessionId),
    isAcceptedCoMentor: (userId) => store.rows("session_co_mentors").some((r) =>
      r.session_id === sessionId && r.mentor_id === userId && present(r.accepted_at) && !present(r.declined_at)),
    seatStatus: (userId) => {
      const seat = store.rows("session_participants").find((r) => r.session_id === sessionId && r.user_id === userId);
      return seat ? String(seat.seat_status ?? "reserved") : null;
    },
    refundedWithoutLiveOrder: (userId) => {
      const orders = store.rows("payment_orders").filter((o) => o.session_id === sessionId && covers(o, userId));
      return orders.some((o) => o.status === "refunded" || o.status === "charged_back")
        && !orders.some((o) => o.status === "paid_held" || o.status === "released" || o.status === "partially_refunded");
    },
    hasActiveRole: (userId, role) => store.rows("role_memberships").some((r) =>
      r.user_id === userId && r.role === role && r.status === "active"),
    allowsCalls: (partnerId) => state.prefs.get(partnerId) === true,
    blocked: (a, b) => store.rows("user_blocks").some((r) =>
      (r.blocker_id === a && r.blocked_id === b) || (r.blocker_id === b && r.blocked_id === a)),
    // 240: an open or upheld report, either direction, keeps the pair apart.
    reported: (a, b) => store.rows("safety_reports").some((r) =>
      (r.status === "open" || r.status === "upheld")
      && ((r.reporter_id === a && r.reported_id === b) || (r.reporter_id === b && r.reported_id === a))),
  };
}

/* ── the call, and what a participant is shown ───────────────────────── */

function viewOf(store: MockStore, call: CallRow, viewer: string, now: number) {
  const session = store.rows("sessions").find((s) => s.id === call.session_id);
  const otherId = call.caller_id === viewer ? call.callee_id : call.caller_id;
  const other = store.rows("profiles").find((p) => p.id === otherId);
  return {
    id: call.id,
    sessionId: call.session_id,
    sessionTitle: String(session?.title ?? ""),
    status: call.status,
    myRole: call.caller_id === viewer ? "caller" : "callee",
    mySide: call.learner_id === viewer ? "learner" : "partner",
    otherName: maskName(other?.full_name),
    createdAt: iso(call.created_at),
    ringExpiresAt: iso(call.ring_expires_at),
    answeredAt: isoOrNull(call.answered_at),
    connectedAt: isoOrNull(call.connected_at),
    endedAt: isoOrNull(call.ended_at),
    endReason: call.end_reason,
    endedByMe: call.ended_by === null ? null : call.ended_by === viewer,
    durationSeconds: call.duration_seconds,
    maxCallSeconds: call.max_call_seconds,
    serverNow: iso(now),
  };
}

function addEvent(
  state: MockCallState, callId: string, actor: string | null,
  from: CallStatus | null, to: CallStatus, reason: string | null, now: number,
): void {
  state.events.push({
    id: state.nextEventId++, call_id: callId, actor_id: actor,
    from_status: from, to_status: to, reason, created_at: now,
  });
}

/** `in_app_call_finish`. */
function finish(
  state: MockCallState, call: CallRow, status: CallStatus, reason: CallEndReason,
  actor: string | null, at: number, now: number,
): void {
  if (isTerminal(call.status)) return;
  let endedAt = Math.max(at, call.created_at);
  let duration: number | null = null;
  if (call.connected_at !== null) {
    endedAt = Math.max(endedAt, call.connected_at);
    duration = durationSeconds(call.connected_at, endedAt, call.max_call_seconds);
  }
  const from = call.status;
  call.status = status;
  call.end_reason = reason;
  call.ended_at = endedAt;
  call.ended_by = actor;
  call.duration_seconds = duration;
  // SDP and ICE candidates carry IP addresses; they do not outlive the call.
  state.signals = state.signals.filter((s) => s.call_id !== call.id);
  addEvent(state, call.id, actor, from, status, reason, now);
}

/** `in_app_call_settle`. */
function settleCall(state: MockCallState, call: CallRow, now: number): CallStatus {
  const decision = settle({
    status: call.status,
    createdAt: call.created_at,
    ringExpiresAt: call.ring_expires_at,
    answeredAt: call.answered_at,
    connectedAt: call.connected_at,
    callerSeenAt: call.caller_seen_at,
    calleeSeenAt: call.callee_seen_at,
    maxCallSeconds: call.max_call_seconds,
  }, state.settings, now);
  if (decision) finish(state, call, decision.status, decision.endReason, null, decision.endedAt, now);
  return call.status;
}

function settleFor(state: MockCallState, userId: string, now: number): void {
  state.calls
    .filter((c) => (c.caller_id === userId || c.callee_id === userId) && LIVE.includes(c.status))
    .sort((a, b) => a.created_at - b.created_at)
    .slice(0, 20)
    .forEach((c) => settleCall(state, c, now));
}

function settleStale(state: MockCallState, limit: number, now: number): number {
  let settled = 0;
  state.calls
    .filter((c) => LIVE.includes(c.status))
    .sort((a, b) => a.created_at - b.created_at)
    .slice(0, Math.max(1, Math.min(limit, 1000)))
    .forEach((c) => {
      if (TERMINAL.includes(settleCall(state, c, now))) settled += 1;
    });
  return settled;
}

function touch(call: CallRow, userId: string, now: number): void {
  if (!LIVE.includes(call.status)) return;
  if (call.caller_id === userId) call.caller_seen_at = now;
  if (call.callee_id === userId) call.callee_seen_at = now;
}

const sideRole = (call: CallRow, userId: string): "learner" | "mentor" =>
  call.learner_id === userId ? "learner" : "mentor";

function participantCall(state: MockCallState, callId: unknown, uid: string): CallRow | null {
  const call = state.calls.find((c) => c.id === String(callId ?? ""));
  return call && (call.caller_id === uid || call.callee_id === uid) ? call : null;
}

const NOT_FOUND = "NOT_FOUND: in_app_call=no_such_call";

/* ── the RPCs ────────────────────────────────────────────────────────── */

function targets(store: MockStore, state: MockCallState, p: Record<string, unknown>, uid: string | null, h: InAppCallMockHelpers, now: number): RpcResult {
  const none = { partnerAllowsCalls: null, targets: [] as unknown[] };
  if (!uid) return ok({ enabled: false, side: null, eligible: false, reason: "not_signed_in", ...none });

  const sessionId = String(p.p_session_id ?? "");
  const f = factsFor(store, state, sessionId);
  let side: "partner" | "learner" | null = null;
  if (f.session && isPartnerOf(f, uid)) side = "partner";
  else if (f.session && f.seatStatus(uid) !== null) side = "learner";

  if (!h.flagOn(uid, side === "partner" ? "mentor" : "learner")) {
    return ok({ enabled: false, side, eligible: false, reason: "feature_off", ...none });
  }
  if (side === null) return ok({ enabled: true, side: null, eligible: false, reason: "not_eligible", ...none });

  const session = f.session!;
  let reason: string | null = classReason(f, state.settings, now);
  const items: Array<Record<string, unknown>> = [];
  const nameOf = (id: string) => store.rows("profiles").find((r) => r.id === id)?.full_name;
  const byName = (a: string, b: string) =>
    String(nameOf(a) ?? "￿").localeCompare(String(nameOf(b) ?? "￿")) || a.localeCompare(b);

  if (side === "learner") {
    reason = reason ?? learnerReason(f, uid);
    if (reason === null) {
      const coMentors = store.rows("session_co_mentors")
        .filter((r) => r.session_id === sessionId && present(r.accepted_at) && !present(r.declined_at)
          && r.mentor_id !== session.mentorId)
        .map((r) => String(r.mentor_id))
        .sort(byName);
      for (const [partnerId, lead] of [[session.mentorId, true] as const, ...coMentors.map((id) => [id, false] as const)]) {
        let pr: string | null = partnerReason(f, partnerId);
        if (pr !== null && pr !== "partner_calls_off") pr = "unavailable";
        else if (pr === null && (pairReason(f, uid, partnerId) !== null || !h.flagOn(partnerId, "mentor"))) pr = "unavailable";
        items.push({ userId: partnerId, name: maskName(nameOf(partnerId)), side: "partner", lead, callable: pr === null, reason: pr });
      }
    }
    return ok({
      enabled: true, side: "learner",
      eligible: reason === null && items.some((i) => i.callable === true),
      reason, partnerAllowsCalls: null, targets: items,
    });
  }

  const allow = state.prefs.get(uid) === true;
  const pr = partnerReason(f, uid);
  reason = reason ?? (pr === "partner_suspended" ? "caller_suspended" : pr);
  if (reason === null) {
    const learners = store.rows("session_participants")
      .filter((r) => r.session_id === sessionId && r.seat_status === "confirmed" && r.user_id !== uid)
      .map((r) => String(r.user_id))
      .sort(byName);
    for (const learnerId of learners) {
      if (learnerReason(f, learnerId) === null && pairReason(f, learnerId, uid) === null && h.flagOn(learnerId, "learner")) {
        items.push({ userId: learnerId, name: maskName(nameOf(learnerId)), side: "learner", lead: false, callable: true, reason: null });
      }
    }
  }
  return ok({
    enabled: true, side: "partner",
    eligible: reason === null && items.length > 0,
    reason, partnerAllowsCalls: allow, targets: items,
  });
}

function start(store: MockStore, state: MockCallState, p: Record<string, unknown>, uid: string | null, h: InAppCallMockHelpers, now: number): RpcResult {
  if (!uid) return fail("UNAUTHENTICATED");
  const sessionId = present(p.p_session_id) ? String(p.p_session_id) : null;
  if (!sessionId) return fail("VALIDATION_FAILED: in_app_call=session_required");
  const calleeParam = present(p.p_callee_id) ? String(p.p_callee_id) : null;

  const f = factsFor(store, state, sessionId);
  let side: "partner" | "learner";
  let learner: string | null;
  let partner: string | null;
  if (f.session && isPartnerOf(f, uid)) {
    side = "partner"; partner = uid; learner = calleeParam;
  } else {
    side = "learner"; learner = uid; partner = calleeParam ?? f.session?.mentorId ?? null;
  }
  const callee = side === "partner" ? learner : partner;

  if (!h.flagOn(uid, side === "partner" ? "mentor" : "learner")) return fail("FEATURE_DISABLED");
  if (!f.session || (side === "learner" && f.seatStatus(uid) === null)) return fail("FORBIDDEN: in_app_call=not_eligible");

  let r: string | null = classReason(f, state.settings, now);
  if (r) return fail(`FORBIDDEN: in_app_call=${r}`);
  if (side === "learner") {
    r = learnerReason(f, uid);
    if (r) return fail(`FORBIDDEN: in_app_call=${r}`);
    r = partnerReason(f, partner);
    if (r === "not_eligible") return fail("FORBIDDEN: in_app_call=not_eligible");
    if (r === "partner_calls_off") return fail("FORBIDDEN: in_app_call=partner_calls_off");
    if (r) return fail("FORBIDDEN: in_app_call=unavailable");
  } else {
    if (!callee) return fail("VALIDATION_FAILED: in_app_call=callee_required");
    r = partnerReason(f, uid);
    if (r === "partner_suspended") return fail("FORBIDDEN: in_app_call=caller_suspended");
    if (r) return fail(`FORBIDDEN: in_app_call=${r}`);
    if (learnerReason(f, learner) !== null) return fail("FORBIDDEN: in_app_call=not_eligible");
  }
  if (!learner || !partner || !callee || learner === partner) return fail("FORBIDDEN: in_app_call=not_eligible");
  if (pairReason(f, learner, partner) !== null) return fail("FORBIDDEN: in_app_call=unavailable");
  if (!h.flagOn(callee, side === "partner" ? "learner" : "mentor")) return fail("FORBIDDEN: in_app_call=unavailable");

  settleFor(state, uid, now);
  settleFor(state, callee, now);

  const pair = (c: CallRow) =>
    (c.caller_id === uid && c.callee_id === callee) || (c.caller_id === callee && c.callee_id === uid);
  const existing = state.calls
    .filter((c) => pair(c) && LIVE.includes(c.status))
    .sort((a, b) => b.created_at - a.created_at)[0];
  if (existing) {
    touch(existing, uid, now);
    return ok({ call: viewOf(store, existing, uid, now), existing: true });
  }

  if (state.calls.some((c) => LIVE.includes(c.status)
      && [uid, callee].some((id) => c.caller_id === id || c.callee_id === id))) {
    return fail("CONFLICT: in_app_call=busy");
  }
  const day = state.calls.filter((c) => c.caller_id === uid && c.created_at > now - 86_400_000).length;
  if (day >= state.settings.callerDailyLimit) return fail("RATE_LIMITED: in_app_call=daily_limit");
  const hour = state.calls.filter((c) => c.caller_id === uid && c.callee_id === callee && c.created_at > now - 3_600_000).length;
  if (hour >= state.settings.pairHourlyLimit) return fail("RATE_LIMITED: in_app_call=pair_limit");
  // 240: the callee's hour, across every caller — more accounts do not raise it.
  const calleeHour = state.calls.filter((c) => c.callee_id === callee && c.created_at > now - 3_600_000).length;
  if (calleeHour >= state.settings.calleeHourlyLimit) return fail("RATE_LIMITED: in_app_call=callee_limit");

  const call: CallRow = {
    id: randomUUID(), session_id: sessionId, caller_id: uid, callee_id: callee,
    learner_id: learner, partner_id: partner, status: "requested",
    created_at: now, ringing_at: null, ring_expires_at: now + state.settings.ringSeconds * 1000,
    answered_at: null, answer_device: null, connected_at: null, ended_at: null, ended_by: null,
    end_reason: null, duration_seconds: null, max_call_seconds: state.settings.maxCallSeconds,
    caller_seen_at: now, callee_seen_at: null,
  };
  state.calls.push(call);
  addEvent(state, call.id, uid, null, "requested", null, now);
  settleStale(state, 25, now);
  return ok({ call: viewOf(store, call, uid, now), existing: false });
}

function incoming(store: MockStore, state: MockCallState, uid: string | null, h: InAppCallMockHelpers, now: number): RpcResult {
  if (!uid) return fail("UNAUTHENTICATED");
  settleFor(state, uid, now);
  const call = state.calls
    .filter((c) => c.callee_id === uid && (c.status === "requested" || c.status === "ringing"))
    .sort((a, b) => b.created_at - a.created_at)[0];
  if (!call) return ok({ call: null });
  if (!h.flagOn(uid, sideRole(call, uid))) return ok({ call: null });
  const was = call.status;
  call.status = "ringing";
  call.ringing_at ??= now;
  call.callee_seen_at = now;
  if (was === "requested") addEvent(state, call.id, uid, "requested", "ringing", null, now);
  return ok({ call: viewOf(store, call, uid, now) });
}

function poll(store: MockStore, state: MockCallState, p: Record<string, unknown>, uid: string | null, h: InAppCallMockHelpers, now: number): RpcResult {
  if (!uid) return fail("UNAUTHENTICATED");
  const call = participantCall(state, p.p_call_id, uid);
  if (!call) return fail(NOT_FOUND);
  settleCall(state, call, now);
  touch(call, uid, now);
  const since = Number(p.p_since ?? 0) || 0;
  const signals = state.signals
    .filter((s) => s.call_id === call.id && s.sender_id !== uid && s.id > since)
    .sort((a, b) => a.id - b.id)
    .slice(0, 200)
    .map((s) => ({ id: s.id, kind: s.kind, payload: s.payload, createdAt: iso(s.created_at) }));
  const events = state.events
    .filter((e) => e.call_id === call.id)
    .sort((a, b) => a.id - b.id)
    .map((e) => ({ from: e.from_status, to: e.to_status, reason: e.reason, byMe: e.actor_id === uid, at: iso(e.created_at) }));
  return ok({ call: viewOf(store, call, uid, now), signals, events, featureOn: h.flagOn(uid, sideRole(call, uid)) });
}

function end(store: MockStore, state: MockCallState, p: Record<string, unknown>, uid: string | null, now: number): RpcResult {
  if (!uid) return fail("UNAUTHENTICATED");
  const reason = present(p.p_reason) ? String(p.p_reason).trim() || "hangup" : "hangup";
  if (!(CLIENT_END_REASONS as readonly string[]).includes(reason)) return fail("VALIDATION_FAILED: in_app_call=bad_end_reason");
  const call = participantCall(state, p.p_call_id, uid);
  if (!call) return fail(NOT_FOUND);
  settleCall(state, call, now);
  const outcome = endOutcome(call.status, call.caller_id === uid ? "caller" : "callee", reason as ClientEndReason);
  if (!outcome) return ok({ call: viewOf(store, call, uid, now), alreadyEnded: true });
  finish(state, call, outcome.status, outcome.endReason, uid, now, now);
  return ok({ call: viewOf(store, call, uid, now), alreadyEnded: false });
}

function signal(store: MockStore, state: MockCallState, p: Record<string, unknown>, uid: string | null, h: InAppCallMockHelpers, now: number): RpcResult {
  if (!uid) return fail("UNAUTHENTICATED");
  const kind = String(p.p_kind ?? "");
  if (!["offer", "answer", "ice", "hangup"].includes(kind)) return fail("VALIDATION_FAILED: in_app_call=bad_signal_kind");
  const call = participantCall(state, p.p_call_id, uid);
  if (!call) return fail(NOT_FOUND);

  if (kind === "hangup") {
    const ended = end(store, state, { p_call_id: call.id, p_reason: "hangup" }, uid, now);
    if (ended.error) return ended;
    return ok({ id: null, call: (ended.data as { call: unknown }).call });
  }

  if (!h.flagOn(uid, sideRole(call, uid))) return fail("FEATURE_DISABLED");
  const payload = p.p_payload;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return fail("VALIDATION_FAILED: in_app_call=bad_signal_payload");
  }
  if (Buffer.byteLength(JSON.stringify(payload), "utf8") > MAX_SIGNAL_BYTES) {
    return fail("VALIDATION_FAILED: in_app_call=signal_too_large");
  }
  const status = settleCall(state, call, now);
  if (!isLive(status)) return fail("CONFLICT: in_app_call=call_over");
  if (kind === "offer" && uid !== call.caller_id) return fail("FORBIDDEN: in_app_call=offer_from_callee");
  if (kind === "answer" && (uid !== call.callee_id || (status !== "accepted" && status !== "connected"))) {
    return fail("CONFLICT: in_app_call=answer_before_accept");
  }
  if (state.signals.filter((s) => s.call_id === call.id).length >= state.settings.maxSignalsPerCall) {
    return fail("RATE_LIMITED: in_app_call=signal_limit");
  }
  const row: SignalRow = {
    id: state.nextSignalId++, call_id: call.id, sender_id: uid, kind,
    payload: payload as Record<string, unknown>, created_at: now,
  };
  state.signals.push(row);
  touch(call, uid, now);
  return ok({ id: row.id });
}

function respond(store: MockStore, state: MockCallState, p: Record<string, unknown>, uid: string | null, h: InAppCallMockHelpers, now: number): RpcResult {
  if (!uid) return fail("UNAUTHENTICATED");
  const action = String(p.p_action ?? "");
  if (action !== "accept" && action !== "decline") return fail("VALIDATION_FAILED: in_app_call=bad_action");
  const device = present(p.p_device) ? String(p.p_device).trim() || "unspecified" : "unspecified";
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(device)) return fail("VALIDATION_FAILED: in_app_call=bad_device");
  const call = participantCall(state, p.p_call_id, uid);
  if (!call) return fail(NOT_FOUND);
  if (uid !== call.callee_id) return fail("FORBIDDEN: in_app_call=not_callee");

  const status = settleCall(state, call, now);
  const view = () => viewOf(store, call, uid, now);

  if (action === "decline") {
    if (status === "requested" || status === "ringing") finish(state, call, "declined", "declined", uid, now, now);
    return ok({ call: view(), claimed: false });
  }
  if (status === "accepted" || status === "connected") return ok({ call: view(), claimed: call.answer_device === device });
  if (status !== "requested" && status !== "ringing") return ok({ call: view(), claimed: false });

  if (!h.flagOn(uid, sideRole(call, uid))) {
    finish(state, call, "failed", "switched_off", uid, now, now);
    return ok({ call: view(), claimed: false });
  }
  const f = factsFor(store, state, call.session_id);
  if (relationshipReason(f, call.learner_id, call.partner_id, state.settings, now) !== null) {
    finish(state, call, "failed", "ineligible", uid, now, now);
    return ok({ call: view(), claimed: false });
  }
  call.status = "accepted";
  call.answered_at = now;
  call.answer_device = device;
  call.ringing_at ??= now;
  call.callee_seen_at = now;
  addEvent(state, call.id, uid, status, "accepted", null, now);
  return ok({ call: view(), claimed: true });
}

function connected(store: MockStore, state: MockCallState, p: Record<string, unknown>, uid: string | null, now: number): RpcResult {
  if (!uid) return fail("UNAUTHENTICATED");
  const call = participantCall(state, p.p_call_id, uid);
  if (!call) return fail(NOT_FOUND);
  if (settleCall(state, call, now) === "accepted") {
    call.status = "connected";
    call.connected_at = now;
    if (call.caller_id === uid) call.caller_seen_at = now;
    if (call.callee_id === uid) call.callee_seen_at = now;
    else call.callee_seen_at ??= now;
    addEvent(state, call.id, uid, "accepted", "connected", null, now);
  }
  return ok({ call: viewOf(store, call, uid, now) });
}

function setPreference(store: MockStore, state: MockCallState, p: Record<string, unknown>, uid: string | null, h: InAppCallMockHelpers): RpcResult {
  if (!uid) return fail("UNAUTHENTICATED");
  if (typeof p.p_allow !== "boolean") return fail("VALIDATION_FAILED: in_app_call=preference_required");
  if (!store.rows("role_memberships").some((r) => r.user_id === uid && r.role === "mentor" && r.status === "active")) {
    return fail("ROLE_NOT_HELD");
  }
  if (p.p_allow && !h.flagOn(uid, "mentor")) return fail("FEATURE_DISABLED");
  state.prefs.set(uid, p.p_allow);
  return ok({ isPartner: true, allowLearnerCalls: p.p_allow });
}

function myPreference(store: MockStore, state: MockCallState, uid: string | null): RpcResult {
  const isPartner = Boolean(uid) && store.rows("role_memberships")
    .some((r) => r.user_id === uid && r.role === "mentor" && r.status === "active");
  return ok({ isPartner, allowLearnerCalls: uid ? state.prefs.get(uid) === true : false });
}

function sweep(state: MockCallState, uid: string | null, h: InAppCallMockHelpers, now: number): RpcResult {
  // Granted to service_role only; a signed-in admin passes the body's check too.
  if (uid ? !h.isAdmin(uid) : !h.isService) return fail("FORBIDDEN");
  const settled = settleStale(state, 500, now);
  const before = state.signals.length;
  const over = new Set(state.calls.filter((c) => TERMINAL.includes(c.status)).map((c) => c.id));
  state.signals = state.signals.filter((s) => !over.has(s.call_id));
  return ok({ settled, purgedSignals: before - state.signals.length });
}

/** The names `rpc.ts` routes here. */
export const IN_APP_CALL_RPCS = [
  "in_app_call_targets", "start_in_app_call", "in_app_call_incoming", "poll_in_app_call",
  "post_in_app_call_signal", "respond_in_app_call", "mark_in_app_call_connected",
  "end_in_app_call", "set_partner_call_preference", "my_partner_call_preference",
  "sweep_in_app_calls",
] as const;

export function inAppCallsRpcMock(
  store: MockStore,
  name: string,
  params: Record<string, unknown>,
  uid: string | null,
  helpers: InAppCallMockHelpers,
): RpcResult {
  const state = mockCallState(store);
  const now = helpers.now?.() ?? Date.now();
  switch (name) {
    case "in_app_call_targets": return targets(store, state, params, uid, helpers, now);
    case "start_in_app_call": return start(store, state, params, uid, helpers, now);
    case "in_app_call_incoming": return incoming(store, state, uid, helpers, now);
    case "poll_in_app_call": return poll(store, state, params, uid, helpers, now);
    case "post_in_app_call_signal": return signal(store, state, params, uid, helpers, now);
    case "respond_in_app_call": return respond(store, state, params, uid, helpers, now);
    case "mark_in_app_call_connected": return connected(store, state, params, uid, now);
    case "end_in_app_call": return end(store, state, params, uid, now);
    case "set_partner_call_preference": return setPreference(store, state, params, uid, helpers);
    case "my_partner_call_preference": return myPreference(store, state, uid);
    case "sweep_in_app_calls": return sweep(state, uid, helpers, now);
    default: return fail(`Mock RPC "${name}" is not an in-app call function.`);
  }
}
