/**
 * Late join windows and join requests.
 *
 * Every mutation is a security-definer RPC — same reasoning as
 * waitlist.ts. Admission has to be a single atomic check-then-insert in
 * the database: a read-then-write in TypeScript cannot stop two callers
 * from both seeing a free seat and both getting one.
 */
import type { SessionJoinWindowRow, SessionJoinRequestRow } from "../rows";
import type { SessionJoinWindow, SessionJoinRequest, JoinWindowMode } from "../types";
import { asRow, asRows, assertOk, DataError, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

const toWindow = (r: SessionJoinWindowRow): SessionJoinWindow => ({
  id: r.id,
  sessionId: r.session_id,
  mode: r.mode,
  opensAt: r.opens_at,
  closesAt: r.closes_at,
  createdBy: r.created_by,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const toRequest = (r: SessionJoinRequestRow): SessionJoinRequest => ({
  id: r.id,
  sessionId: r.session_id,
  learnerId: r.learner_id,
  status: r.status,
  requestedAt: r.requested_at,
  decidedAt: r.decided_at,
  decidedBy: r.decided_by,
  declineReason: r.decline_reason,
  createdAt: r.created_at,
});

export function joinWindowsRepo(client: ClientGetter) {
  return {
    async forSession(sessionId: string): Promise<SessionJoinWindow | null> {
      const sb = await client();
      const { data } = await sb
        .from("session_join_windows")
        .select("*")
        .eq("session_id", sessionId)
        .maybeSingle();
      const row = asRow<SessionJoinWindowRow>(data);
      return row ? toWindow(row) : null;
    },

    /** Upserts the one window a session may have. Re-reads so the return value is never a guess. */
    async set(input: {
      sessionId: string;
      mode: JoinWindowMode;
      opensAt?: string;
      closesAt?: string;
    }): Promise<SessionJoinWindow> {
      const sb = await client();
      const { error } = await sb.rpc("set_join_window", {
        p_session_id: input.sessionId,
        p_mode: input.mode,
        p_opens_at: input.opensAt ?? null,
        p_closes_at: input.closesAt ?? null,
      });
      assertOk(error);

      const { data } = await sb
        .from("session_join_windows")
        .select("*")
        .eq("session_id", input.sessionId)
        .maybeSingle();
      const row = asRow<SessionJoinWindowRow>(data);
      if (!row) throw new DataError("INTERNAL_ERROR", "join window vanished after creation");
      return toWindow(row);
    },

    async byId(requestId: string): Promise<SessionJoinRequest | null> {
      const sb = await client();
      const { data } = await sb
        .from("session_join_requests")
        .select("*")
        .eq("id", requestId)
        .maybeSingle();
      const row = asRow<SessionJoinRequestRow>(data);
      return row ? toRequest(row) : null;
    },

    async requestsForSession(sessionId: string): Promise<SessionJoinRequest[]> {
      const sb = await client();
      const { data } = await sb
        .from("session_join_requests")
        .select("*")
        .eq("session_id", sessionId)
        .order("requested_at", { ascending: false });
      return asRows<SessionJoinRequestRow>(data).map(toRequest);
    },

    /** The caller's own most recent request against this session, if any. */
    async mine(sessionId: string, learnerId: string): Promise<SessionJoinRequest | null> {
      const sb = await client();
      const { data } = await sb
        .from("session_join_requests")
        .select("*")
        .eq("session_id", sessionId)
        .eq("learner_id", learnerId)
        .order("requested_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      const row = asRow<SessionJoinRequestRow>(data);
      return row ? toRequest(row) : null;
    },

    /** Auto window: returns already admitted. Manual window: returns pending. */
    async submit(sessionId: string): Promise<{ id: string; status: string }> {
      const sb = await client();
      const { data, error } = await sb.rpc("submit_join_request", { p_session_id: sessionId });
      assertOk(error);
      const r = (data ?? {}) as { id?: string; status?: string };
      return { id: r.id ?? "", status: r.status ?? "pending" };
    },

    /** Mentor-only. Approval admits in the same call — no second learner action. */
    async decide(
      requestId: string,
      decision: "approve" | "decline",
      reason?: string
    ): Promise<{ id: string; status: string }> {
      const sb = await client();
      const { data, error } = await sb.rpc("decide_join_request", {
        p_request_id: requestId,
        p_decision: decision,
        p_reason: reason ?? null,
      });
      assertOk(error);
      const r = (data ?? {}) as { id?: string; status?: string };
      return { id: r.id ?? "", status: r.status ?? decision };
    },
  };
}

export type JoinWindowsRepo = ReturnType<typeof joinWindowsRepo>;
