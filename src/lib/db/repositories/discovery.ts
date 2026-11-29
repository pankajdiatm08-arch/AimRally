/**
 * Phase D — questions, certificates, referrals and search.
 *
 * Four features in one repository because they share one property: each is
 * read through a **security-definer projection**, never a table read.
 *
 *   · `list_questions` blanks the asker on an anonymous question. RLS
 *     grants whole rows and cannot blank a column, so reading
 *     `session_questions` directly would expose `asked_by` on every one.
 *   · `verify_certificate` returns the claim and nothing else — no user
 *     id, no other certificates by the same holder.
 *   · `search_sessions` joins `verticals` on `enabled = true`, which is
 *     what makes a dormant vertical unreachable rather than merely
 *     unlisted.
 *
 * Widening any of these to a table read would quietly undo that.
 */
import type { CertificateRow, ReferralRow } from "../rows";
import type {
  Certificate,
  CertificateClaim,
  Referral,
  SearchFilters,
  SessionQuestion,
  SessionQuestionSettings,
  SessionSearchResult,
} from "../types";
import { asRows, assertOk, type Client } from "./support";
import { isSearchableClassState, type ClassState } from "@/lib/sessions/classState";

type ClientGetter = () => Promise<Client>;

const num = (v: unknown, fallback = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

const str = (v: unknown): string | null => (v == null ? null : String(v));

const toQuestion = (r: Record<string, unknown>): SessionQuestion => ({
  id: String(r.id),
  body: String(r.body),
  anonymous: r.anonymous === true,
  askerName: str(r.asker_name),
  askerId: str(r.asker_id),
  upvotes: num(r.upvotes),
  answer: str(r.answer),
  answeredAt: str(r.answered_at),
  voted: r.voted === true,
  kind: r.question_kind === "pre_join" ? "pre_join" : "participant",
  mine: r.mine === true,
  canVote: r.can_vote === true,
  moderationStatus: r.moderation_status === "hidden" ? "hidden" : "visible",
  createdAt: String(r.created_at),
});

const toClaim = (r: Record<string, unknown>): CertificateClaim => ({
  learnerName: String(r.learner_name),
  sessionTitle: String(r.session_title),
  mentorName: String(r.mentor_name),
  mentorTitle: String(r.mentor_title),
  verticalKey: String(r.vertical_key),
  sessionDate: String(r.session_date),
  durationMinutes: num(r.duration_minutes, 60),
  issuedAt: String(r.issued_at),
});

const toCertificate = (r: CertificateRow): Certificate => ({
  id: r.id,
  sessionId: r.session_id,
  code: r.code,
  learnerName: r.learner_name,
  sessionTitle: r.session_title,
  mentorName: r.mentor_name,
  mentorTitle: r.mentor_title,
  verticalKey: r.vertical_key,
  sessionDate: r.session_date,
  durationMinutes: r.duration_minutes ?? 60,
  issuedAt: r.issued_at,
});

const toResult = (r: Record<string, unknown>): SessionSearchResult => ({
  sessionId: String(r.session_id),
  title: String(r.title),
  verticalKey: String(r.vertical_key),
  language: String(r.language ?? "en"),
  pricePaise: num(r.price_paise),
  scheduledAt: String(r.scheduled_at),
  timezone: String(r.timezone ?? "Asia/Kolkata"),
  mentorId: String(r.mentor_id),
  mentorName: str(r.mentor_name),
  /**
   * 193. Falls back to `open` rather than throwing: a search result whose
   * state cannot be read is still a class somebody should be able to see,
   * and `open` is the state the previous behaviour implied for everything
   * search returned.
   */
  state: ((): ClassState => {
    const raw = String(r.state ?? "open");
    return isSearchableClassState(raw) ? raw : "open";
  })(),
  mentorTitle: String(r.mentor_title ?? "Mentor"),
  enrolled: num(r.enrolled),
  capacity: num(r.capacity),
  meetsFloor: r.meets_floor === true,
  score: num(r.score),
  // Postgres returns text[]; the mock returns string[]. Defended rather
  // than assumed, because an empty ranking explanation is a rendering bug
  // and a thrown one is a 500.
  rankReasons: Array.isArray(r.rank_reasons) ? r.rank_reasons.map(String) : [],
});

export function discoveryRepo(client: ClientGetter) {
  return {
    // ── F38 questions ──────────────────────────────────────────────────
    async questions(sessionId: string): Promise<SessionQuestion[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("list_questions", { p_session_id: sessionId });
      assertOk(error);
      return ((data ?? []) as Record<string, unknown>[]).map(toQuestion);
    },

    async ask(sessionId: string, body: string, anonymous: boolean): Promise<string> {
      const sb = await client();
      const { data, error } = await sb.rpc("ask_question", {
        p_session_id: sessionId, p_body: body, p_anonymous: anonymous,
      });
      assertOk(error);
      return String(data ?? "");
    },

    async askPreJoin(sessionId: string, body: string): Promise<string> {
      const sb = await client();
      const { data, error } = await sb.rpc("ask_prejoin_question", {
        p_session_id: sessionId, p_body: body,
      });
      assertOk(error);
      return String(data ?? "");
    },

    async questionSettings(sessionId: string): Promise<SessionQuestionSettings> {
      const sb = await client();
      const { data, error } = await sb.rpc("question_settings", { p_session_id: sessionId });
      assertOk(error);
      const row = (data ?? {}) as Record<string, unknown>;
      return {
        preJoinEnabled: row.prejoin_enabled !== false,
        maxOpenPerLearner: num(row.max_open_per_learner, 2),
      };
    },

    async setPreJoinQuestions(sessionId: string, enabled: boolean): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("set_prejoin_questions", {
        p_session_id: sessionId, p_enabled: enabled,
      });
      assertOk(error);
    },

    async moderateQuestion(questionId: string, hidden: boolean, reason?: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("moderate_session_question", {
        p_question_id: questionId, p_hidden: hidden, p_reason: reason ?? null,
      });
      assertOk(error);
    },

    async answer(questionId: string, answer: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("answer_question", {
        p_question_id: questionId, p_answer: answer,
      });
      assertOk(error);
    },

    /** Sets the desired vote state. Safe to retry without reversing the vote. */
    async vote(questionId: string, voted: boolean): Promise<boolean> {
      const sb = await client();
      const { data, error } = await sb.rpc("vote_question", { p_question_id: questionId, p_voted: voted });
      assertOk(error);
      return (data as { voted?: boolean } | null)?.voted === true;
    },

    // ── F43 certificates ───────────────────────────────────────────────
    async issueCertificates(sessionId: string): Promise<number> {
      const sb = await client();
      const { data, error } = await sb.rpc("issue_certificates", { p_session_id: sessionId });
      assertOk(error);
      return num((data as { issued?: number } | null)?.issued);
    },

    /** Public. Empty array for an unknown code — never an error. */
    async verifyCertificate(code: string): Promise<CertificateClaim | null> {
      const sb = await client();
      const { data, error } = await sb.rpc("verify_certificate", { p_code: code });
      if (error) return null;
      const rows = (data ?? []) as Record<string, unknown>[];
      const first = rows[0];
      return first ? toClaim(first) : null;
    },

    async myCertificates(learnerId: string): Promise<Certificate[]> {
      const sb = await client();
      const { data } = await sb
        .from("certificates")
        .select("*")
        .eq("learner_id", learnerId)
        .order("issued_at", { ascending: false });
      return asRows<CertificateRow>(data).map(toCertificate);
    },

    // ── F42 referrals ──────────────────────────────────────────────────
    async myReferralCode(): Promise<string> {
      const sb = await client();
      const { data, error } = await sb.rpc("my_referral_code", {});
      assertOk(error);
      return String(data ?? "");
    },

    /** False on an unknown code, a self-referral, or an already-referred
     *  person. Never throws — a mistyped code must not block a signup. */
    async claimReferral(code: string): Promise<boolean> {
      const sb = await client();
      const { data, error } = await sb.rpc("claim_referral", { p_code: code });
      if (error) return false;
      return data === true;
    },

    /**
     * 254. The first name of whoever owns a referral code, for the signed-out
     * "X invited you" bar, or null. Null covers every refusal the projection
     * makes (switch off, malformed or unknown code, suspended or departing
     * owner) and every failure here. Never throws: the bar is optional, and a
     * missing name must never cost a visitor the page it sits on.
     */
    async referralInviterName(code: string): Promise<string | null> {
      try {
        const sb = await client();
        const { data, error } = await sb.rpc("referral_inviter_preview", { p_code: code });
        if (error || typeof data !== "string") return null;
        const name = data.trim();
        return name === "" ? null : name;
      } catch {
        return null;
      }
    },

    async myReferrals(referrerId: string): Promise<Referral[]> {
      const sb = await client();
      const { data } = await sb
        .from("referrals")
        .select("*")
        .eq("referrer_id", referrerId)
        .order("created_at", { ascending: false });

      const rows = asRows<ReferralRow>(data);
      if (rows.length === 0) return [];

      // Names resolved separately rather than by an embedded join: the
      // mock's query builder has no join support, and a repository that
      // only works on one driver defeats the point of the seam.
      const { data: people } = await sb
        .from("profiles")
        .select("id,full_name")
        .in("id", rows.map((r) => r.referred_id));

      const nameOf = new Map(
        asRows<{ id: string; full_name: string | null }>(people).map((p) => [p.id, p.full_name])
      );

      return rows.map((r) => ({
        id: r.id,
        referredId: r.referred_id,
        referredName: nameOf.get(r.referred_id) ?? null,
        status: r.status,
        rewardPaise: r.reward_paise ?? 0,
        qualifiedAt: r.qualified_at,
        createdAt: r.created_at,
      }));
    },

    async qualifyReferrals(sessionId: string): Promise<number> {
      const sb = await client();
      const { data, error } = await sb.rpc("qualify_referrals", { p_session_id: sessionId });
      assertOk(error);
      return num((data as { qualified?: number } | null)?.qualified);
    },

    // ── F4 + F12 search ────────────────────────────────────────────────
    async search(filters: SearchFilters): Promise<SessionSearchResult[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("search_sessions", {
        p_query: filters.query?.trim() || null,
        p_vertical: filters.vertical ?? null,
        p_language: filters.language ?? null,
        p_max_price_paise: filters.maxPricePaise ?? null,
        p_free_only: filters.freeOnly ?? false,
        p_limit: filters.limit ?? 40,
        /**
         * 193. `null` means "upcoming only" — the behaviour every existing
         * caller had. Only an explicit ask widens the window to classes
         * already under way or finished.
         */
        p_states: filters.states && filters.states.length > 0 ? filters.states : null,
      });
      assertOk(error);
      return ((data ?? []) as Record<string, unknown>[]).map(toResult);
    },
  };
}
