/**
 * 228 — Promote: public places an organiser may share a pool.
 *
 * ⚠️  THERE IS NO `.from("promotion_…")` IN HERE, AND THAT IS STRUCTURAL.
 *     Each of the five tables has exactly one policy and it is `for select`.
 *     A direct `.update()` would silently match zero rows and report success
 *     (the 182 failure); every write therefore goes through the
 *     security-definer RPCs in migration 228, which is also where the flag,
 *     the organiser rule and the `platform` scope are enforced.
 *
 * Kept apart from every existing repository on purpose: nothing that exists
 * calls this, so nothing that exists can change because of it.
 */
import type {
  AdminChannel,
  AdminChannelFilters,
  AdminChannelInput,
  AdminChannelList,
  AttributionRow,
  BoardChannel,
  BoardMyChannel,
  BoardSuggestion,
  CampaignAttribution,
  MyChannelInput,
  ProgressFields,
  ProgressUpdate,
  PromoteBoard,
  SuggestionInput,
  VisitResult,
} from "@/lib/promote/types";
import {
  JOIN_MODES,
  PROGRESS_STATUSES,
  PROMOTION_KINDS,
  type ChannelState,
  type JoinMode,
  type LanguageMatch,
  type LanguageSource,
  type ProgressStatus,
  type PromotionKind,
} from "@/lib/promote/vocabulary";
import { DEFAULT_FIT_SETTINGS } from "@/lib/promote/insights/scoring";
import type {
  FunnelRow,
  InsightPlace,
  PlaceFactsInput,
  PlaceFactsList,
  PlaceFactsRow,
  PlaceFactsSaved,
  RawInsights,
  TouchPath,
} from "@/lib/promote/insights/types";
import { assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;
type Raw = Record<string, unknown>;

const str = (v: unknown): string => (v == null ? "" : String(v));
const nullableStr = (v: unknown): string | null => (v == null || v === "" ? null : String(v));
const num = (v: unknown, fallback = 0): number =>
  v == null || v === "" || Number.isNaN(Number(v)) ? fallback : Number(v);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const obj = (v: unknown): Raw => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : {});
const list = (v: unknown): Raw[] => (Array.isArray(v) ? (v as Raw[]) : []);

function templates(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [code, text] of Object.entries(obj(v))) {
    if (typeof text === "string") out[code] = text;
  }
  return out;
}

const kindOf = (v: unknown): PromotionKind =>
  (PROMOTION_KINDS as readonly string[]).includes(str(v)) ? (str(v) as PromotionKind) : "other";
const modeOf = (v: unknown): JoinMode =>
  (JOIN_MODES as readonly string[]).includes(str(v)) ? (str(v) as JoinMode) : "open";
const statusOf = (v: unknown): ProgressStatus | null =>
  (PROGRESS_STATUSES as readonly string[]).includes(str(v)) ? (str(v) as ProgressStatus) : null;
const stateOf = (v: unknown): ChannelState =>
  v === "approved" || v === "rejected" ? v : "pending";
const matchOf = (v: unknown): LanguageMatch => (v === "exact" || v === "any" ? v : "other");
const sourceOf = (v: unknown): LanguageSource =>
  v === "chosen" || v === "class" || v === "profile" ? v : "default";

function progressFields(r: Raw): ProgressFields {
  return {
    status: statusOf(r.status),
    discoveredAt: nullableStr(r.discovered_at),
    requestedAt: nullableStr(r.requested_at),
    joinedAt: nullableStr(r.joined_at),
    postedAt: nullableStr(r.posted_at),
    declinedAt: nullableStr(r.declined_at),
    visits: num(r.visits),
    joins: num(r.joins),
  };
}

