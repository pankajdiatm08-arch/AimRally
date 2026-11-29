import { describe, expect, it } from "vitest";
import {
  CALL_SETTINGS_DEFAULTS, TRANSITIONS, canTransition, durationSeconds, endOutcome, formatDuration,
  isLive, isTerminal, phaseOf, settle, type SettleInput,
} from "./stateMachine";
import { COULD_NOT_CONNECT, endMessage, refusalMessage } from "./messages";
import {
  classEndsAt, classReason, learnerReason, pairReason, partnerReason, relationshipReason,
  type RelationshipFacts,
} from "./rules";
import { CALL_STATUSES, TERMINAL_STATUSES, type CallStatus } from "./types";

/**
 * The pure twin of migration 229's state machine and eligibility rule. The
 * pglite suite pins Postgres to the same outcomes and replays them through
 * the mock; this pins the TypeScript the mock and the UI are built on.
 */
const S = { ...CALL_SETTINGS_DEFAULTS };
const T0 = Date.parse("2026-10-03T10:00:00Z");
const sec = (n: number) => n * 1000;

const live = (over: Partial<SettleInput>): SettleInput => ({
  status: "requested",
  createdAt: T0,
  ringExpiresAt: T0 + sec(S.ringSeconds),
  answeredAt: null,
  connectedAt: null,
  callerSeenAt: T0,
  calleeSeenAt: null,
  maxCallSeconds: S.maxCallSeconds,
  ...over,
});

