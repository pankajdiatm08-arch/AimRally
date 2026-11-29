/**
 * The in-app call state machine, as pure functions.
 *
 * ⚠️  POSTGRES IS THE AUTHORITY; THIS IS ITS TWIN. Migration 229 decides every
 *     transition. This file restates the same rules so that (a) the mock
 *     driver behaves the same way offline and (b) the UI can name what it is
 *     looking at. `stateMachine.test.ts` pins the rules and the pglite test
 *     pins Postgres to the same outcomes — if one changes, both must.
 */
import {
  LIVE_STATUSES, TERMINAL_STATUSES,
  type CallEndReason, type CallRole, type CallStatus, type ClientEndReason,
} from "./types";

/** 229's `call_settings` defaults. Every SQL reader coalesces to these same numbers. */
export const CALL_SETTINGS_DEFAULTS = {
  ringSeconds: 45,
  connectTimeoutSeconds: 60,
  maxCallSeconds: 900,
  heartbeatTimeoutSeconds: 60,
  callerGoneSeconds: 25,
  eligibleDaysAfterClass: 7,
  callerDailyLimit: 30,
  pairHourlyLimit: 6,
  /** 240: calls one person may RECEIVE in an hour, from every caller together. */
  calleeHourlyLimit: 10,
  maxSignalsPerCall: 300,
} as const;

export type CallSettings = { [K in keyof typeof CALL_SETTINGS_DEFAULTS]: number };

/** The CHECK on `call_signals.payload`. */
export const MAX_SIGNAL_BYTES = 16_384;

/** A connected call is ended by the clock this long after its cap, so a client that is a little late still ends it itself. */
export const MAX_DURATION_GRACE_SECONDS = 30;

export function isLive(status: CallStatus): boolean {
  return LIVE_STATUSES.includes(status);
}

export function isTerminal(status: CallStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

/** Every move 229's functions can make. Terminal states go nowhere. */
export const TRANSITIONS: Readonly<Record<CallStatus, readonly CallStatus[]>> = {
  requested: ["ringing", "accepted", "ended", "declined", "failed", "expired"],
  ringing: ["accepted", "ended", "declined", "failed", "missed"],
  accepted: ["connected", "ended", "failed"],
  connected: ["ended"],
  ended: [],
  missed: [],
  declined: [],
  failed: [],
  expired: [],
};

export function canTransition(from: CallStatus, to: CallStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** What the clock acts on. Times are epoch milliseconds. */
export type SettleInput = {
  status: CallStatus;
  createdAt: number;
  ringExpiresAt: number;
  answeredAt: number | null;
  connectedAt: number | null;
  callerSeenAt: number;
  calleeSeenAt: number | null;
  maxCallSeconds: number;
};

export type Finish = { status: CallStatus; endReason: CallEndReason; endedAt: number };

/**
 * What the clock has decided about a live call at `now` — 229's
 * `in_app_call_settle`, branch for branch. `null` means nothing changes.
 */
export function settle(call: SettleInput, settings: CallSettings, now: number): Finish | null {
  if (!isLive(call.status)) return null;

  if (call.status === "requested" || call.status === "ringing") {
    if (now >= call.ringExpiresAt) {
      // Never reached an open app vs reached it and nobody answered.
      const status: CallStatus = call.status === "ringing" ? "missed" : "expired";
      return { status, endReason: status === "missed" ? "missed" : "expired", endedAt: call.ringExpiresAt };
    }
    if (call.callerSeenAt < now - settings.callerGoneSeconds * 1000) {
      return { status: "ended", endReason: "cancelled", endedAt: call.callerSeenAt };
    }
    return null;
  }

  if (call.status === "accepted") {
    const deadline = (call.answeredAt ?? call.createdAt) + settings.connectTimeoutSeconds * 1000;
    return now >= deadline ? { status: "failed", endReason: "connect_timeout", endedAt: deadline } : null;
  }

  // connected
  const connectedAt = call.connectedAt ?? call.answeredAt ?? call.createdAt;
  if (now >= connectedAt + (call.maxCallSeconds + MAX_DURATION_GRACE_SECONDS) * 1000) {
    return { status: "ended", endReason: "max_duration", endedAt: connectedAt + call.maxCallSeconds * 1000 };
  }
  const last = Math.min(call.callerSeenAt, call.calleeSeenAt ?? connectedAt);
  if (last < now - settings.heartbeatTimeoutSeconds * 1000) {
    return { status: "ended", endReason: "lost", endedAt: Math.max(last, connectedAt) };
  }
  return null;
}

/**
 * What one participant ending a call means in each state — 229's
 * `end_in_app_call`. `null` when the call is already over (a duplicate
 * hang-up is not an error).
 */
export function endOutcome(
  status: CallStatus,
  actor: CallRole,
  reason: ClientEndReason,
): { status: CallStatus; endReason: CallEndReason } | null {
  if (isTerminal(status)) return null;
  if (status === "requested" || status === "ringing") {
    return actor === "caller"
      ? { status: "ended", endReason: "cancelled" }
      : { status: "declined", endReason: "declined" };
  }
  if (status === "accepted") {
    return {
      status: reason === "connect_failed" || reason === "switched_off" ? "failed" : "ended",
      endReason: reason,
    };
  }
  return { status: "ended", endReason: reason === "connect_failed" ? "connection_lost" : reason };
}

/** Whole seconds on the call, never negative and never past the cap — 229's `in_app_call_finish`. */
export function durationSeconds(connectedAt: number | null, endedAt: number, maxCallSeconds: number): number | null {
  if (connectedAt === null) return null;
  return Math.min(maxCallSeconds, Math.max(0, Math.floor((endedAt - connectedAt) / 1000)));
}

/** `3:07`, or `1:02:03` past an hour (which the cap makes impossible, but the formatter should not lie). */
export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

/** The phase the call panel draws, from one participant's side. */
export type CallPhase = "calling" | "ringing" | "incoming" | "connecting" | "connected" | "over";

export function phaseOf(status: CallStatus, myRole: CallRole): CallPhase {
  if (isTerminal(status)) return "over";
  if (status === "connected") return "connected";
  if (status === "accepted") return "connecting";
  if (myRole === "callee") return "incoming";
  return status === "ringing" ? "ringing" : "calling";
}
