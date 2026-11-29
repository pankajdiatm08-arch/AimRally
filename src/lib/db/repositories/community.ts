/**
 * Phase G + H + I — reviews and moderation, commitment limits, mentor
 * withdrawal, volume tiers, co-teaching, topics and series.
 *
 * Grouped because they share one property: each is a RULE the database
 * owns, and this repository does nothing but carry arguments to it. There
 * is no arithmetic here — the price a learner is charged, the share a
 * co-mentor receives and the fee returned on a refund are all computed in
 * Postgres, because a second implementation in TypeScript is a second thing
 * to keep in step and the one that would drift is this one.
 */
import type {
  CoMentor, CoMentorInvite, CoMentorSeat, FeeBreakdown, NextTier, ReviewReport,
  ReviewReportDetail, SeriesSummary, TopicDemand, TopicMergePreview, TopicSuggestion,
  WithdrawalResult,
} from "../types";
import { asRow, asRows, assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

const num = (v: unknown, fallback = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

export function communityRepo(client: ClientGetter) {
  return {
    // ── F32 reviews and moderation ─────────────────────────────────────
    /** One reply, then the review locks. `REVIEW_ALREADY_ANSWERED` after. */
    async replyToReview(ratingId: string, reply: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("reply_to_review", {
        p_rating_id: ratingId, p_reply: reply,
      });
      assertOk(error);
    },

    async reportReview(ratingId: string, reason: string, detail?: string): Promise<string> {
      const sb = await client();
      const { data, error } = await sb.rpc("report_review", {
        p_rating_id: ratingId, p_reason: reason, p_detail: detail ?? null,
      });
      assertOk(error);
      return String(data ?? "");
    },

    /** Safety scope. Recomputes the mentor's average, since hiding changes it. */
    async moderateReview(ratingId: string, hide: boolean, reason: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("moderate_review", {
        p_rating_id: ratingId, p_hide: hide, p_reason: reason,
      });
      assertOk(error);
    },

    async openReviewReports(): Promise<ReviewReport[]> {
      const sb = await client();
      const { data } = await sb
        .from("review_reports")
        .select("*")
        .eq("status", "open")
        .order("created_at");

      return asRows<Record<string, unknown>>(data).map((r) => ({
        id: String(r.id),
        ratingId: String(r.rating_id),
        reporterId: String(r.reporter_id),
        reason: String(r.reason),
        detail: r.detail == null ? null : String(r.detail),
        status: String(r.status) as ReviewReport["status"],
        createdAt: String(r.created_at),
      }));
    },

    /**
     * Open reports, enriched with the review's own text and the mentor's
     * name — everything a safety admin needs to decide. `reporter_id` is
     * read from `review_reports` here (the row carries it) but never
     * mapped into the return value: the whole point of the protection is
     * that it never reaches even this query's caller.
     */
    async reviewReportQueue(): Promise<ReviewReportDetail[]> {
      const sb = await client();
      const { data } = await sb
        .from("review_reports").select("*").eq("status", "open").order("created_at");
      const reports = asRows<Record<string, unknown>>(data);

      return Promise.all(
        reports.map(async (r) => {
          const { data: ratingData } = await sb
            .from("session_ratings").select("*").eq("id", String(r.rating_id)).maybeSingle();
          const rating = asRow<Record<string, unknown>>(ratingData);

          let mentorName: string | null = null;
          if (rating?.mentor_id) {
            const { data: p } = await sb
              .from("profiles").select("full_name").eq("id", String(rating.mentor_id)).maybeSingle();
            mentorName = asRow<{ full_name: string | null }>(p)?.full_name ?? null;
          }

          return {
            id: String(r.id),
            ratingId: String(r.rating_id),
            reason: String(r.reason),
            detail: r.detail == null ? null : String(r.detail),
            createdAt: String(r.created_at),
            reviewStars: rating ? num(rating.stars) : null,
            reviewText: rating?.review == null ? null : String(rating.review),
            mentorName,
            alreadyHidden: rating?.hidden_at != null,
          };
        })
      );
    },

    // ── F34 commitment ─────────────────────────────────────────────────
    /** Rises with a clean record. Shown to the mentor, not just enforced. */
    async concurrentLimit(mentorId: string): Promise<number> {
      const sb = await client();
      const { data, error } = await sb.rpc("concurrent_limit", { p_mentor_id: mentorId });
      if (error) return 0;
      return num(data);
    },

    // ── F37 mentor withdrawal ──────────────────────────────────────────
    /**
     * Distinct from cancellation: full refunds, **no abandonment flag**, and
     * the pool survives. The returned `abandonmentFlag: false` is asserted
     * by the database, not assumed here.
     */
    async mentorWithdraw(sessionId: string, reason: string): Promise<WithdrawalResult> {
      const sb = await client();
      const { data, error } = await sb.rpc("mentor_withdraw", {
        p_session_id: sessionId, p_reason: reason,
      });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      return {
        ordersRefunded: num(r.orders_refunded),
        poolReopened: r.pool_reopened === true,
        abandonmentFlag: r.abandonment_flag === true,
      };
    },

    // ── K4 suspended mentor ────────────────────────────────────────────
    async flagSessionsOfSuspendedMentor(mentorId: string, reason: string): Promise<number> {
      const sb = await client();
      const { data, error } = await sb.rpc("flag_sessions_of_suspended_mentor", {
        p_mentor_id: mentorId, p_reason: reason,
      });
      assertOk(error);
      return num((data as { sessions_flagged?: number } | null)?.sessions_flagged);
    },

    /** The learner takes the refund rather than waiting for a decision. */
    async exitFlaggedSession(sessionId: string): Promise<number> {
      const sb = await client();
      const { data, error } = await sb.rpc("exit_flagged_session", {
        p_session_id: sessionId,
      });
      assertOk(error);
      return num((data as { refunded?: number } | null)?.refunded);
    },

    // ── F19 volume tiers ───────────────────────────────────────────────
    /** What a learner joining now pays. Never above what was achieved. */
    async effectivePrice(sessionId: string): Promise<number | null> {
      const sb = await client();
      const { data, error } = await sb.rpc("effective_price", { p_session_id: sessionId });
      if (error || data == null) return null;
      return num(data);
    },

    /** "2 more learners unlocks ₹800 for everyone." Null when there is no next rung. */
    async nextTier(sessionId: string): Promise<NextTier | null> {
      const sb = await client();
      const { data, error } = await sb.rpc("next_tier", { p_session_id: sessionId });
      if (error) return null;

      const rows = (data ?? []) as Record<string, unknown>[];
      const first = rows[0];
      return first
        ? {
            learnersNeeded: num(first.learners_needed),
            pricePaise: num(first.price_paise),
          }
        : null;
    },

    /** Ratchets down and credits earlier payers. Idempotent per price step. */
    async applyVolumeTier(sessionId: string): Promise<{
      effectivePricePaise: number; credited: number; totalCreditPaise: number;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("apply_volume_tier", { p_session_id: sessionId });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      return {
        effectivePricePaise: num(r.effective_price_paise),
        credited: num(r.credited),
        totalCreditPaise: num(r.total_credit_paise),
      };
    },

    // ── F45 co-teaching ────────────────────────────────────────────────
    async coMentors(sessionId: string): Promise<CoMentor[]> {
      const sb = await client();
      const { data } = await sb
        .from("session_co_mentors").select("*").eq("session_id", sessionId);

      return asRows<Record<string, unknown>>(data).map((r) => ({
        mentorId: String(r.mentor_id),
        shareBps: num(r.share_bps),
        acceptedAt: r.accepted_at == null ? null : String(r.accepted_at),
        declinedAt: r.declined_at == null ? null : String(r.declined_at),
      }));
    },

    /** Refuses `NOT_VERIFIED_IN_DOMAIN`, and `SHARES_MUST_TOTAL_10000`. */
    async addCoMentor(sessionId: string, mentorId: string, shareBps: number): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("add_co_mentor", {
        p_session_id: sessionId, p_mentor_id: mentorId, p_share_bps: shareBps,
      });
      assertOk(error);
    },

    /** The lead's roster, with names. */
    async coMentorRoster(sessionId: string): Promise<CoMentorSeat[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("session_co_mentor_roster", {
        p_session_id: sessionId,
      });
      assertOk(error);

      return asRows<Record<string, unknown>>(data).map((r) => ({
        mentorId: String(r.mentor_id),
        mentorName: r.mentor_name == null ? null : String(r.mentor_name),
        shareBps: num(r.share_bps),
        acceptedAt: r.accepted_at == null ? null : String(r.accepted_at),
        declinedAt: r.declined_at == null ? null : String(r.declined_at),
      }));
    },

    /**
     * ⚠️  036. The invitee decides, and until they do, every payout on that
     *     session is blocked. Answering twice is a no-op rather than an
     *     error — `changed: false` says the timestamps were left alone.
     */
    async respondToCoMentorInvite(
      sessionId: string, accept: boolean
    ): Promise<{ accepted: boolean; changed: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("respond_to_co_mentor_invite", {
        p_session_id: sessionId, p_accept: accept,
      });
      assertOk(error);

      const r = (data ?? {}) as Record<string, unknown>;
      return { accepted: r.accepted === true, changed: r.changed === true };
    },

    /** Refuses `CONFLICT` once accepted — that is a support conversation. */
    async removeCoMentor(sessionId: string, mentorId: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("remove_co_mentor", {
        p_session_id: sessionId, p_mentor_id: mentorId,
      });
      assertOk(error);
    },

    async myCoMentorInvites(): Promise<CoMentorInvite[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("my_co_mentor_invites", {});
      assertOk(error);

      return asRows<Record<string, unknown>>(data).map((r) => ({
        sessionId: String(r.session_id),
        title: r.title == null ? null : String(r.title),
        verticalKey: r.vertical_key == null ? null : String(r.vertical_key),
        scheduledAt: r.scheduled_at == null ? null : String(r.scheduled_at),
        sessionTimezone: r.session_timezone == null ? null : String(r.session_timezone),
        leadName: r.lead_name == null ? null : String(r.lead_name),
        shareBps: num(r.share_bps),
        acceptedAt: r.accepted_at == null ? null : String(r.accepted_at),
        declinedAt: r.declined_at == null ? null : String(r.declined_at),
      }));
    },

    /**
     * Splits one order N ways. Falls through to the ordinary release when
     * there are no co-mentors, so there is only ever one implementation of
     * that path.
     */
    async releaseSplitPayout(orderId: string, tranche = 1): Promise<{
      releasedPaise: number;
      /**
       * Who this payout row pays. 267: `release_payout` now returns it too,
       * because the payee is the class's CURRENT partner and after a
       * handover that is not the order's own mentor. Still typed nullable
       * for an older answer with no `mentor_id`; the caller reads the
       * payout ROW for the recipient either way, so neither shape can send
       * money to the wrong account.
       */
      splits: { mentorId: string | null; payoutId: string; amountPaise: number }[];
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("release_split_payout", {
        p_order_id: orderId, p_tranche: tranche,
      });
      assertOk(error);

      const r = (data ?? {}) as Record<string, unknown>;
      const rawSplits = Array.isArray(r.splits) ? (r.splits as Record<string, unknown>[]) : [];

      // ⚠️  TWO RETURN SHAPES, ONE TYPE. When a session has no accepted
      //     co-mentors this RPC falls through to `release_payout`, which
      //     answers `{payout_id, amount_paise}` — no `splits`, no
      //     `released_paise`. Normalising here means the caller has one
      //     shape to handle; without it an ordinary release reported
      //     `releasedPaise: 0` and an empty split list, which reads as
      //     "nothing was paid" on a payout that succeeded.
      if (rawSplits.length === 0 && r.payout_id != null) {
        const amountPaise = num(r.amount_paise);
        return {
          releasedPaise: amountPaise,
          splits: [{
            mentorId: r.mentor_id == null ? null : String(r.mentor_id),
            payoutId: String(r.payout_id),
            amountPaise,
          }],
        };
      }

      return {
        releasedPaise: num(r.released_paise),
        splits: rawSplits.map((s) => ({
          mentorId: String(s.mentor_id),
          payoutId: String(s.payout_id),
          amountPaise: num(s.amount_paise),
        })),
      };
    },

    // ── I1/I2 topic moderation and merging ─────────────────────────────
    async blockTopic(slug: string, reason: string): Promise<{ runningSessionsUnaffected: number }> {
      const sb = await client();
      const { data, error } = await sb.rpc("block_topic", { p_slug: slug, p_reason: reason });
      assertOk(error);
      return {
        runningSessionsUnaffected: num(
          (data as { running_sessions_unaffected?: number } | null)?.running_sessions_unaffected
        ),
      };
    },

    async unblockTopic(slug: string, reason: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("unblock_topic", { p_slug: slug, p_reason: reason });
      assertOk(error);
    },

    /** Near-duplicates, offered at creation so one tap avoids a duplicate. */
    async similarTopics(label: string, limit = 5): Promise<TopicSuggestion[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("similar_topics", {
        p_label: label, p_limit: limit,
      });
      if (error) return [];
      return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
        slug: String(r.slug),
        label: String(r.label),
        usageCount: num(r.usage_count),
      }));
    },

    /**
     * Followers are UNIONED: 4 + 6 with 2 overlapping is 8, not 10.
     * `followersMoved`/`interestsMoved`/`sessionsMoved` are what actually
     * moved off the source; `followersNow` is the survivor's new total —
     * the admin console reports both, not just the total.
     */
    async mergeTopics(source: string, target: string, reason: string): Promise<{
      followersNow: number; sessionsMoved: number; followersMoved: number; interestsMoved: number;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("merge_topics", {
        p_source: source, p_target: target, p_reason: reason,
      });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      return {
        followersNow: num(r.followers_now),
        sessionsMoved: num(r.sessions_moved),
        followersMoved: num(r.followers_moved),
        interestsMoved: num(r.interests_moved),
      };
    },

    /**
     * What a merge would move, WITHOUT moving it — the admin preview.
     * Queried directly rather than through unmet_demand(): that RPC ranks
     * and caps at 100 active topics, so an obscure pair an admin actually
     * wants to merge might not appear in it at all. Null when the slug
     * does not exist.
     *
     * ⚠️  `topic_follows` RLS (032) is owner-only with no admin clause —
     *     unlike mentor_topics/session_topics (public read) and
     *     learner_topics (which does carry `or public.is_admin()`). Read
     *     under the caller's own session this would see at most "1, if the
     *     admin happens to follow it themselves". Callers doing the admin
     *     preview should pass a serviceStore()-backed client; nothing
     *     sensitive leaks by it — the same count is already public via
     *     unmet_demand(). The merge mutation itself must stay on the
     *     caller's own session so `auth.uid()` resolves for `has_scope()`.
     */
    async topicMergePreview(slug: string): Promise<TopicMergePreview | null> {
      const sb = await client();
      const { data } = await sb
        .from("topics").select("label, status").eq("slug", slug).maybeSingle();
      const topic = asRow<{ label: string; status: string }>(data);
      if (!topic) return null;

      const [sessions, followers, interests] = await Promise.all([
        sb.from("session_topics").select("session_id", { count: "exact", head: true }).eq("topic_slug", slug),
        sb.from("topic_follows").select("user_id", { count: "exact", head: true }).eq("topic_slug", slug),
        sb.from("learner_topics").select("user_id", { count: "exact", head: true }).eq("topic_slug", slug),
      ]);

      return {
        slug,
        label: topic.label,
        status: topic.status,
        sessions: sessions.count ?? 0,
        followers: followers.count ?? 0,
        interests: interests.count ?? 0,
      };
    },

    /** An old slug resolves to the survivor rather than 404ing. */
    async resolveTopic(slug: string): Promise<string> {
      const sb = await client();
      const { data, error } = await sb.rpc("resolve_topic", { p_slug: slug });
      if (error) return slug;
      return String(data ?? slug);
    },

    // ── I3 follow a topic ──────────────────────────────────────────────
    async followTopic(slug: string, userId: string): Promise<void> {
      const sb = await client();
      const { error } = await sb
        .from("topic_follows")
        .upsert({ user_id: userId, topic_slug: slug }, { onConflict: "user_id,topic_slug" });
      assertOk(error);
    },

    async unfollowTopic(slug: string, userId: string): Promise<void> {
      const sb = await client();
      const { error } = await sb
        .from("topic_follows").delete().eq("user_id", userId).eq("topic_slug", slug);
      assertOk(error);
    },

    async myTopicFollows(userId: string): Promise<string[]> {
      const sb = await client();
      const { data } = await sb.from("topic_follows").select("*").eq("user_id", userId);
      return asRows<{ topic_slug: string }>(data).map((r) => r.topic_slug);
    },

    /**
     * Unmet demand, with a number on it. Zero-session topics first — the
     * ordering IS the recruitment recommendation.
     */
    async unmetDemand(limit = 30): Promise<TopicDemand[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("unmet_demand", { p_limit: limit });
      if (error) return [];
      return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
        slug: String(r.slug),
        label: String(r.label),
        followers: num(r.followers),
        upcomingSessions: num(r.upcoming_sessions),
        learnersInterested: num(r.learners_interested),
      }));
    },

    /**
     * I3 — followers still waiting on a first notification, for a topic
     * that now genuinely has at least one upcoming session. `notified_at`
     * (032) is the idempotency guard, not the session count: a topic that
     * had one session, lost it, and gained another must not re-notify
     * anyone who already heard about the first one.
     */
    async pendingFollowNotifications(slug: string): Promise<string[]> {
      const sb = await client();

      // Two plain queries rather than an embedded join — the mock's
      // generic table shim has no join support, and this repo is written
      // once against the Supabase-shaped client for both drivers.
      const { data: links } = await sb
        .from("session_topics").select("session_id").eq("topic_slug", slug);
      const sessionIds = asRows<{ session_id: string }>(links).map((r) => r.session_id);
      if (sessionIds.length === 0) return [];

      const { data: sessions } = await sb
        .from("sessions").select("id, status, scheduled_at").in("id", sessionIds);
      const now = Date.now();
      const hasUpcoming = asRows<{ id: string; status: string; scheduled_at: string }>(sessions).some(
        (s) => (s.status === "scheduled" || s.status === "confirmed") && new Date(s.scheduled_at).getTime() > now
      );
      if (!hasUpcoming) return [];

      const { data } = await sb
        .from("topic_follows").select("user_id")
        .eq("topic_slug", slug).is("notified_at", null);
      return asRows<{ user_id: string }>(data).map((r) => r.user_id);
    },

    async markTopicFollowersNotified(slug: string, userIds: string[]): Promise<void> {
      if (userIds.length === 0) return;
      const sb = await client();
      const { error } = await sb
        .from("topic_follows")
        .update({ notified_at: new Date().toISOString() })
        .eq("topic_slug", slug)
        .in("user_id", userIds);
      assertOk(error);
    },

    // ── I4 series ──────────────────────────────────────────────────────
    async createSeries(input: {
      title: string; verticalKey: string; cadence: string; occurrences: number;
      pricePaise: number; firstAt: string; durationMinutes?: number;
      timezone?: string; floorLearners?: number; capacity?: number;
    }): Promise<{ seriesId: string; sessionsCreated: number }> {
      const sb = await client();
      const { data, error } = await sb.rpc("create_series", {
        p_title: input.title,
        p_vertical_key: input.verticalKey,
        p_cadence: input.cadence,
        p_occurrences: input.occurrences,
        p_price_paise: input.pricePaise,
        p_first_at: input.firstAt,
        p_duration_minutes: input.durationMinutes ?? 60,
        p_timezone: input.timezone ?? "Asia/Kolkata",
        p_floor_learners: input.floorLearners ?? 2,
        p_capacity: input.capacity ?? 20,
      });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      return { seriesId: String(r.series_id ?? ""), sessionsCreated: num(r.sessions_created) };
    },

    /** Discovery shows a series ONCE — eight identical cards ruin a page. */
    async seriesSummary(seriesId: string): Promise<SeriesSummary | null> {
      const sb = await client();
      const { data, error } = await sb.rpc("series_summary", { p_series_id: seriesId });
      if (error) return null;

      const rows = (data ?? []) as Record<string, unknown>[];
      const r = rows[0];
      return r
        ? {
            seriesId: String(r.series_id),
            title: String(r.title),
            cadence: String(r.cadence),
            occurrences: num(r.occurrences),
            pricePaise: num(r.price_paise),
            nextAt: r.next_at == null ? null : String(r.next_at),
            remaining: num(r.remaining),
            enrolled: num(r.enrolled),
          }
        : null;
    },

    // ── I5 fee on refund ───────────────────────────────────────────────
    /**
     * ⚠️  Non-delivery always reverses the platform fee, and that is held by
     *     a CHECK constraint rather than by this call site. Resolved from
     *     configuration — a unit test fails the build if a fee appears as a
     *     literal anywhere in the source.
     */
    async refundBreakdown(
      orderId: string, refundPaise: number, reasonCode: string
    ): Promise<FeeBreakdown> {
      const sb = await client();
      const { data, error } = await sb.rpc("refund_breakdown", {
        p_order_id: orderId, p_refund_paise: refundPaise, p_reason_code: reasonCode,
      });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      return {
        refundPaise: num(r.refund_paise),
        platformFeeReversedPaise: num(r.platform_fee_reversed_paise),
        platformFeeRetainedPaise: num(r.platform_fee_retained_paise),
        feeReversed: r.fee_reversed === true,
        reasonCode: String(r.reason_code ?? reasonCode),
      };
    },
  };
}