describe("the call state machine", () => {
  it("terminal states go nowhere, and every live state can end", () => {
    for (const status of TERMINAL_STATUSES) {
      expect(TRANSITIONS[status]).toEqual([]);
      expect(isTerminal(status)).toBe(true);
      expect(isLive(status)).toBe(false);
    }
    for (const status of ["requested", "ringing", "accepted", "connected"] as CallStatus[]) {
      expect(isLive(status)).toBe(true);
      expect(TRANSITIONS[status].some((to) => isTerminal(to))).toBe(true);
    }
    expect(Object.keys(TRANSITIONS).sort()).toEqual([...CALL_STATUSES].sort());
  });

  it("a call is never connected without being accepted first", () => {
    expect(canTransition("requested", "connected")).toBe(false);
    expect(canTransition("ringing", "connected")).toBe(false);
    expect(canTransition("accepted", "connected")).toBe(true);
    expect(canTransition("connected", "ringing")).toBe(false);
  });

  it("the ring window: requested -> expired (nobody had the app open), ringing -> missed", () => {
    const after = T0 + sec(S.ringSeconds);
    expect(settle(live({ status: "requested", callerSeenAt: after }), S, after)).toEqual(
      { status: "expired", endReason: "expired", endedAt: T0 + sec(S.ringSeconds) });
    expect(settle(live({ status: "ringing", callerSeenAt: after }), S, after)).toEqual(
      { status: "missed", endReason: "missed", endedAt: T0 + sec(S.ringSeconds) });
    expect(settle(live({ status: "ringing", callerSeenAt: after - 1 }), S, after - 1)).toBeNull();
  });

  it("a caller who stops polling mid-ring has cancelled", () => {
    const now = T0 + sec(S.callerGoneSeconds + 1);
    expect(settle(live({ status: "ringing" }), S, now)).toEqual({ status: "ended", endReason: "cancelled", endedAt: T0 });
  });

  it("accepted but never connected fails after the connect timeout", () => {
    const answeredAt = T0 + sec(10);
    const call = live({ status: "accepted", answeredAt });
    expect(settle(call, S, answeredAt + sec(S.connectTimeoutSeconds) - 1)).toBeNull();
    expect(settle(call, S, answeredAt + sec(S.connectTimeoutSeconds))).toEqual(
      { status: "failed", endReason: "connect_timeout", endedAt: answeredAt + sec(S.connectTimeoutSeconds) });
  });

  it("connected ends at the 15-minute cap (after a short grace) with the cap as its end", () => {
    const connectedAt = T0 + sec(5);
    const now = connectedAt + sec(S.maxCallSeconds + 31);
    const call = live({ status: "connected", answeredAt: T0, connectedAt, callerSeenAt: now, calleeSeenAt: now });
    expect(settle(call, S, now)).toEqual(
      { status: "ended", endReason: "max_duration", endedAt: connectedAt + sec(S.maxCallSeconds) });
  });

  it("connected ends as `lost` when one side stops polling", () => {
    const connectedAt = T0 + sec(5);
    const now = connectedAt + sec(200);
    const call = live({
      status: "connected", answeredAt: T0, connectedAt,
      callerSeenAt: now, calleeSeenAt: now - sec(S.heartbeatTimeoutSeconds + 1),
    });
    expect(settle(call, S, now)).toEqual({ status: "ended", endReason: "lost", endedAt: now - sec(S.heartbeatTimeoutSeconds + 1) });
  });

  it("ending: the caller cancels a ring, the callee declines it, a failed setup fails, a dropped call is lost", () => {
    expect(endOutcome("ringing", "caller", "hangup")).toEqual({ status: "ended", endReason: "cancelled" });
    expect(endOutcome("requested", "callee", "hangup")).toEqual({ status: "declined", endReason: "declined" });
    expect(endOutcome("accepted", "callee", "connect_failed")).toEqual({ status: "failed", endReason: "connect_failed" });
    expect(endOutcome("accepted", "caller", "hangup")).toEqual({ status: "ended", endReason: "hangup" });
    expect(endOutcome("connected", "caller", "connect_failed")).toEqual({ status: "ended", endReason: "connection_lost" });
    expect(endOutcome("connected", "callee", "max_duration")).toEqual({ status: "ended", endReason: "max_duration" });
    // A second hang-up is not an error.
    for (const status of TERMINAL_STATUSES) expect(endOutcome(status, "caller", "hangup")).toBeNull();
  });

  it("duration is whole seconds, never negative, never past the cap", () => {
    expect(durationSeconds(null, T0, 900)).toBeNull();
    expect(durationSeconds(T0, T0 + 1_999, 900)).toBe(1);
    expect(durationSeconds(T0, T0 - 5_000, 900)).toBe(0);
    expect(durationSeconds(T0, T0 + sec(5_000), 900)).toBe(900);
    expect(formatDuration(0)).toBe("0:00");
    expect(formatDuration(187)).toBe("3:07");
    expect(formatDuration(3723)).toBe("1:02:03");
  });

  it("names the phase from each side", () => {
    expect(phaseOf("requested", "caller")).toBe("calling");
    expect(phaseOf("ringing", "caller")).toBe("ringing");
    expect(phaseOf("ringing", "callee")).toBe("incoming");
    expect(phaseOf("accepted", "caller")).toBe("connecting");
    expect(phaseOf("connected", "callee")).toBe("connected");
    expect(phaseOf("missed", "caller")).toBe("over");
  });
});

