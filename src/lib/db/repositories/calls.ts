/**
 * In-app voice calls (migration 229).
 *
 * ⚠️  THERE IS NO `.from("call_…")` IN HERE, AND THAT IS STRUCTURAL. The five
 *     call tables carry SELECT-only policies for the two participants, and
 *     every write is a security-definer RPC that re-derives who the caller is
 *     from `auth.uid()` and the class. A direct write would be refused, and a
 *     direct `.update()` would silently match zero rows and report success.
 *
 * Kept in its own repository so nothing that already exists calls it — the
 * owner's rule for this feature is that it must not touch existing paths.
 */
import {
  CALL_END_REASONS, CALL_STATUSES,
  type CallEndReason, type CallEvent, type CallPoll, type CallPreference, type CallRefusal,
  type CallSide, type CallSignal, type CallSignalKind, type CallStatus, type CallTarget,
  type CallTargets, type CallView, type ClientEndReason,
} from "@/lib/calls/types";
import { assertOk, DataError, type Client } from "./support";

type ClientGetter = () => Promise<Client>;
type Json = Record<string, unknown>;

const str = (v: unknown): string => (v == null ? "" : String(v));
const nullableStr = (v: unknown): string | null => (v == null ? null : String(v));
const nullableNum = (v: unknown): number | null =>
  v == null || Number.isNaN(Number(v)) ? null : Number(v);
const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
const list = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);

function status(v: unknown): CallStatus {
  const s = String(v);
  if ((CALL_STATUSES as readonly string[]).includes(s)) return s as CallStatus;
  // An unknown status is a contract break between the driver and this file,
  // not something to paper over with a default that might read as "live".
  throw new DataError("INTERNAL_ERROR", `unknown call status: ${s}`);
}

function endReason(v: unknown): CallEndReason | null {
  if (v == null) return null;
  const s = String(v);
  return (CALL_END_REASONS as readonly string[]).includes(s) ? (s as CallEndReason) : null;
}

const side = (v: unknown): CallSide => (v === "partner" ? "partner" : "learner");

export function toCallView(raw: unknown): CallView {
  const r = obj(raw);
  if (!r.id) throw new DataError("NOT_FOUND", "no such call");
  return {
    id: str(r.id),
    sessionId: str(r.sessionId),
    sessionTitle: str(r.sessionTitle),
    status: status(r.status),
    myRole: r.myRole === "callee" ? "callee" : "caller",
    mySide: side(r.mySide),
    otherName: nullableStr(r.otherName),
    createdAt: str(r.createdAt),
    ringExpiresAt: str(r.ringExpiresAt),
    answeredAt: nullableStr(r.answeredAt),
    connectedAt: nullableStr(r.connectedAt),
    endedAt: nullableStr(r.endedAt),
    endReason: endReason(r.endReason),
    endedByMe: r.endedByMe == null ? null : r.endedByMe === true,
    durationSeconds: nullableNum(r.durationSeconds),
    maxCallSeconds: nullableNum(r.maxCallSeconds) ?? 900,
    serverNow: str(r.serverNow),
  };
}

function toSignal(raw: Json): CallSignal {
  return {
    id: Number(raw.id),
    kind: String(raw.kind) as CallSignalKind,
    payload: obj(raw.payload),
    createdAt: str(raw.createdAt),
  };
}

function toEvent(raw: Json): CallEvent {
  return {
    from: raw.from == null ? null : status(raw.from),
    to: status(raw.to),
    reason: nullableStr(raw.reason),
    byMe: raw.byMe === true,
    at: str(raw.at),
  };
}

function toTarget(raw: Json): CallTarget {
  return {
    userId: str(raw.userId),
    name: nullableStr(raw.name),
    side: side(raw.side),
    lead: raw.lead === true,
    callable: raw.callable === true,
    reason: (nullableStr(raw.reason) as CallRefusal | null),
  };
}

