/**
 * Payer-not-learner, account recovery, mentor follows and learner
 * progress — the four Sprint 6 additions that hang off a person rather
 * than off money or a session.
 *
 * Three rules worth stating here because they are easy to break from a
 * call site:
 *
 *   · `beginPhoneRecovery` returns the SAME shape whether or not the
 *     account exists. Do not add a "not found" branch on top of it — that
 *     turns it into a phone-number-to-account oracle.
 *   · A refund goes to the PAYER, not to whoever asked. Enforced in
 *     `request_refund`; this repository never chooses a payee.
 *   · Follower counts are for the mentor and for admins. There is
 *     deliberately no public read: a low count reads as a verdict on
 *     someone who has simply just joined.
 */
import type { AccountRecoveryRow, PaymentRequestRow } from "../rows";
import type {
  DeletionState, LearnerProgress, PaymentRequest, PaymentRequestPreview,
  ProgressSession, RecoveryRequest, SeatFunding, SuggestedSession,
} from "../types";
import { asRow, asRows, assertOk, assertVerdict, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

const toRequest = (r: PaymentRequestRow): PaymentRequest => ({
  id: r.id,
  token: r.token,
  sessionId: r.session_id,
  requestedBy: r.requested_by,
  note: r.note,
  status: r.status,
  orderId: r.order_id,
  expiresAt: r.expires_at,
  createdAt: r.created_at,
  /**
   * 185. `claimed*` is somebody opening the payment sheet; `paid*` is the
   * gateway having captured. They were the same field, and that is how a
   * learner was told their relative had paid before any money moved — so
   * the two are carried separately all the way to the screen.
   */
  claimedBy: r.claimed_by ?? null,
  claimedAt: r.claimed_at ?? null,
  paidBy: r.paid_by ?? null,
  paidAt: r.paid_at ?? null,
});

/** snake_case → camelCase for the progress projection's session rows. */
function toProgressSession(r: Record<string, unknown>): ProgressSession {
  return {
    id: String(r.id),
    title: String(r.title),
    verticalKey: String(r.vertical_key),
    scheduledAt: String(r.scheduled_at),
    timezone: r.timezone == null ? undefined : String(r.timezone),
    status: r.status == null ? undefined : String(r.status),
    mentorId: String(r.mentor_id),
    mentorName: (r.mentor_name as string | null) ?? null,
    attended: r.attended == null ? undefined : r.attended === true,
    materials: r.materials == null ? undefined : Number(r.materials),
    milestonesDone: Number(r.milestones_done ?? 0),
    milestonesTotal: Number(r.milestones_total ?? 0),
    myRating: r.my_rating == null ? null : Number(r.my_rating),
  };
}

export function learnersRepo(client: ClientGetter) {
  return {
    // ── Seats and who paid for them ─────────────────────────────────────
    /** Buy one or more seats. The caller is the payer. */
    async createSeatOrder(
      sessionId: string,
      beneficiaries: string[]
    ): Promise<{ orderId: string; amountPaise: number; seats: number }> {
      const sb = await client();
      const { data, error } = await sb.rpc("create_seat_order", {
        p_session_id: sessionId,
        p_beneficiaries: beneficiaries,
      });
      assertOk(error);
      const r = (data ?? {}) as { order_id?: string; amount_paise?: number; seats?: number };
      return {
        orderId: r.order_id ?? "",
        amountPaise: r.amount_paise ?? 0,
        seats: r.seats ?? beneficiaries.length,
      };
    },

    async seatFunding(sessionId: string, userId: string): Promise<SeatFunding> {
      const sb = await client();
      const { data, error } = await sb.rpc("seat_paid_by", {
        p_session_id: sessionId, p_user_id: userId,
      });
      if (error) return { paid: false };
      const r = (data ?? {}) as { paid?: boolean; paid_by_self?: boolean; payer_name?: string };
      if (r.paid !== true) return { paid: false };
      if (r.paid_by_self === true) return { paid: true, paidBySelf: true };
      return { paid: true, paidBySelf: false, payerName: r.payer_name ?? "someone else" };
    },

    // ── "Ask someone else to pay" ───────────────────────────────────────
    async createPaymentRequest(sessionId: string, note?: string): Promise<{
      requestId: string; token: string; created: boolean;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("create_payment_request", {
        p_session_id: sessionId, p_note: note ?? null,
      });
      assertOk(error);
      const r = (data ?? {}) as { request_id?: string; token?: string; created?: boolean };
      return {
        requestId: r.request_id ?? "",
        token: r.token ?? "",
        created: r.created === true,
      };
    },

    /** Keyed on the token; the token is the capability. */
    async peekPaymentRequest(token: string): Promise<PaymentRequestPreview> {
      const sb = await client();
      const { data, error } = await sb.rpc("peek_payment_request", { p_token: token });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      return {
        sessionId: String(r.session_id ?? ""),
        title: String(r.title ?? ""),
        scheduledAt: String(r.scheduled_at ?? ""),
        timezone: String(r.timezone ?? "Asia/Kolkata"),
        durationMinutes: Number(r.duration_minutes ?? 60),
        pricePaise: Number(r.price_paise ?? 0),
        learnerName: String(r.learner_name ?? "a learner"),
        note: (r.note as string | null) ?? null,
        expiresAt: String(r.expires_at ?? ""),
      };
    },

    async claimPaymentRequest(token: string): Promise<{
      orderId: string; beneficiary: string; amountPaise: number;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("claim_payment_request", {
        p_token: token,
      });
      assertOk(error);
      const r = (data ?? {}) as { order_id?: string; beneficiary?: string; amount_paise?: number };
      return {
        orderId: r.order_id ?? "",
        beneficiary: r.beneficiary ?? "",
        amountPaise: r.amount_paise ?? 0,
      };
    },

    async cancelPaymentRequest(requestId: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("cancel_payment_request", { p_request_id: requestId });
      assertOk(error);
    },

    async myPaymentRequests(userId: string): Promise<PaymentRequest[]> {
      const sb = await client();
      const { data } = await sb
        .from("payment_requests")
        .select("*")
        .eq("requested_by", userId)
        .order("created_at", { ascending: false });
      return asRows<PaymentRequestRow>(data).map(toRequest);
    },

    // ── Account recovery ────────────────────────────────────────────────
    /**
     * ⚠️  Always resolves. Never throws "not found", never reports a rate
     *     limit — a caller must not be able to tell whether the number
     *     belongs to an account.
     */
    async beginPhoneRecovery(phone: string, codeHash: string): Promise<void> {
      const sb = await client();
      await sb.rpc("begin_phone_recovery", { p_phone: phone, p_code_hash: codeHash });
    },

    /**
     * Throws OTP_INCORRECT / OTP_EXPIRED / OTP_TOO_MANY_ATTEMPTS / OTP_NOT_FOUND.
     * Since 272 the first three arrive as a returned verdict (they write — an
     * attempt counted, a request expired), so `assertVerdict` throws them.
     */
    async completePhoneRecovery(phone: string, codeHash: string): Promise<{
      userId: string; requestId: string;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("complete_phone_recovery", {
        p_phone: phone, p_code_hash: codeHash,
      });
      assertOk(error);
      assertVerdict(data);
      const r = (data ?? {}) as { user_id?: string; request_id?: string };
      return { userId: r.user_id ?? "", requestId: r.request_id ?? "" };
    },

    async adminRecover(userId: string, newEmail: string, evidence: string): Promise<{
      requestId: string; newEmail: string;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_recover_account", {
        p_user_id: userId, p_new_email: newEmail, p_evidence: evidence,
      });
      assertOk(error);
      const r = (data ?? {}) as { request_id?: string; new_email?: string };
      return { requestId: r.request_id ?? "", newEmail: r.new_email ?? newEmail };
    },

    async markRecoveryCompleted(requestId: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("mark_recovery_completed", { p_request_id: requestId });
      assertOk(error);
    },

    /** The admin queue. Carries evidence and a destination email. */
    async recoveryRequests(): Promise<RecoveryRequest[]> {
      const sb = await client();
      const { data } = await sb
        .from("account_recovery_requests")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(50);
      return asRows<AccountRecoveryRow>(data).map((r) => ({
        id: r.id, userId: r.user_id, channel: r.channel, status: r.status,
        newEmail: r.new_email, evidence: r.evidence,
        expiresAt: r.expires_at, createdAt: r.created_at,
      }));
    },

    // ── Following a mentor ──────────────────────────────────────────────
    async follow(mentorId: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("follow_mentor", { p_mentor_id: mentorId });
      assertOk(error);
    },

    async unfollow(mentorId: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("unfollow_mentor", { p_mentor_id: mentorId });
      assertOk(error);
    },

    async following(userId: string): Promise<string[]> {
      const sb = await client();
      const { data } = await sb
        .from("mentor_follows").select("mentor_id").eq("follower_id", userId);
      return asRows<{ mentor_id: string }>(data).map((r) => r.mentor_id);
    },

    async isFollowing(userId: string, mentorId: string): Promise<boolean> {
      const sb = await client();
      const { data } = await sb
        .from("mentor_follows")
        .select("mentor_id")
        .eq("follower_id", userId)
        .eq("mentor_id", mentorId)
        .maybeSingle();
      return asRow<{ mentor_id: string }>(data) !== null;
    },

    /** Who to tell when this mentor publishes. Excludes blocks both ways. */
    async followersOf(mentorId: string): Promise<string[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("followers_of", { p_mentor_id: mentorId });
      if (error) return [];
      return Array.isArray(data) ? (data as string[]) : [];
    },

    async followerCount(mentorId: string): Promise<number> {
      const sb = await client();
      const { data, error } = await sb.rpc("follower_count", { p_mentor_id: mentorId });
      if (error) return 0;
      return Number(data ?? 0);
    },

    // ── Deletion with money in flight (G3) ──────────────────────────────
    /**
     * ALWAYS accepted. `status` says whether anything must settle first.
     * There is deliberately no "refused" outcome: DPDP gives a right to
     * erasure, not a right to erase an obligation, and saying "cannot
     * delete" conflates the two.
     */
    async requestDeletion(): Promise<DeletionState> {
      const sb = await client();
      const { data, error } = await sb.rpc("request_deletion", {});
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      return {
        requestId: String(r.request_id ?? ""),
        status: (r.status as DeletionState["status"]) ?? "queued",
        accepted: true,
        blockers: (r.blockers ?? []) as DeletionState["blockers"],
        earliestCompletion: (r.earliest_completion as string | null) ?? null,
      };
    },

    /** What is stopping erasure right now, in terms a person can read. */
    async deletionBlockers(userId: string): Promise<{
      blocked: boolean;
      blockers: DeletionState["blockers"];
      earliestCompletion: string | null;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("deletion_blockers", { p_user_id: userId });
      if (error) return { blocked: false, blockers: [], earliestCompletion: null };
      const r = (data ?? {}) as Record<string, unknown>;
      return {
        blocked: r.blocked === true,
        blockers: (r.blockers ?? []) as DeletionState["blockers"],
        earliestCompletion: (r.earliest_completion as string | null) ?? null,
      };
    },

    async processDeletionQueue(): Promise<{ ready: number; stillBlocked: number }> {
      const sb = await client();
      const { data, error } = await sb.rpc("process_deletion_queue", {});
      assertOk(error);
      const r = (data ?? {}) as { ready?: number; still_blocked?: number };
      return { ready: r.ready ?? 0, stillBlocked: r.still_blocked ?? 0 };
    },

    // ── Progress (F46) ──────────────────────────────────────────────────
    async progress(userId: string): Promise<LearnerProgress> {
      const sb = await client();
      const { data, error } = await sb.rpc("learner_progress", { p_user_id: userId });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      return {
        completed: ((r.completed ?? []) as Record<string, unknown>[]).map(toProgressSession),
        upcoming: ((r.upcoming ?? []) as Record<string, unknown>[]).map(toProgressSession),
        verticals: (r.verticals ?? []) as string[],
        attendedCount: Number(r.attended_count ?? 0),
      };
    },

    async suggestedNext(userId: string, limit = 6): Promise<SuggestedSession[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("suggested_next", {
        p_user_id: userId, p_limit: limit,
      });
      if (error) return [];
      return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
        id: String(r.id),
        title: String(r.title),
        verticalKey: String(r.vertical_key),
        scheduledAt: String(r.scheduled_at),
        timezone: String(r.timezone ?? "Asia/Kolkata"),
        pricePaise: Number(r.price_paise ?? 0),
        mentorId: String(r.mentor_id),
        mentorName: (r.mentor_name as string | null) ?? null,
        verifiedTitle: (r.verified_title as string | null) ?? null,
        followingMentor: r.following_mentor === true,
      }));
    },
  };
}

export type LearnersRepo = ReturnType<typeof learnersRepo>;
