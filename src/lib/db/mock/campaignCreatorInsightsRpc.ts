/**
 * Mock mirrors of migration 292's private campaign-creator reach contract.
 *
 * The ledger is deliberately not a profile-discovery feature. It records an
 * opaque signed-in viewer only for daily de-duplication; the only aggregate
 * labels released are role and platform-approved learning-track segments.
 * Raw viewer rows never leave this module.
 */
import type { MockStore, Row } from "./store";

type RpcResult = { data: unknown; error: { message: string } | null };

const ok = (data: unknown): RpcResult => ({ data, error: null });
const fail = (message: string): RpcResult => ({ data: null, error: { message } });
const nowIso = (): string => new Date().toISOString();

const INSIGHTS_FLAG = "enableCampaignCreatorInsights";
const TAXONOMY_FLAG = "enableAdminManagedTaxonomy";
const OBSERVATION_DELAY_MS = 15 * 60 * 1000;
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const DAYS_IN_WINDOW = 30;
const MIN_TOTAL = 10;
const MIN_BUCKET = 5;

type ViewerKind = "learner" | "verified_mentor";

export type CampaignCreatorInsightsHelpers = {
  hasScope: (scope: string) => boolean;
  requireScope: (scope: string) => RpcResult | null;
  isBlockedBetween: (a: string, b: string) => boolean;
  writeAudit: (entry: Row) => void;
};

/** Every RPC routed to this module by `rpc.ts`. */
export const CAMPAIGN_CREATOR_INSIGHTS_RPC_NAMES = [
  "record_campaign_creator_view",
  "campaign_creator_reach",
  "purge_campaign_creator_view_events",
  "admin_set_vertical_creator_reach_eligible",
] as const;

function enabled(value: unknown): boolean {
  return value === true || value === "true";
}

function text(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const result = String(value).trim();
  return result === "" ? null : result;
}