export function callsRepo(client: ClientGetter) {
  return {
    /** Who the signed-in person may call about this class. Takes no person id by design. */
    async targets(sessionId: string): Promise<CallTargets> {
      const sb = await client();
      const { data, error } = await sb.rpc("in_app_call_targets", { p_session_id: sessionId });
      assertOk(error);
      const r = obj(data);
      return {
        enabled: r.enabled === true,
        side: r.side === "partner" || r.side === "learner" ? r.side : null,
        eligible: r.eligible === true,
        reason: nullableStr(r.reason) as CallRefusal | null,
        partnerAllowsCalls: r.partnerAllowsCalls == null ? null : r.partnerAllowsCalls === true,
        targets: list(r.targets).map(toTarget),
      };
    },

    async start(sessionId: string, calleeId: string | null): Promise<{ call: CallView; existing: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("start_in_app_call", {
        p_session_id: sessionId,
        p_callee_id: calleeId,
      });
      assertOk(error);
      const r = obj(data);
      return { call: toCallView(r.call), existing: r.existing === true };
    },

    async incoming(): Promise<CallView | null> {
      const sb = await client();
      const { data, error } = await sb.rpc("in_app_call_incoming", {});
      assertOk(error);
      const r = obj(data);
      return r.call ? toCallView(r.call) : null;
    },

    async poll(callId: string, since: number): Promise<CallPoll> {
      const sb = await client();
      const { data, error } = await sb.rpc("poll_in_app_call", { p_call_id: callId, p_since: since });
      assertOk(error);
      const r = obj(data);
      return {
        call: toCallView(r.call),
        signals: list(r.signals).map(toSignal),
        events: list(r.events).map(toEvent),
        featureOn: r.featureOn === true,
      };
    },

    async signal(callId: string, kind: CallSignalKind, payload: Record<string, unknown>): Promise<{ id: number | null }> {
      const sb = await client();
      const { data, error } = await sb.rpc("post_in_app_call_signal", {
        p_call_id: callId,
        p_kind: kind,
        p_payload: payload,
      });
      assertOk(error);
      return { id: nullableNum(obj(data).id) };
    },

    async respond(callId: string, action: "accept" | "decline", device: string | null): Promise<{ call: CallView; claimed: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("respond_in_app_call", {
        p_call_id: callId,
        p_action: action,
        p_device: device,
      });
      assertOk(error);
      const r = obj(data);
      return { call: toCallView(r.call), claimed: r.claimed === true };
    },

    async markConnected(callId: string): Promise<CallView> {
      const sb = await client();
      const { data, error } = await sb.rpc("mark_in_app_call_connected", { p_call_id: callId });
      assertOk(error);
      return toCallView(obj(data).call);
    },

    async end(callId: string, reason: ClientEndReason): Promise<{ call: CallView; alreadyEnded: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("end_in_app_call", { p_call_id: callId, p_reason: reason });
      assertOk(error);
      const r = obj(data);
      return { call: toCallView(r.call), alreadyEnded: r.alreadyEnded === true };
    },

    async preference(): Promise<CallPreference> {
      const sb = await client();
      const { data, error } = await sb.rpc("my_partner_call_preference", {});
      assertOk(error);
      const r = obj(data);
      return { isPartner: r.isPartner === true, allowLearnerCalls: r.allowLearnerCalls === true };
    },

    async setPreference(allow: boolean): Promise<CallPreference> {
      const sb = await client();
      const { data, error } = await sb.rpc("set_partner_call_preference", { p_allow: allow });
      assertOk(error);
      const r = obj(data);
      return { isPartner: r.isPartner === true, allowLearnerCalls: r.allowLearnerCalls === true };
    },

    /** Service role only — the scheduled tidy-up. Never on a user's request path. */
    async sweep(): Promise<{ settled: number; purgedSignals: number }> {
      const sb = await client();
      const { data, error } = await sb.rpc("sweep_in_app_calls", {});
      assertOk(error);
      const r = obj(data);
      return { settled: Number(r.settled ?? 0), purgedSignals: Number(r.purgedSignals ?? 0) };
    },
  };
}

export type CallsRepo = ReturnType<typeof callsRepo>;