function toBoardChannel(r: Raw): BoardChannel {
  return {
    ...progressFields(r),
    id: str(r.id),
    ref: str(r.ref),
    name: str(r.name),
    kind: kindOf(r.kind),
    url: str(r.url),
    verticalTags: strings(r.vertical_tags),
    languages: strings(r.languages),
    joinMode: modeOf(r.join_mode),
    joinInstructions: nullableStr(r.join_instructions),
    postingNotes: nullableStr(r.posting_notes),
    postTemplates: templates(r.post_templates),
    sortWeight: num(r.sort_weight, 100),
    available: r.available === true,
    matched: r.matched === true,
    languageMatch: matchOf(r.language_match),
  };
}

function toMyChannel(r: Raw): BoardMyChannel {
  return {
    ...progressFields(r),
    id: str(r.id),
    ref: str(r.ref),
    label: str(r.label),
    url: str(r.url),
    kind: kindOf(r.kind),
    verticalTags: strings(r.vertical_tags),
    languages: strings(r.languages),
    createdAt: str(r.created_at),
  };
}

function toSuggestion(r: Raw): BoardSuggestion {
  return {
    id: str(r.id),
    name: str(r.name),
    url: str(r.url),
    kind: kindOf(r.kind),
    state: stateOf(r.state),
    rejectedReason: nullableStr(r.rejected_reason),
    createdAt: str(r.created_at),
  };
}

function toBoard(raw: unknown): PromoteBoard {
  const r = obj(raw);
  const c = obj(r.campaign);
  const totals = obj(r.totals);
  const role = r.role === "originator" || r.role === "partner" ? r.role : "staff";
  return {
    campaign: {
      id: str(c.id),
      title: str(c.title),
      verticalKey: str(c.vertical_key),
      perLearnerPaise: num(c.per_learner_paise),
      status: str(c.status),
    },
    canManage: r.can_manage === true,
    readOnly: r.read_only === true,
    role,
    language: str(r.language) || "en",
    languageSource: sourceOf(r.language_source),
    allLanguages: r.all_languages === true,
    channels: list(r.channels).map(toBoardChannel),
    myChannels: list(r.my_channels).map(toMyChannel),
    suggestions: list(r.suggestions).map(toSuggestion),
    totals: { visits: num(totals.visits), joins: num(totals.joins) },
  };
}

function toAdminChannel(raw: unknown): AdminChannel {
  const r = obj(raw);
  return {
    id: str(r.id),
    name: str(r.name),
    kind: kindOf(r.kind),
    url: str(r.url),
    verticalTags: strings(r.vertical_tags),
    languages: strings(r.languages),
    joinMode: modeOf(r.join_mode),
    joinInstructions: nullableStr(r.join_instructions),
    postingNotes: nullableStr(r.posting_notes),
    postTemplates: templates(r.post_templates),
    suggestionNote: nullableStr(r.suggestion_note),
    origin: r.origin === "suggestion" ? "suggestion" : "staff",
    isActive: r.is_active === true,
    sortWeight: num(r.sort_weight, 100),
    state: stateOf(r.state),
    createdBy: nullableStr(r.created_by),
    createdByName: nullableStr(r.created_by_name),
    createdByUsername: nullableStr(r.created_by_username),
    approvedAt: nullableStr(r.approved_at),
    approvedByName: nullableStr(r.approved_by_name),
    rejectedAt: nullableStr(r.rejected_at),
    rejectedReason: nullableStr(r.rejected_reason),
    createdAt: str(r.created_at),
    updatedAt: str(r.updated_at),
  };
}

/* ── 246 — insights ───────────────────────────────────────────────────── */

const nullableNum = (v: unknown): number | null =>
  v == null || v === "" || Number.isNaN(Number(v)) ? null : Number(v);
const nullableBool = (v: unknown): boolean | null => (v === true ? true : v === false ? false : null);

function toInsightPlace(r: Raw): InsightPlace {
  const h = obj(r.history);
  return {
    id: str(r.id),
    ref: str(r.ref),
    name: str(r.name),
    kind: kindOf(r.kind),
    languages: strings(r.languages),
    sortWeight: num(r.sort_weight, 100),
    joinMode: modeOf(r.join_mode),
    topics: strings(r.topics),
    linksAllowed: nullableBool(r.links_allowed),
    memberCount: nullableNum(r.member_count),
    lastActivityAt: nullableStr(r.last_activity_at),
    lastVerifiedAt: nullableStr(r.last_verified_at),
    activityNote: nullableStr(r.activity_note),
    history: { pools: num(h.pools), visits: num(h.visits), healthy: num(h.healthy) },
  };
}