describe("what people are told", () => {
  const ctx = { brandName: "BrandX", partner: "Learning Partner" };
  const over = (status: CallStatus, endReason: string | null, myRole: "caller" | "callee" = "caller") =>
    endMessage({ status, endReason: endReason as never, myRole, durationSeconds: 125, otherName: "Anita" }, ctx);

  it("a call that cannot connect says the owner's words, and points at the class Q&A", () => {
    expect(over("failed", "connect_failed").title).toBe(COULD_NOT_CONNECT);
    expect(over("failed", "connect_timeout").title).toBe(COULD_NOT_CONNECT);
    expect(COULD_NOT_CONNECT).toBe("Couldn't connect — try the class Q&A instead");
  });

  it("is honest that the other person must have the app open", () => {
    const expired = over("expired", "expired");
    expect(expired.title).toContain("BrandX");
    expect(expired.title).toContain("open");
    expect(expired.detail).toMatch(/nothing is sent to their phone/);
    expect(over("expired", "expired", "callee").title).toBe("Missed call");
  });

  it("shows the duration of a call that ended normally", () => {
    expect(over("ended", "hangup").title).toBe("Call ended (2:05)");
    expect(over("ended", "max_duration").detail).toMatch(/15 minutes/);
  });

  it("refusals name the person's own situation, and never the machinery", () => {
    for (const reason of ["not_eligible", "class_closed", "class_window_closed", "seat_not_confirmed", "seat_refunded",
      "learner_suspended", "partner_calls_off", "unavailable", "busy", "daily_limit", "pair_limit", "callee_limit", "feature_off"]) {
      const text = refusalMessage(reason, ctx);
      expect(text).not.toMatch(/undefined|null|flag|rpc|database|in_app_call/i);
    }
    expect(refusalMessage("partner_calls_off", ctx, "learner")).toContain("Learning Partner");
    expect(refusalMessage("partner_calls_off", ctx, "partner")).toMatch(/Turn on/);
  });
});

describe("who may call whom (the mock's twin of 229)", () => {
  const facts = (over: Partial<RelationshipFacts> = {}): RelationshipFacts => ({
    session: {
      id: "s", mentorId: "p", status: "scheduled", scheduledAt: T0 + 86_400_000,
      durationMinutes: 60, chapterMinutes: 0, completedAt: null,
    },
    isAcceptedCoMentor: () => false,
    seatStatus: (u) => (u === "l" ? "confirmed" : null),
    refundedWithoutLiveOrder: () => false,
    hasActiveRole: () => true,
    allowsCalls: () => true,
    blocked: () => false,
    ...over,
  });

  it("an ordinary confirmed learner and the class's partner are eligible", () => {
    expect(relationshipReason(facts(), "l", "p", S, T0)).toBeNull();
  });

  it("refuses in 229's order: class, then learner, then partner, then the pair", () => {
    expect(classReason(facts({ session: null }), S, T0)).toBe("not_eligible");
    expect(classReason(facts({ session: { ...facts().session!, status: "mentor_no_show" } }), S, T0)).toBe("class_closed");
    expect(learnerReason(facts({ seatStatus: () => "reserved" }), "l")).toBe("seat_not_confirmed");
    expect(learnerReason(facts({ refundedWithoutLiveOrder: () => true }), "l")).toBe("seat_refunded");
    expect(learnerReason(facts({ hasActiveRole: (_u, r) => r !== "learner" }), "l")).toBe("learner_suspended");
    expect(partnerReason(facts(), "stranger")).toBe("not_eligible");
    expect(partnerReason(facts({ isAcceptedCoMentor: (u) => u === "co" }), "co")).toBeNull();
    expect(partnerReason(facts({ allowsCalls: () => false }), "p")).toBe("partner_calls_off");
    expect(pairReason(facts({ blocked: () => true }), "l", "p")).toBe("blocked");
    // 240: an open or upheld report keeps the pair apart too; a fixture
    // with no report source reads as "none".
    expect(pairReason(facts({ reported: () => true }), "l", "p")).toBe("reported");
    expect(pairReason(facts(), "l", "p")).toBeNull();
    expect(relationshipReason(facts({ seatStatus: () => "released", allowsCalls: () => false }), "l", "p", S, T0))
      .toBe("seat_not_confirmed");
  });

  it("a class stays callable for seven days after its LAST part ends — parts can outlast the duration", () => {
    const f = facts({ session: { ...facts().session!, scheduledAt: T0, durationMinutes: 60, chapterMinutes: 300 } });
    expect(classEndsAt(f.session!)).toBe(T0 + 300 * 60_000);
    const sevenDays = 7 * 86_400_000;
    expect(classReason(f, S, T0 + 300 * 60_000 + sevenDays)).toBeNull();
    expect(classReason(f, S, T0 + 300 * 60_000 + sevenDays + 1)).toBe("class_window_closed");
  });
});