function utcDay(nowMs = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function utcDayDaysAgo(days: number, nowMs = Date.now()): string {
  const date = new Date(nowMs);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

/** The completed quarter-hour at or before the delayed-observation cutoff. */
function delayedBoundary(nowMs: number): string {
  const cutoff = new Date(nowMs - OBSERVATION_DELAY_MS);
  cutoff.setUTCSeconds(0, 0);
  cutoff.setUTCMinutes(Math.floor(cutoff.getUTCMinutes() / 15) * 15);
  return cutoff.toISOString().replace(".000Z", "Z");
}

function roundDownToFive(value: number): number {
  return value - (value % MIN_BUCKET);
}

/** A global root switch: no role, user or listed override can enable this. */
function globallyEnabledRootFlag(store: MockStore, key: string): boolean {
  const flag = store.rows("feature_flags").find((row) => row.key === key);
  return Boolean(flag)
    && enabled(flag?.enabled)
    && String(flag?.rollout ?? "none") === "all"
    && text(flag?.parent_key) === null;
}

function hasActiveRole(store: MockStore, uid: string, role: "learner" | "mentor"): boolean {
  return store.rows("role_memberships").some((row) =>
    row.user_id === uid && row.role === role && row.status === "active");
}

function isVerifiedMentor(store: MockStore, uid: string): boolean {
  const profile = store.rows("mentor_profiles").find((row) => row.user_id === uid);
  return hasActiveRole(store, uid, "mentor")
    && profile?.verified_title !== null
    && profile?.verified_title !== undefined
    && store.rows("mentor_credentials").some((row) => row.user_id === uid && text(row.revoked_at) === null);
}

function activeApprovedVertical(store: MockStore, key: unknown): Row | undefined {
  const verticalKey = text(key);
  if (!verticalKey) return undefined;
  return store.rows("verticals").find((row) =>
    row.key === verticalKey && enabled(row.enabled) && enabled(row.creator_reach_eligible));
}

function segmentForVerifiedMentor(store: MockStore, uid: string): string | null {
  const candidates = store.rows("mentor_credentials")
    .filter((credential) => credential.user_id === uid && text(credential.revoked_at) === null)
    .map((credential) => activeApprovedVertical(store, credential.domain))
    .filter((vertical): vertical is Row => Boolean(vertical));

  candidates.sort((a, b) => {
    const left = Number(a.sort_order);
    const right = Number(b.sort_order);
    if (left !== right) return left - right;
    return String(a.key).localeCompare(String(b.key));
  });
  return candidates.length > 0 ? String(candidates[0]?.key) : null;
}

function segmentForLearner(store: MockStore, uid: string): string | null {
  const profile = store.rows("learner_profiles").find((row) => row.user_id === uid);
  let sourceVertical = text(profile?.primary_vertical_key);
  if (!sourceVertical) {
    const interests = store.rows("learner_interests")
      .filter((row) => row.user_id === uid)
      .sort((a, b) => {
        const priority = Number(b.priority) - Number(a.priority);
        if (priority !== 0) return priority;
        const created = String(a.created_at ?? "").localeCompare(String(b.created_at ?? ""));
        if (created !== 0) return created;
        return String(a.vertical_key ?? "").localeCompare(String(b.vertical_key ?? ""));
      });
    sourceVertical = interests.length > 0 ? text(interests[0]?.vertical_key) : null;
  }
  const vertical = activeApprovedVertical(store, sourceVertical);
  return vertical ? String(vertical.key) : null;
}

function publicOpenCampaign(store: MockStore, campaignId: unknown): Row | undefined {
  const campaign = store.rows("campaigns").find((row) => row.id === campaignId);
  if (!campaign
    || campaign.visibility !== "public"
    || (campaign.status !== "gathering_learners" && campaign.status !== "open_to_mentors")) {
    return undefined;
  }
  const expiresAt = Date.parse(String(campaign.expires_at ?? ""));
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return undefined;
  const vertical = store.rows("verticals").find((row) => row.key === campaign.vertical_key);
  return vertical && enabled(vertical.enabled) ? campaign : undefined;
}

function viewerExclusion(
  store: MockStore,
  campaign: Row,
  uid: string,
  h: CampaignCreatorInsightsHelpers,
): string | null {
  if (uid === campaign.originator_id) return "organiser";
  if (uid === campaign.mentor_id || store.rows("campaign_members").some(
    (member) => member.campaign_id === campaign.id && member.user_id === uid,
  )) return "already_committed";
  if (store.rows("campaign_partner_offers").some((offer) =>
    offer.campaign_id === campaign.id && offer.partner_id === uid && offer.status === "chosen",
  )) return "assigned_partner";
  const profile = store.rows("profiles").find((row) => row.id === uid);
  if (enabled(profile?.is_internal)) return "internal";
  if (h.isBlockedBetween(uid, String(campaign.originator_id))) return "blocked";
  return null;
}

function recordCampaignCreatorView(
  store: MockStore,
  params: Record<string, unknown>,
  uid: string | null,
  h: CampaignCreatorInsightsHelpers,
): RpcResult {
  if (!uid) return fail("UNAUTHENTICATED");
  if (!globallyEnabledRootFlag(store, INSIGHTS_FLAG)) return ok({ recorded: false, reason: "disabled" });

  const campaign = publicOpenCampaign(store, params.p_campaign_id);
  if (!campaign) return ok({ recorded: false, reason: "not_public_or_open" });
  const excluded = viewerExclusion(store, campaign, uid, h);
  if (excluded) return ok({ recorded: false, reason: excluded });

  let kind: ViewerKind;
  let segment: string | null;
  if (isVerifiedMentor(store, uid)) {
    kind = "verified_mentor";
    segment = segmentForVerifiedMentor(store, uid);
  } else if (hasActiveRole(store, uid, "learner")) {
    kind = "learner";
    segment = segmentForLearner(store, uid);
  } else {
    return ok({ recorded: false, reason: "eligible_role_required" });
  }

  const viewedOn = utcDay();
  const duplicate = store.rows("campaign_creator_view_events").some((event) =>
    event.campaign_id === campaign.id && event.viewer_id === uid && event.viewed_on === viewedOn,
  );
  if (duplicate) return ok({ recorded: false, reason: "duplicate" });

  store.rows("campaign_creator_view_events").push({
    campaign_id: campaign.id,
    viewer_id: uid,
    viewer_kind: kind,
    viewer_segment: segment,
    viewed_on: viewedOn,
    created_at: nowIso(),
  } satisfies Row);
  store.persist("campaign_creator_view_events");
  return ok({ recorded: true, reason: null });
}

function visibleLatestEvents(
  store: MockStore,
  campaign: Row,
  h: CampaignCreatorInsightsHelpers,
  nowMs: number,
): Row[] {
  const cutoffMs = nowMs - OBSERVATION_DELAY_MS;
  const oldestDay = utcDayDaysAgo(DAYS_IN_WINDOW - 1, nowMs);
  const candidateEvents = store.rows("campaign_creator_view_events").filter((event) => {
    const viewerId = text(event.viewer_id);
    const eventTime = Date.parse(String(event.created_at ?? ""));
    const profile = viewerId ? store.rows("profiles").find((row) => row.id === viewerId) : undefined;
    if (!viewerId || !profile || enabled(profile.is_internal)) return false;
    if (event.campaign_id !== campaign.id
      || String(event.viewed_on ?? "") < oldestDay
      || !Number.isFinite(eventTime)
      || eventTime > cutoffMs
      || viewerId === campaign.originator_id
      || (campaign.mentor_id !== null && campaign.mentor_id !== undefined && viewerId === campaign.mentor_id)
      || h.isBlockedBetween(viewerId, String(campaign.originator_id))) return false;
    if (store.rows("campaign_members").some((member) =>
      member.campaign_id === campaign.id && member.user_id === viewerId,
    )) return false;
    if (store.rows("campaign_partner_offers").some((offer) =>
      offer.campaign_id === campaign.id && offer.partner_id === viewerId && offer.status === "chosen",
    )) return false;
    return event.viewer_kind === "learner" || event.viewer_kind === "verified_mentor";
  });

  const latestByViewer = new Map<string, Row>();
  for (const event of candidateEvents) {
    const viewerId = String(event.viewer_id);
    const existing = latestByViewer.get(viewerId);
    if (!existing) {
      latestByViewer.set(viewerId, event);
      continue;
    }
    const eventTime = Date.parse(String(event.created_at));
    const existingTime = Date.parse(String(existing.created_at));
    if (eventTime > existingTime
      || (eventTime === existingTime && String(event.viewed_on ?? "") > String(existing.viewed_on ?? ""))) {
      latestByViewer.set(viewerId, event);
    }
  }
  return [...latestByViewer.values()];
}

function campaignCreatorReach(
  store: MockStore,
  params: Record<string, unknown>,
  uid: string | null,
  h: CampaignCreatorInsightsHelpers,
): RpcResult {
  if (!uid) return fail("UNAUTHENTICATED");
  if (!globallyEnabledRootFlag(store, INSIGHTS_FLAG)) return fail("FEATURE_DISABLED");

  const campaign = store.rows("campaigns").find((row) => row.id === params.p_campaign_id);
  if (!campaign) return fail("NOT_FOUND: no such campaign");
  if (campaign.originator_id !== uid) return fail("FORBIDDEN: only this campaign's creator sees its reach");

  const nowMs = Date.now();
  const visible = visibleLatestEvents(store, campaign, h, nowMs);
  const updatedAt = delayedBoundary(nowMs);
  if (visible.length < MIN_TOTAL) {
    return ok({
      sampleReady: false,
      uniqueViews: null,
      viewerKinds: [],
      segments: [],
      updatedAt,
    });
  }

  const kindCounts = new Map<ViewerKind, number>();
  for (const event of visible) {
    const kind = event.viewer_kind as ViewerKind;
    kindCounts.set(kind, (kindCounts.get(kind) ?? 0) + 1);
  }
  const viewerKinds = [...kindCounts.entries()]
    .filter(([, count]) => count >= MIN_BUCKET)
    .map(([key, count]) => ({ key, count: roundDownToFive(count) }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));

  const segmentCounts = new Map<string, { key: string; label: string; count: number }>();
  for (const event of visible) {
    const segment = activeApprovedVertical(store, event.viewer_segment);
    if (!segment) continue;
    const kind = event.viewer_kind as ViewerKind;
    const verticalKey = String(segment.key);
    const key = `${kind}:${verticalKey}`;
    const label = kind === "learner"
      ? `Preparing for ${String(segment.label)}`
      : `Verified ${String(segment.label)} mentor`;
    const current = segmentCounts.get(key);
    if (current) current.count += 1;
    else segmentCounts.set(key, { key, label, count: 1 });
  }
  const segments = [...segmentCounts.values()]
    .filter((segment) => segment.count >= MIN_BUCKET)
    .map((segment) => ({ ...segment, count: roundDownToFive(segment.count) }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label) || a.key.localeCompare(b.key));

  return ok({
    sampleReady: true,
    uniqueViews: roundDownToFive(visible.length),
    viewerKinds,
    segments,
    updatedAt,
  });
}

function purgeCampaignCreatorViewEvents(
  store: MockStore,
  uid: string | null,
  isService: boolean,
  h: CampaignCreatorInsightsHelpers,
): RpcResult {
  if (!isService && !h.hasScope("platform")) return fail("FORBIDDEN");
  const cutoff = Date.now() - RETENTION_MS;
  const rows = store.rows("campaign_creator_view_events");
  const retained = rows.filter((event) => {
    const created = Date.parse(String(event.created_at ?? ""));
    return !Number.isFinite(created) || created >= cutoff;
  });
  const deleted = rows.length - retained.length;
  if (deleted > 0) {
    rows.splice(0, rows.length, ...retained);
    store.persist("campaign_creator_view_events");
  }
  return ok(deleted);
}

function setVerticalCreatorReachEligibility(
  store: MockStore,
  params: Record<string, unknown>,
  uid: string | null,
  h: CampaignCreatorInsightsHelpers,
): RpcResult {
  const denied = h.requireScope("platform");
  if (denied) return denied;
  if (!globallyEnabledRootFlag(store, TAXONOMY_FLAG)) return fail("FEATURE_DISABLED");

  const key = String(params.p_key ?? "").trim().toLowerCase();
  const reason = String(params.p_reason ?? "").trim();
  if (reason.length < 3) return fail("REASON_REQUIRED");
  if (reason.length > 500
    || !/^[a-z][a-z0-9_]{2,39}$/.test(key)
    || typeof params.p_eligible !== "boolean") return fail("VALIDATION_FAILED");

  const vertical = store.rows("verticals").find((row) => row.key === key);
  if (!vertical) return fail("NOT_FOUND: no such learning track");
  const before = { creatorReachEligible: enabled(vertical.creator_reach_eligible) };
  vertical.creator_reach_eligible = params.p_eligible;
  vertical.updated_at = nowIso();
  store.persist("verticals");

  const after = { creatorReachEligible: params.p_eligible };
  h.writeAudit({
    actor_id: uid,
    actor_role: "admin",
    action: "vertical.creator_reach_eligibility_set",
    entity_type: "vertical",
    entity_id: key,
    reason,
    metadata: { before, after },
  });
  return ok({ key, creatorReachEligible: params.p_eligible });
}

export function campaignCreatorInsightsRpcMock(
  store: MockStore,
  name: string,
  params: Record<string, unknown>,
  uid: string | null,
  isService: boolean,
  helpers: CampaignCreatorInsightsHelpers,
): RpcResult {
  switch (name) {
    case "record_campaign_creator_view":
      return recordCampaignCreatorView(store, params, uid, helpers);
    case "campaign_creator_reach":
      return campaignCreatorReach(store, params, uid, helpers);
    case "purge_campaign_creator_view_events":
      return purgeCampaignCreatorViewEvents(store, uid, isService, helpers);
    case "admin_set_vertical_creator_reach_eligible":
      return setVerticalCreatorReachEligibility(store, params, uid, helpers);
    default:
      return fail(`UNKNOWN_RPC: ${name}`);
  }
}