function toFunnelRow(r: Raw): FunnelRow {
  return {
    ref: str(r.ref),
    name: nullableStr(r.name),
    own: r.own === true,
    visits: num(r.visits),
    visitors: num(r.visitors),
    joins: num(r.joins),
    assists: num(r.assists),
    multiTouchJoins: num(r.multi_touch_joins),
    paid: num(r.paid),
    capturedPaise: num(r.captured_paise),
    refunded: num(r.refunded),
    refundedPaise: num(r.refunded_paise),
    healthy: num(r.healthy),
    healthyPaise: num(r.healthy_paise),
    attended: num(r.attended),
    completed: num(r.completed),
    repeatBuyers: num(r.repeat_buyers),
    repeatValuePaise: nullableNum(r.repeat_value_paise),
    repeatValueWithheld: r.repeat_value_withheld === true,
    partnersApplied: num(r.partners_applied),
    partnersApproved: num(r.partners_approved),
    partnerAccepted: r.partner_accepted === true,
  };
}

function toTouchPath(r: Raw): TouchPath {
  return { path: strings(r.path), credited: str(r.credited), joiners: num(r.joiners) };
}

function toInsights(raw: unknown): RawInsights {
  const r = obj(raw);
  const c = obj(r.campaign);
  const s = obj(r.settings);
  const d = DEFAULT_FIT_SETTINGS;
  return {
    campaign: {
      id: str(c.id),
      title: str(c.title),
      description: nullableStr(c.description),
      mentorOutline: nullableStr(c.mentor_outline),
      verticalKey: str(c.vertical_key),
      verticalLabel: nullableStr(c.vertical_label),
      status: str(c.status),
      hasPartner: c.has_partner === true,
      perLearnerPaise: num(c.per_learner_paise),
    },
    language: str(r.language) || "en",
    languageSource: sourceOf(r.language_source),
    settings: {
      staleAfterDays: num(s.stale_after_days, d.staleAfterDays),
      stalePenalty: num(s.stale_penalty, d.stalePenalty),
      unknownActivityPenalty: num(s.unknown_activity_penalty, d.unknownActivityPenalty),
      minSampleVisits: num(s.min_sample_visits, d.minSampleVisits),
      priorVisits: num(s.prior_visits, d.priorVisits),
      historyBoostCap: num(s.history_boost_cap, d.historyBoostCap),
      fullBoostRateBp: num(s.full_boost_rate_bp, d.fullBoostRateBp),
      sizePointsMax: num(s.size_points_max, d.sizePointsMax),
      repeatValueMinPeople: num(s.repeat_value_min_people, 3),
    },
    places: list(r.places).map(toInsightPlace),
    funnel: list(r.funnel).map(toFunnelRow),
    paths: list(r.paths).map(toTouchPath),
    attributionWindowDays: num(r.attribution_window_days, 30),
    canEditFacts: r.can_edit_facts === true,
    generatedAt: str(r.generated_at),
  };
}

function toPlaceFacts(r: Raw): PlaceFactsRow {
  return {
    id: str(r.id),
    name: str(r.name),
    kind: kindOf(r.kind),
    url: str(r.url),
    verticalTags: strings(r.vertical_tags),
    languages: strings(r.languages),
    isActive: r.is_active === true,
    postingNotes: nullableStr(r.posting_notes),
    linksAllowed: nullableBool(r.links_allowed),
    memberCount: nullableNum(r.member_count),
    lastActivityAt: nullableStr(r.last_activity_at),
    lastVerifiedAt: nullableStr(r.last_verified_at),
    activityNote: nullableStr(r.activity_note),
    updatedAt: nullableStr(r.updated_at),
    topics: strings(r.topics),
  };
}

