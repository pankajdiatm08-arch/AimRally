/**
 * Rescheduling, cancellation and no-show detection.
 *
 * Every state change here is a security-definer RPC rather than a table
 * write, because each one has a rule that must hold whatever the caller
 * does — and because the state change and its log entry must be written
 * together or not at all. A session that moved with no record of why is how
 * a dispute becomes unanswerable.
 */
import type { SessionScheduleChangeRow } from "../rows";
import type {
  ReplacementCandidate, ReplacementSettlement, ScheduleChange, SessionAtRisk,
  SessionReconfirmation, StandbyOffer,
} from "../types";
import { asRows, assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

const toChange = (r: SessionScheduleChangeRow): ScheduleChange => ({
  id: r.id,
  sessionId: r.session_id,
  changedBy: r.changed_by,
  kind: r.kind,
  oldStartsAt: r.old_starts_at,
  newStartsAt: r.new_starts_at,
  reason: r.reason,
  noticeHours: Number(r.notice_hours),
  late: r.late === true,
  createdAt: r.created_at,
});

export function schedulingRepo(client: ClientGetter) {
  return {
    async history(sessionId: string): Promise<ScheduleChange[]> {
      const sb = await client();
      const { data } = await sb
        .from("session_schedule_changes")
        .select("*")
        .eq("session_id", sessionId)
        .order("created_at", { ascending: false });
      return asRows<SessionScheduleChangeRow>(data).map(toChange);
    },

    async reschedule(input: {
      sessionId: string;
      newStartsAt: string;
      reason: string;
    }): Promise<{ oldStartsAt: string; newStartsAt: string; noticeHours: number; late: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("reschedule_session", {
        p_session_id: input.sessionId,
        p_new_starts_at: input.newStartsAt,
        p_reason: input.reason,
      });
      assertOk(error);
      const r = (data ?? {}) as {
        old_starts_at?: string; new_starts_at?: string;
        notice_hours?: number; late?: boolean;
      };
      return {
        oldStartsAt: r.old_starts_at ?? "",
        newStartsAt: r.new_starts_at ?? input.newStartsAt,
        noticeHours: Number(r.notice_hours ?? 0),
        late: r.late === true,
      };
    },

    async cancel(sessionId: string, reason: string): Promise<{ abandonmentFlagged: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("cancel_session", {
        p_session_id: sessionId, p_reason: reason,
      });
      assertOk(error);
      return {
        abandonmentFlagged: ((data ?? {}) as { abandonment_flagged?: boolean })
          .abandonment_flagged === true,
      };
    },

    /**
     * Edit the owner's own words (migration 144). Presentation only — the
     * subject and price are terms a learner agreed to and go through
     * `updateTerms` below, which is staff-only.
     */
    async updateDetails(
      sessionId: string, title: string, description: string | null,
    ): Promise<{ title: string }> {
      const sb = await client();
      const { data, error } = await sb.rpc("update_session_details", {
        p_session_id: sessionId, p_title: title, p_description: description,
      });
      assertOk(error);
      return { title: String(((data ?? {}) as { title?: string }).title ?? title) };
    },

    /**
     * Staff-only change of subject or price, refused once a seat is paid.
     * `reason` is required by the function, not by politeness — the audit row
     * has to say why somebody's class was repriced.
     */
    async updateTerms(input: {
      sessionId: string;
      vertical: string | null;
      pricePaise: number | null;
      reason: string;
    }): Promise<{ seatsAffected: number }> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_update_session_terms", {
        p_session_id: input.sessionId,
        p_vertical: input.vertical,
        p_price_paise: input.pricePaise,
        p_reason: input.reason,
      });
      assertOk(error);
      return {
        seatsAffected: Number(((data ?? {}) as { seats_affected?: number }).seats_affected ?? 0),
      };
    },

    /** One path for both reschedule and cancellation responses. */
    async respond(
      sessionId: string,
      response: "accepted" | "withdrawn"
    ): Promise<{ refundRequired: boolean; refundPaise: number }> {
      const sb = await client();
      const { data, error } = await sb.rpc("respond_to_schedule_change", {
        p_session_id: sessionId, p_response: response,
      });
      assertOk(error);
      const row = (data ?? {}) as { refund_required?: boolean; refund_paise?: number };
      return {
        refundRequired: row.refund_required === true,
        // The figure, so a withdrawal screen can say "₹999 is on its way
        // back" instead of "a refund may apply" (migration 127 Part B).
        refundPaise: Number(row.refund_paise ?? 0),
      };
    },

    // ── Reconfirmation ladder (migration 128) ─────────────────────────

    /** Rungs outstanding on one of the mentor's own upcoming classes. */
    async reconfirmations(sessionId: string): Promise<SessionReconfirmation[]> {
      const sb = await client();
      const { data, error } = await sb
        .from("session_reconfirmations")
        .select("stage, due_at, confirmed_at, at_risk_at")
        .eq("session_id", sessionId)
        .order("due_at", { ascending: true });
      assertOk(error);
      return asRows<{
        stage: string; due_at: string;
        confirmed_at: string | null; at_risk_at: string | null;
      }>(data).map((r) => ({
        stage: r.stage === "t2" ? "t2" : "t24",
        dueAt: r.due_at,
        confirmedAt: r.confirmed_at,
        atRiskAt: r.at_risk_at,
      }));
    },

    /**
     * The mentor says they are running it.
     *
     * No stage argument: pressing "yes I am running this" means every
     * outstanding rung. Making them press twice is how a session ends up
     * half-confirmed.
     */
    async confirmDelivery(sessionId: string): Promise<{ stagesConfirmed: number }> {
      const sb = await client();
      const { data, error } = await sb.rpc("confirm_session_delivery", {
        p_session_id: sessionId, p_stage: null,
      });
      assertOk(error);
      return {
        stagesConfirmed: Number(((data ?? {}) as { stages_confirmed?: number }).stages_confirmed ?? 0),
      };
    },

    /** Sweep-driven; the cron route notifies from this. */
    async sweepReconfirmations(): Promise<{ rungsOpened: number; markedAtRisk: number }> {
      const sb = await client();
      const { data, error } = await sb.rpc("sweep_session_reconfirmations", {});
      assertOk(error);
      const row = (data ?? {}) as { rungs_opened?: number; marked_at_risk?: number };
      return {
        rungsOpened: Number(row.rungs_opened ?? 0),
        markedAtRisk: Number(row.marked_at_risk ?? 0),
      };
    },

    async atRisk(): Promise<SessionAtRisk[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("sessions_at_risk", {});
      assertOk(error);
      return asRows<{
        session_id: string; title: string; mentor_id: string;
        mentor_name: string | null; scheduled_at: string; stage: string;
        due_at: string; at_risk_at: string; notified_at: string | null;
        seats_sold: number; amount_paise: number;
      }>(data).map((r) => ({
        sessionId: r.session_id, title: r.title, mentorId: r.mentor_id,
        mentorName: r.mentor_name, scheduledAt: r.scheduled_at,
        stage: r.stage === "t2" ? "t2" : "t24",
        dueAt: r.due_at, atRiskAt: r.at_risk_at, notifiedAt: r.notified_at,
        seatsSold: Number(r.seats_sold ?? 0),
        amountPaise: Number(r.amount_paise ?? 0),
      }));
    },

    async markNotified(sessionId: string, stage: "t24" | "t2"): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("mark_reconfirmation_notified", {
        p_session_id: sessionId, p_stage: stage,
      });
      assertOk(error);
    },

    // ── Replacement and standby (migration 130) ───────────────────────

    /** Who could take this class, most reliable first. Admin only. */
    async replacementCandidates(sessionId: string): Promise<ReplacementCandidate[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("replacement_candidates", { p_session_id: sessionId });
      assertOk(error);
      return asRows<{
        user_id: string; full_name: string | null; verified_title: string | null;
        note: string | null; min_notice_hours: number;
        delivered: number; ghosted: number; reliability_bps: number;
      }>(data).map((r) => ({
        userId: r.user_id, fullName: r.full_name, verifiedTitle: r.verified_title,
        note: r.note, minNoticeHours: Number(r.min_notice_hours ?? 0),
        delivered: Number(r.delivered ?? 0), ghosted: Number(r.ghosted ?? 0),
        reliabilityBps: Number(r.reliability_bps ?? 10000),
      }));
    },

    async openReplacement(sessionId: string, reason: string, hours = 24): Promise<{ replacementId: string }> {
      const sb = await client();
      const { data, error } = await sb.rpc("open_replacement", {
        p_session_id: sessionId, p_reason: reason, p_hours: hours,
      });
      assertOk(error);
      return { replacementId: String(((data ?? {}) as { replacement_id?: string }).replacement_id ?? "") };
    },

    async proposeReplacement(sessionId: string, mentorId: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("propose_replacement", {
        p_session_id: sessionId, p_mentor_id: mentorId,
      });
      assertOk(error);
    },

    /** The proposed partner says yes. Does NOT hand the class over yet. */
    async acceptReplacement(sessionId: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("accept_replacement", { p_session_id: sessionId });
      assertOk(error);
    },

    /** A learner answers for themselves. Declining refunds the undelivered part. */
    async respondToReplacement(
      sessionId: string, response: "accepted" | "declined"
    ): Promise<{ refundPaise: number }> {
      const sb = await client();
      const { data, error } = await sb.rpc("respond_to_replacement", {
        p_session_id: sessionId, p_response: response,
      });
      assertOk(error);
      return { refundPaise: Number(((data ?? {}) as { refund_paise?: number }).refund_paise ?? 0) };
    },

    /** Hand over, or give up and refund. Sweep-driven; also safe to call. */
    async settleReplacement(sessionId: string): Promise<ReplacementSettlement> {
      const sb = await client();
      const { data, error } = await sb.rpc("settle_replacement", { p_session_id: sessionId });
      assertOk(error);
      const row = (data ?? {}) as {
        settled?: boolean; outcome?: string; reason?: string;
        learners_staying?: number; orders_refunded?: number;
      };
      return {
        settled: row.settled === true,
        outcome: (row.outcome as ReplacementSettlement["outcome"]) ?? null,
        reason: row.reason ?? null,
        learnersStaying: Number(row.learners_staying ?? 0),
        ordersRefunded: Number(row.orders_refunded ?? 0),
      };
    },

    /** A partner's own standby offers, per track. */
    async standbyOffers(): Promise<StandbyOffer[]> {
      const sb = await client();
      const { data, error } = await sb
        .from("mentor_standby")
        .select("vertical_key, min_notice_hours, active, note")
        .order("vertical_key", { ascending: true });
      assertOk(error);
      return asRows<{
        vertical_key: string; min_notice_hours: number;
        active: boolean; note: string | null;
      }>(data).map((r) => ({
        verticalKey: r.vertical_key,
        minNoticeHours: Number(r.min_notice_hours ?? 0),
        active: r.active === true,
        note: r.note,
      }));
    },

    async markMentorJoined(sessionId: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("mark_mentor_joined", { p_session_id: sessionId });
      assertOk(error);
    },

    /**
     * Sweep-driven. Never called from a page request.
     *
     * ⚠️  `ordersRefunded` must be carried all the way out to the sweep
     *     response. This function MOVES MONEY — migration 027 has it call
     *     `auto_refund_session` for every session it marks as not held.
     *     Dropping the count here would leave refunds happening with no
     *     operator-visible evidence, which is unreconcilable: you cannot
     *     tell "nothing needed refunding" from "the refund path broke".
     */
    async detectOutcomes(
      graceMinutes: number
    ): Promise<{ mentorNoShow: number; notHeld: number; ordersRefunded: number }> {
      const sb = await client();
      const { data, error } = await sb.rpc("detect_session_outcomes", {
        p_grace_minutes: graceMinutes,
      });
      assertOk(error);
      const r = (data ?? {}) as {
        mentor_no_show?: number;
        not_held?: number;
        orders_refunded?: number;
      };
      return {
        mentorNoShow: r.mentor_no_show ?? 0,
        notHeld: r.not_held ?? 0,
        ordersRefunded: r.orders_refunded ?? 0,
      };
    },

    async contestNoShow(sessionId: string, explanation: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("contest_no_show", {
        p_session_id: sessionId, p_explanation: explanation,
      });
      assertOk(error);
    },
  };
}

export type SchedulingRepo = ReturnType<typeof schedulingRepo>;
