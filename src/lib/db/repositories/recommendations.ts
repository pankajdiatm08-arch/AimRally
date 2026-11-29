/** Explainable discovery and attendance-backed Learning Partner endorsements (077). */
import type { LearningRecommendation, MentorSkillEndorsementSummary, PoolMatch, PoolRequestStatus, PoolRequestSummary, SearchSynonym } from "../types";
import { assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

function toRecommendation(row: Record<string, unknown>): LearningRecommendation {
  return {
    kind: String(row.kind ?? "session") as LearningRecommendation["kind"],
    entityId: String(row.entity_id ?? ""),
    title: String(row.title ?? ""),
    subtitle: String(row.subtitle ?? ""),
    href: String(row.href ?? "/discover"),
    score: Number(row.score ?? 0),
    rankReasons: Array.isArray(row.rank_reasons) ? row.rank_reasons.map(String) : [],
    metadata: row.metadata && typeof row.metadata === "object" ? row.metadata as Record<string, unknown> : {},
    totalCount: Number(row.total_count ?? 0),
  };
}

export function recommendationsRepo(client: ClientGetter) {
  return {
    async recordSearch(input: { query: string; vertical: string | null; language: string | null; shareWithCircles: boolean }): Promise<string> {
      const sb = await client();
      const { data, error } = await sb.rpc("record_learning_search_signal", {
        p_query: input.query,
        p_vertical: input.vertical,
        p_language: input.language,
        p_share_with_circles: input.shareWithCircles,
      });
      assertOk(error);
      return String(data ?? "");
    },

    async list(input: { query: string | null; vertical: string | null; language: string | null; limit: number; offset: number }): Promise<LearningRecommendation[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("recommend_learning_feed", {
        p_query: input.query,
        p_vertical: input.vertical,
        p_language: input.language,
        p_limit: input.limit,
        p_offset: input.offset,
      });
      assertOk(error);
      return ((data ?? []) as Record<string, unknown>[]).map(toRecommendation);
    },

    async listHyper(input: { query: string | null; vertical: string | null; language: string | null; limit: number; offset: number; useTone: boolean; useBehavior: boolean }): Promise<LearningRecommendation[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("recommend_learning_feed_hyper", {
        p_query: input.query, p_vertical: input.vertical, p_language: input.language, p_limit: input.limit, p_offset: input.offset, p_use_tone: input.useTone, p_use_behavior: input.useBehavior,
      });
      assertOk(error);
      return ((data ?? []) as Record<string, unknown>[]).map(toRecommendation);
    },

    async listStrict(input: { query: string | null; vertical: string | null; language: string | null; limit: number; offset: number; useTone: boolean; useBehavior: boolean }): Promise<LearningRecommendation[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("recommend_learning_feed_strict", {
        p_query: input.query, p_vertical: input.vertical, p_language: input.language, p_limit: input.limit, p_offset: input.offset, p_use_tone: input.useTone, p_use_behavior: input.useBehavior,
      });
      assertOk(error);
      return ((data ?? []) as Record<string, unknown>[]).map(toRecommendation);
    },

    /**
     * Explicit search, with a configurable slice of outside-your-field
     * results mixed in (117) — a re-ranking layer over `_hyper`/base, not
     * a new matching rule. Falls through to the exact old behaviour for
     * anonymous searchers, a learner with no resolvable focus, or one who
     * opted out.
     */
    async listExplore(input: { query: string | null; vertical: string | null; language: string | null; limit: number; offset: number; useTone: boolean; useBehavior: boolean }): Promise<LearningRecommendation[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("recommend_learning_feed_explore", {
        p_query: input.query, p_vertical: input.vertical, p_language: input.language, p_limit: input.limit, p_offset: input.offset, p_use_tone: input.useTone, p_use_behavior: input.useBehavior,
      });
      assertOk(error);
      return ((data ?? []) as Record<string, unknown>[]).map(toRecommendation);
    },

    async setExplorationPreference(enabled: boolean): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("set_search_exploration_preference", { p_enabled: enabled });
      assertOk(error);
    },

    async endorsements(mentorId: string): Promise<MentorSkillEndorsementSummary[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("mentor_endorsement_summary", { p_mentor_id: mentorId });
      assertOk(error);
      return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
        skillSlug: String(row.skill_slug ?? ""),
        skillLabel: String(row.skill_label ?? ""),
        endorsementCount: Number(row.endorsement_count ?? 0),
        viewerEndorsed: row.viewer_endorsed === true,
      }));
    },

    async endorse(input: { mentorId: string; skillSlug: string; note: string | null; visible: boolean }): Promise<string> {
      const sb = await client();
      const { data, error } = await sb.rpc("endorse_mentor_skill", {
        p_mentor_id: input.mentorId,
        p_skill_slug: input.skillSlug,
        p_note: input.note,
        p_visible: input.visible,
      });
      assertOk(error);
      return String(data ?? "");
    },

    async withdraw(mentorId: string, skillSlug: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("withdraw_mentor_skill_endorsement", { p_mentor_id: mentorId, p_skill_slug: skillSlug });
      assertOk(error);
    },

    // ── 110: standing search-to-pool requests ────────────────────────
    async holdPoolRequest(signalId: string, expiryDays: number | null): Promise<string> {
      const sb = await client();
      const { data, error } = await sb.rpc("hold_pool_request", { p_signal_id: signalId, p_expiry_days: expiryDays });
      assertOk(error);
      return String(data ?? "");
    },

    /** Public read: lets the search UI know the current window before asking. */
    async poolRequestSettings(): Promise<{ defaultExpiryDays: number; allowLearnerOverride: boolean }> {
      const sb = await client();
      const { data, error } = await sb.from("pool_request_settings").select("default_expiry_days,allow_learner_override").eq("id", 1).single();
      assertOk(error);
      const row = (data ?? {}) as Record<string, unknown>;
      return {
        defaultExpiryDays: Number(row.default_expiry_days ?? 30),
        allowLearnerOverride: row.allow_learner_override !== false,
      };
    },

    async adminSetPoolRequestSettings(input: { defaultExpiryDays: number; allowLearnerOverride: boolean; reason: string }): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("admin_set_pool_request_settings", {
        p_default_expiry_days: input.defaultExpiryDays,
        p_allow_learner_override: input.allowLearnerOverride,
        p_reason: input.reason,
      });
      assertOk(error);
    },

    async cancelPoolRequest(signalId: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("cancel_pool_request", { p_signal_id: signalId });
      assertOk(error);
    },

    /** Returns the anchors newly matched by this signal — empty most of the time. */
    async checkPoolMatches(signalId: string): Promise<PoolMatch[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("check_pool_matches", { p_signal_id: signalId });
      assertOk(error);
      return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
        anchorSignalId: String(row.anchor_signal_id ?? ""),
        anchorUserId: String(row.anchor_user_id ?? ""),
      }));
    },

    async poolRequestStatus(signalId: string): Promise<PoolRequestStatus | null> {
      const sb = await client();
      const { data, error } = await sb.rpc("pool_request_status", { p_signal_id: signalId });
      assertOk(error);
      const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null;
      if (!row) return null;
      return {
        queryText: String(row.query_text ?? ""),
        verticalKey: row.vertical_key == null ? null : String(row.vertical_key),
        poolStatus: row.pool_status == null ? null : String(row.pool_status),
        matchCount: Number(row.match_count ?? 0),
        convertedCampaignId: row.converted_campaign_id == null ? null : String(row.converted_campaign_id),
        poolExpiresAt: row.pool_expires_at == null ? null : String(row.pool_expires_at),
      };
    },

    async myPoolRequests(): Promise<PoolRequestSummary[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("my_pool_requests");
      assertOk(error);
      return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
        signalId: String(row.signal_id ?? ""),
        queryText: String(row.query_text ?? ""),
        verticalKey: row.vertical_key == null ? null : String(row.vertical_key),
        poolStatus: row.pool_status == null ? null : String(row.pool_status),
        matchCount: Number(row.match_count ?? 0),
        createdAt: String(row.created_at ?? ""),
        convertedCampaignId: row.converted_campaign_id == null ? null : String(row.converted_campaign_id),
        poolExpiresAt: row.pool_expires_at == null ? null : String(row.pool_expires_at),
      }));
    },

    async linkPoolRequestCampaign(signalId: string, campaignId: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("link_pool_request_campaign", { p_signal_id: signalId, p_campaign_id: campaignId });
      assertOk(error);
    },

    // ── 111: domain synonym thesaurus ─────────────────────────────────
    /** Public read: the full curated term list, for the admin console. */
    async searchSynonyms(): Promise<SearchSynonym[]> {
      const sb = await client();
      const { data, error } = await sb.from("search_synonyms").select("term,canonical,updated_at").order("term");
      assertOk(error);
      return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
        term: String(row.term ?? ""),
        canonical: String(row.canonical ?? ""),
        updatedAt: String(row.updated_at ?? ""),
      }));
    },

    async adminUpsertSearchSynonym(input: { term: string; canonical: string; reason: string }): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("admin_upsert_search_synonym", {
        p_term: input.term, p_canonical: input.canonical, p_reason: input.reason,
      });
      assertOk(error);
    },

    async adminDeleteSearchSynonym(term: string, reason: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("admin_delete_search_synonym", { p_term: term, p_reason: reason });
      assertOk(error);
    },

    // ── 239: hyper ranking, round 3 ───────────────────────────────────
    /** A dismissal with its reason, and where the item was shown. Returns whether a row was written. */
    async recordFeedbackDetail(input: {
      kind: string; entityId: string; action: string; reason: string | null; position: number | null; surface: string | null; queryFingerprint: string | null;
    }): Promise<boolean> {
      const sb = await client();
      const { data, error } = await sb.rpc("record_recommendation_feedback_detail", {
        p_kind: input.kind, p_entity_id: input.entityId, p_action: input.action, p_reason: input.reason,
        p_position: input.position, p_surface: input.surface, p_query_fingerprint: input.queryFingerprint,
      });
      assertOk(error);
      return data === true;
    },

    /** The AI seam: related concepts for this learner's query, read by the ranking before the lexicon. */
    async rememberQueryExpansion(input: { query: string; related: string[]; provider: string }): Promise<boolean> {
      const sb = await client();
      const { data, error } = await sb.rpc("remember_query_expansion", { p_query: input.query, p_related: input.related, p_provider: input.provider });
      assertOk(error);
      return data === true;
    },

    /** The staff-editable ranking vocabulary (hyper_lexicon), for the admin console. */
    async rankingVocabulary(): Promise<RankingVocabularyRow[]> {
      const sb = await client();
      const { data, error } = await sb.from("hyper_lexicon").select("id,kind,term,value,note,active,updated_at").order("kind").order("term");
      assertOk(error);
      return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
        id: String(row.id ?? ""), kind: String(row.kind ?? ""), term: String(row.term ?? ""),
        value: row.value == null ? null : String(row.value), note: row.note == null ? null : String(row.note),
        active: row.active !== false, updatedAt: String(row.updated_at ?? ""),
      }));
    },

    async adminUpsertRankingVocabulary(input: { kind: string; term: string; value: string | null; note: string | null; active: boolean; reason: string }): Promise<string> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_upsert_hyper_lexicon", {
        p_kind: input.kind, p_term: input.term, p_value: input.value, p_note: input.note, p_active: input.active, p_reason: input.reason,
      });
      assertOk(error);
      return String(data ?? "");
    },

    async adminDeleteRankingVocabulary(id: string, reason: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("admin_delete_hyper_lexicon", { p_id: id, p_reason: reason });
      assertOk(error);
    },
  };
}

export type RankingVocabularyRow = {
  id: string; kind: string; term: string; value: string | null; note: string | null; active: boolean; updatedAt: string;
};
