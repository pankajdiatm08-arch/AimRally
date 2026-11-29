/**
 * In-app voice calls (migration 229) — the domain types.
 *
 * Kept here rather than in `src/lib/db/types.ts` on purpose: the owner asked
 * that this feature live in its own files and change nothing shared. The
 * repository maps the RPCs' JSON onto these, and nothing outside the calls
 * feature imports them.
 */

export const CALL_STATUSES = [
  "requested", "ringing", "accepted", "connected",
  "ended", "missed", "declined", "failed", "expired",
] as const;
export type CallStatus = (typeof CALL_STATUSES)[number];

/** A call somebody can still be on, or still be rung by. */
export const LIVE_STATUSES: readonly CallStatus[] = ["requested", "ringing", "accepted", "connected"];
export const TERMINAL_STATUSES: readonly CallStatus[] = ["ended", "missed", "declined", "failed", "expired"];

export const CALL_END_REASONS = [
  "hangup", "cancelled", "declined", "missed", "expired", "connect_failed",
  "connect_timeout", "connection_lost", "max_duration", "lost", "switched_off", "ineligible",
] as const;
export type CallEndReason = (typeof CALL_END_REASONS)[number];

/** The reasons a client may give when it ends a call. The rest are the server's. */
export const CLIENT_END_REASONS = ["hangup", "connect_failed", "max_duration", "switched_off", "lost"] as const;
export type ClientEndReason = (typeof CLIENT_END_REASONS)[number];

export type CallSide = "learner" | "partner";
export type CallRole = "caller" | "callee";

export const SIGNAL_KINDS = ["offer", "answer", "ice", "hangup"] as const;
export type CallSignalKind = (typeof SIGNAL_KINDS)[number];

/**
 * Why a call cannot be placed, in words the server is willing to say to the
 * person asking. Anything about somebody ELSE collapses to `not_eligible` or
 * `unavailable` in Postgres before it gets here.
 */
export type CallRefusal =
  | "not_signed_in"
  | "feature_off"
  | "not_eligible"
  | "class_closed"
  | "class_window_closed"
  | "seat_not_confirmed"
  | "seat_refunded"
  | "learner_suspended"
  | "caller_suspended"
  | "partner_calls_off"
  | "unavailable"
  | "busy"
  | "daily_limit"
  | "pair_limit"
  /** 240: the CALLEE's hour is full, across every caller — accounts cannot multiply the per-pair limit. */
  | "callee_limit";

/** One participant's view of a call. The other person is a display name and nothing more. */
export type CallView = {
  id: string;
  sessionId: string;
  sessionTitle: string;
  status: CallStatus;
  myRole: CallRole;
  mySide: CallSide;
  otherName: string | null;
  createdAt: string;
  ringExpiresAt: string;
  answeredAt: string | null;
  connectedAt: string | null;
  endedAt: string | null;
  endReason: CallEndReason | null;
  endedByMe: boolean | null;
  durationSeconds: number | null;
  maxCallSeconds: number;
  /** The database clock when this view was read — the client's timer corrects skew against it. */
  serverNow: string;
};

export type CallSignal = {
  id: number;
  kind: CallSignalKind;
  payload: Record<string, unknown>;
  createdAt: string;
};

export type CallEvent = {
  from: CallStatus | null;
  to: CallStatus;
  reason: string | null;
  byMe: boolean;
  at: string;
};

export type CallPoll = {
  call: CallView;
  signals: CallSignal[];
  events: CallEvent[];
  /** Whether calls are still switched on for this person. A connected call is wound down when it flips off. */
  featureOn: boolean;
};

export type CallTarget = {
  userId: string;
  name: string | null;
  side: CallSide;
  /** The class's own partner, as opposed to an accepted co-teacher. */
  lead: boolean;
  callable: boolean;
  reason: CallRefusal | null;
};

export type CallTargets = {
  enabled: boolean;
  side: CallSide | null;
  eligible: boolean;
  reason: CallRefusal | null;
  /** Partner side only: their own switch. */
  partnerAllowsCalls: boolean | null;
  targets: CallTarget[];
};

export type CallPreference = { isPartner: boolean; allowLearnerCalls: boolean };

/** RTCIceServer, restated so server code needs no DOM types. */
export type IceServer = { urls: string[]; username?: string; credential?: string };

/** What the start / incoming / respond routes hand the browser alongside the call. */
export type CallWithIce = { call: CallView; iceServers: IceServer[]; turnConfigured: boolean };