/**
 * ⚠️  EVERY CALL NAMES ITS FUNCTION AS A LITERAL `.rpc("promote_…")`, not
 *     through a helper taking the name as a variable. `contract.test.ts`
 *     finds the RPCs a repository calls by exactly that pattern and checks
 *     each exists in the migrations AND in the mock dispatcher; a helper
 *     would hide all twelve from it.
 */
export function promoteRepo(client: ClientGetter) {
  return {
    /** The organiser's panel, in one read. Refuses anyone who is not an organiser or platform staff. */
    async board(campaignId: string, allLanguages = false): Promise<PromoteBoard> {
      const sb = await client();
      const { data, error } = await sb.rpc("promote_board", { p_campaign_id: campaignId, p_all_languages: allLanguages });
      assertOk(error);
      return toBoard(data);
    },

    /** Visits and attributed joins per place. Read-only over the existing members table. */
    async attribution(campaignId: string): Promise<CampaignAttribution> {
      const sb = await client();
      const { data, error } = await sb.rpc("promote_campaign_attribution", { p_campaign_id: campaignId });
      assertOk(error);
      const r = obj(data);
      const rows: AttributionRow[] = list(r.rows).map((row) => ({
        ref: str(row.ref),
        visits: num(row.visits),
        visitors: num(row.visitors),
        joins: num(row.joins),
      }));
      return { campaignId: str(r.campaign_id), rows, visits: num(r.visits), joins: num(r.joins) };
    },

    async setLanguage(campaignId: string, language: string): Promise<{ language: string }> {
      const sb = await client();
      const { data, error } = await sb.rpc("promote_set_language", { p_campaign_id: campaignId, p_language: language });
      assertOk(error);
      return { language: str(obj(data).language) };
    },

    /** Idempotent: one row per pool and place, the first moment of each status kept. */
    async setStatus(campaignId: string, channelRef: string, status: ProgressStatus): Promise<ProgressUpdate> {
      const sb = await client();
      const { data, error } = await sb.rpc("promote_set_status", {
        p_campaign_id: campaignId,
        p_channel_ref: channelRef,
        p_status: status,
      });
      assertOk(error);
      const r = obj(data);
      return {
        ref: str(r.ref),
        status: statusOf(r.status) ?? status,
        discoveredAt: nullableStr(r.discovered_at),
        requestedAt: nullableStr(r.requested_at),
        joinedAt: nullableStr(r.joined_at),
        postedAt: nullableStr(r.posted_at),
        declinedAt: nullableStr(r.declined_at),
        created: r.created === true,
      };
    },

    async addMyChannel(input: MyChannelInput): Promise<{ id: string; ref: string }> {
      const sb = await client();
      const { data, error } = await sb.rpc("promote_add_my_channel", {
        p_label: input.label,
        p_url: input.url,
        p_kind: input.kind,
        p_vertical_tags: input.verticalTags,
        p_languages: input.languages,
      });
      assertOk(error);
      const r = obj(data);
      return { id: str(r.id), ref: str(r.ref) };
    },

    async removeMyChannel(id: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("promote_remove_my_channel", { p_id: id });
      assertOk(error);
    },

    /** Lands PENDING; invisible to every other organiser until staff approve it. */
    async suggest(input: SuggestionInput): Promise<{ id: string; state: ChannelState }> {
      const sb = await client();
      const { data, error } = await sb.rpc("promote_suggest_channel", {
        p_name: input.name,
        p_kind: input.kind,
        p_url: input.url,
        p_vertical_tags: input.verticalTags,
        p_languages: input.languages,
        p_join_mode: input.joinMode,
        p_note: input.note,
      });
      assertOk(error);
      const r = obj(data);
      return { id: str(r.id), state: stateOf(r.state) };
    },

    /** The `?src=` beacon. Callable signed out; stores no IP and no user agent. */
    async recordVisit(campaignId: string, channelRef: string): Promise<VisitResult> {
      const sb = await client();
      const { data, error } = await sb.rpc("promote_record_visit", { p_campaign_id: campaignId, p_channel_ref: channelRef });
      assertOk(error);
      const r = obj(data);
      return { recorded: r.recorded === true, reason: nullableStr(r.reason) };
    },

    /** `platform` scope. Not gated on the flag — see migration 228. */
    async adminList(filters: AdminChannelFilters = {}): Promise<AdminChannelList> {
      const sb = await client();
      const { data, error } = await sb.rpc("promote_admin_list_channels", {
        p_kind: filters.kind ?? null,
        p_vertical: filters.vertical ?? null,
        p_language: filters.language ?? null,
        p_state: filters.state ?? null,
      });
      assertOk(error);
      const r = obj(data);
      return { channels: list(r.channels).map(toAdminChannel), pendingCount: num(r.pending_count) };
    },

    /** `id` null creates a place, approved by the admin creating it. Audited either way. */
    async adminSave(id: string | null, input: AdminChannelInput, reason: string | null): Promise<AdminChannel> {
      const sb = await client();
      const { data, error } = await sb.rpc("promote_admin_save_channel", {
        p_id: id,
        p_name: input.name,
        p_kind: input.kind,
        p_url: input.url,
        p_vertical_tags: input.verticalTags,
        p_languages: input.languages,
        p_join_mode: input.joinMode,
        p_join_instructions: input.joinInstructions,
        p_posting_notes: input.postingNotes,
        p_post_templates: input.postTemplates,
        p_is_active: input.isActive,
        p_sort_weight: input.sortWeight,
        p_reason: reason,
      });
      assertOk(error);
      return toAdminChannel(data);
    },

    async adminReview(id: string, decision: "approve" | "reject", reason: string | null): Promise<AdminChannel> {
      const sb = await client();
      const { data, error } = await sb.rpc("promote_admin_review_channel", {
        p_id: id,
        p_decision: decision,
        p_reason: reason,
      });
      assertOk(error);
      return toAdminChannel(data);
    },

    async adminSetActive(id: string, active: boolean, reason: string): Promise<AdminChannel> {
      const sb = await client();
      const { data, error } = await sb.rpc("promote_admin_set_active", {
        p_id: id,
        p_active: active,
        p_reason: reason,
      });
      assertOk(error);
      return toAdminChannel(data);
    },

    /**
     * 246 — the facts the place-fit scorer needs and the funnel per place.
     * Both flags on for the caller; the organiser or platform staff.
     */
    async insights(campaignId: string): Promise<RawInsights> {
      const sb = await client();
      const { data, error } = await sb.rpc("promote_insights", { p_campaign_id: campaignId });
      assertOk(error);
      return toInsights(data);
    },

    /** 246 — `platform` scope. Not gated on the flag: places are checked before it goes on. */
    async adminPlaceFacts(): Promise<PlaceFactsList> {
      const sb = await client();
      const { data, error } = await sb.rpc("promote_admin_place_facts", {});
      assertOk(error);
      const r = obj(data);
      return {
        places: list(r.places).map(toPlaceFacts),
        concepts: list(r.concepts).map((c) => ({ key: str(c.key), label: str(c.label), kind: str(c.kind) })),
      };
    },

    /** 246 — reason required, audited; saving what is already there records nothing. */
    async adminSavePlaceFacts(channelId: string, input: PlaceFactsInput, reason: string): Promise<PlaceFactsSaved> {
      const sb = await client();
      const { data, error } = await sb.rpc("promote_admin_save_place_facts", {
        p_channel_id: channelId,
        p_links_allowed: input.linksAllowed,
        p_member_count: input.memberCount,
        p_last_activity_at: input.lastActivityAt,
        p_last_verified_at: input.lastVerifiedAt,
        p_activity_note: input.activityNote,
        p_topics: input.topics,
        p_reason: reason,
      });
      assertOk(error);
      const r = obj(data);
      return { channelId: str(r.channel_id), saved: r.saved === true, unchanged: r.unchanged === true };
    },
  };
}

export type PromoteRepo = ReturnType<typeof promoteRepo>;
