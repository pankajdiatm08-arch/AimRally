/**
 * Waitlist.
 *
 * Every mutation is a security-definer RPC, and that is load-bearing rather
 * than stylistic: the offer claim must be a single conditional statement in
 * the database. Two participants withdrawing at the same instant must not
 * produce two offers for one seat, and a read-then-write in TypeScript
 * cannot prevent that — only `update ... where no active offer exists`
 * plus the partial unique index can.
 */
import type { SessionWaitlistRow } from "../rows";
import type { WaitlistEntry } from "../types";
import { asRow, asRows, assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

const toEntry = (r: SessionWaitlistRow): WaitlistEntry => ({
  id: r.id,
  sessionId: r.session_id,
  userId: r.user_id,
  status: r.status,
  position: r.position,
  offeredAt: r.offered_at,
  offerExpiresAt: r.offer_expires_at,
  createdAt: r.created_at,
});

export function waitlistRepo(client: ClientGetter) {
  return {
    async forSession(sessionId: string): Promise<WaitlistEntry[]> {
      const sb = await client();
      const { data } = await sb
        .from("session_waitlist")
        .select("*")
        .eq("session_id", sessionId)
        .order("position");
      return asRows<SessionWaitlistRow>(data).map(toEntry);
    },

    async mine(sessionId: string, userId: string): Promise<WaitlistEntry | null> {
      const sb = await client();
      const { data } = await sb
        .from("session_waitlist")
        .select("*")
        .eq("session_id", sessionId)
        .eq("user_id", userId)
        .maybeSingle();
      const row = asRow<SessionWaitlistRow>(data);
      return row ? toEntry(row) : null;
    },

    /** Idempotent: joining twice keeps your position rather than demoting you. */
    async join(sessionId: string): Promise<{ position: number; status: string; created: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("join_waitlist", { p_session_id: sessionId });
      assertOk(error);
      const r = (data ?? {}) as { position?: number; status?: string; created?: boolean };
      return {
        position: r.position ?? 0,
        status: r.status ?? "waiting",
        created: r.created === true,
      };
    },

    /** Atomic claim on the seat. Returns `offered: false` when nobody waits. */
    async offerNext(sessionId: string, hours = 12): Promise<{
      offered: boolean; userId?: string; expiresAt?: string;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("offer_next_waitlist_seat", {
        p_session_id: sessionId, p_hours: hours,
      });
      assertOk(error);
      const r = (data ?? {}) as { offered?: boolean; user_id?: string; expires_at?: string };
      return { offered: r.offered === true, userId: r.user_id, expiresAt: r.expires_at };
    },

    async claim(sessionId: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("claim_waitlist_seat", { p_session_id: sessionId });
      assertOk(error);
    },

    /** Sweep-driven. An expired offer passes down and its holder goes last. */
    async expireOffers(): Promise<{ expired: number }> {
      const sb = await client();
      const { data, error } = await sb.rpc("expire_waitlist_offers", {});
      assertOk(error);
      return { expired: ((data ?? {}) as { expired?: number }).expired ?? 0 };
    },

    /**
     * 271. Live offers whose holder has not been told yet. Service-only:
     * a signed-in caller gets nothing. `entityId` is the offer's own key,
     * computed in Postgres, so a second offer to the same person after a
     * lapse is a new notification rather than a dedupe.
     */
    async pendingNotices(sessionId?: string): Promise<{
      sessionId: string; userId: string; entityId: string; sessionTitle: string; expiresAt: string;
    }[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("waitlist_offer_notices", { p_session_id: sessionId ?? null });
      assertOk(error);
      return asRows<{
        session_id: string; user_id: string; entity_id: string; session_title: string; offer_expires_at: string;
      }>(data).map((r) => ({
        sessionId: r.session_id,
        userId: r.user_id,
        entityId: r.entity_id,
        sessionTitle: r.session_title,
        expiresAt: r.offer_expires_at,
      }));
    },

    /** Closing happens by trigger when the class ends (271); this is the manual lever. */
    async closeForSession(sessionId: string): Promise<{ closed: number }> {
      const sb = await client();
      const { data, error } = await sb.rpc("close_waitlist_for_session", {
        p_session_id: sessionId,
      });
      assertOk(error);
      return { closed: ((data ?? {}) as { closed?: number }).closed ?? 0 };
    },
  };
}

export type WaitlistRepo = ReturnType<typeof waitlistRepo>;
