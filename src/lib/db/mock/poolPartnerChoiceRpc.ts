/**
 * ═══════════════════════════════════════════════════════════════════════
 *  Mock mirror of migration 265 — who may move a pool, and who teaches it
 * ═══════════════════════════════════════════════════════════════════════
 *  Two things live here, for the reason 227 gave for its own module: rpc.ts
 *  routes to them and is edited by several people at once.
 *
 *  1. THE POOL RULES THE ACCEPT, CONFIRM, WITHDRAW AND STATUS MIRRORS SHARE:
 *     the transition table (168, plus 265's withdrawal reopen), "is this
 *     person in the pool", the deadline, the members' window and the
 *     eligibility rule for a NAMED user. One copy, so a mirror cannot write
 *     a status the table forbids — which is exactly how `mentorWithdraw`
 *     passed in this driver while failing in Postgres.
 *
 *  2. THE OFFER → CHOOSE RPCs, behind `enablePoolPartnerChoice`, read for
 *     the whole platform (rollout = 'all'), never per viewer.
 *
 *  Same codes, same order and same words as the SQL.
 */
import { randomUUID } from "crypto";
import type { MockStore, Row } from "./store";
import { isVerifiedInDomainMock } from "./sessionWrites";
import { partnerOnboardingModeMock, partnerTeachingNeedsProofMock } from "./partnerOnboardingRpc";

type RpcResult = { data: unknown; error: { message: string } | null };

const fail = (message: string): RpcResult => ({ data: null, error: { message } });
const ok = (data: unknown): RpcResult => ({ data, error: null });
const nowIso = (): string => new Date().toISOString();

export const POOL_PARTNER_CHOICE_FLAG = "enablePoolPartnerChoice";

/** 265: hours a member's seat is kept for them after the class is confirmed. */
export const POOL_MEMBER_WINDOW_HOURS_DEFAULT = 48;

/** 030 + 265: a reopened pool gets at least this long to be taken again. */
export const REOPENED_POOL_DAYS = 14;

export type PoolHelpers = {
  writeAudit: (entry: Row) => void;
  isAdmin: (uid: string | null) => boolean;
};

// ── The transition table (168), and the one reopening 265 allows ───────

const CAMPAIGN_TRANSITIONS: Record<string, readonly string[]> = {
  gathering_learners: ["open_to_mentors", "expired", "cancelled"],
  // The one ordinary backwards move: a member leaves and the pot drops
  // below its floor.
  open_to_mentors: ["mentor_accepted", "gathering_learners", "expired", "cancelled"],
  // Nearly terminal; the withdrawal reopen is handled below.
  mentor_accepted: ["cancelled"],
  expired: [],
  cancelled: [],
};

/**
 * Null when `campaign` may move to `to`; otherwise the CONFLICT the trigger
 * raises.
 *
 * ⚠️  `withdrawal: true` IS THIS DRIVER'S `withdrawn_at = now()`. In Postgres
 *     the reopen is legal only inside the transaction that withdrew the
 *     pool's class. The mock has no transactions, so the withdrawal mirror
 *     says so explicitly — and the class must still be cancelled and
 *     withdrawn, with no other live class, exactly as the SQL checks.
 */
export function campaignMoveRefusal(
  store: MockStore,
  campaign: Row,
  to: string,
  next: { mentorId?: unknown; withdrawal?: boolean } = {},
): string | null {
  const from = String(campaign.status ?? "");
  if (from === to) return null;
  if ((CAMPAIGN_TRANSITIONS[from] ?? []).includes(to)) return null;

  if (from === "mentor_accepted" && to === "open_to_mentors"
      && next.withdrawal === true && (next.mentorId ?? null) === null) {
    const classes = store.rows("sessions").filter((s) => s.campaign_id === campaign.id);
    const withdrawn = classes.some((s) => s.status === "cancelled" && s.withdrawn_at);
    const live = classes.some((s) => s.status !== "cancelled");
    if (withdrawn && !live) return null;
  }
  return `CONFLICT: a campaign cannot move from ${from} to ${to}`;
}

// ── Shared pool facts ──────────────────────────────────────────────────

/** Platform-wide, as `pool_partner_choice_on()` reads it. */
export function poolPartnerChoiceOnMock(store: MockStore): boolean {
  const flags = store.rows("feature_flags");
  const on = (row: Row | undefined): boolean =>
    Boolean(row) && row!.rollout === "all" && row!.enabled !== false;
  const flag = flags.find((f) => f.key === POOL_PARTNER_CHOICE_FLAG);
  if (!on(flag)) return false;
  const parent = flag!.parent_key ? flags.find((f) => f.key === flag!.parent_key) : undefined;
  return flag!.parent_key ? on(parent) : true;
}

/** The creator, or a committed member. Nobody teaches a class they are a seat in. */
export function inPoolMock(store: MockStore, campaign: Row, userId: string | null): boolean {
  if (!userId) return false;
  return campaign.originator_id === userId
    || store.rows("campaign_members").some((m) => m.campaign_id === campaign.id && m.user_id === userId);
}

/**
 * Has the pool's deadline passed?
 *
 * ⚠️  A MISSING DEADLINE READS AS "NOT PASSED". `expires_at` is NOT NULL in
 *     Postgres, so a real row always has one; only hand-built mock fixtures
 *     lack it, and refusing them would make every older test fail for a
 *     reason the database can never produce.
 */
export function deadlinePassedMock(campaign: Row): boolean {
  const at = Date.parse(String(campaign.expires_at ?? ""));
  return Number.isFinite(at) && at <= Date.now();
}

export function poolMemberWindowHoursMock(store: MockStore): number {
  const row = store.rows("reservation_settings").find((r) => Number(r.id) === 1);
  const hours = Number(row?.pool_member_window_hours);
  return Number.isFinite(hours) && hours >= 1 ? hours : POOL_MEMBER_WINDOW_HOURS_DEFAULT;
}

/** Mirrors `pool_partner_refusal(uuid, text)`: the accept path's rule, for a named user. */
export function poolPartnerRefusalMock(store: MockStore, userId: string | null, domain: string): string | null {
  if (!userId) return "UNAUTHENTICATED";
  const activePartner = store.rows("role_memberships").some(
    (r) => r.user_id === userId && r.role === "mentor" && r.status === "active");
  if (!activePartner) return "ROLE_NOT_HELD";
  const profile = store.rows("mentor_profiles").find((m) => m.user_id === userId);
  // 306: the title and the track credential only where proof is required.
  if (!profile?.verified_title && partnerOnboardingModeMock(store) === "documents") return "VERIFICATION_PENDING";
  if (store.rows("mentor_publishing_restrictions").some((r) => r.user_id === userId && !r.lifted_at)) {
    return "PUBLISHING_RESTRICTED";
  }
  if (domain === "general") return null;
  if (!partnerTeachingNeedsProofMock(store, domain)) return null;
  return isVerifiedInDomainMock(store, userId, domain) ? null : "NOT_VERIFIED_IN_DOMAIN";
}

/** The caller's own refusal, worded as `offer_to_teach_pool` raises it. */
function ownRefusalMessage(code: string, domain: string): string {
  switch (code) {
    case "PUBLISHING_RESTRICTED":
      return "PUBLISHING_RESTRICTED: your delivery record is under review, so new classes are paused. Classes you have already sold are unaffected.";
    case "NOT_VERIFIED_IN_DOMAIN":
      return `NOT_VERIFIED_IN_DOMAIN: you are not verified in ${domain}`;
    case "ROLE_NOT_HELD":
    case "VERIFICATION_PENDING":
      return code;
    default:
      return `FORBIDDEN: ${code}`;
  }
}

const OWN_POOL_SELF = "OWN_POOL: you are in this pool as a learner, so another partner teaches it";
const OWN_POOL_OTHER = "OWN_POOL: that person is in this pool as a learner, so they cannot teach it";

function actorRole(store: MockStore, uid: string): string {
  const profile = store.rows("profiles").find((p) => p.id === uid);
  return typeof profile?.active_role === "string" && profile.active_role ? profile.active_role : "learner";
}

function campaignOf(store: MockStore, id: unknown): Row | undefined {
  return store.rows("campaigns").find((c) => c.id === id);
}

// ── The RPCs ───────────────────────────────────────────────────────────

function offerToTeachPool(store: MockStore, params: Record<string, unknown>, uid: string | null, h: PoolHelpers): RpcResult {
  if (!uid) return fail("UNAUTHENTICATED");
  if (!poolPartnerChoiceOnMock(store)) return fail("FEATURE_DISABLED");

  const campaign = campaignOf(store, params.p_campaign_id);
  if (!campaign) return fail("NOT_FOUND: no such campaign");
  if (campaign.status !== "open_to_mentors") return fail("CAMPAIGN_CLOSED");
  if (deadlinePassedMock(campaign)) {
    return fail("POOL_DEADLINE_PASSED: this pool reached its deadline, so it is no longer taking offers");
  }
  if (inPoolMock(store, campaign, uid)) return fail(OWN_POOL_SELF);

  const domain = String(campaign.vertical_key ?? "general");
  const refusal = poolPartnerRefusalMock(store, uid, domain);
  if (refusal) return fail(ownRefusalMessage(refusal, domain));

  const outline = String(params.p_outline ?? "").trim();
  if (outline.length < 10) return fail("VALIDATION_FAILED: describe what you will teach in at least 10 characters");
  if (outline.length > 4000) return fail("VALIDATION_FAILED: keep the plan under 4000 characters");

  const offers = store.rows("campaign_partner_offers");
  if (offers.some((o) => o.campaign_id === campaign.id && o.partner_id === uid && o.status === "open")) {
    return fail("CONFLICT: you already have an offer on this pool - withdraw it to write a new one");
  }

  const id = randomUUID();
  const at = nowIso();
  offers.push({
    id, campaign_id: campaign.id, partner_id: uid, outline, status: "open",
    created_at: at, updated_at: at, decided_at: null,
  } satisfies Row);
  store.persist("campaign_partner_offers");

  const invited = store.rows("campaign_partner_invites")
    .some((i) => i.campaign_id === campaign.id && i.partner_id === uid);

  h.writeAudit({
    actor_id: uid, actor_role: "mentor", action: "campaign.offer_made",
    entity_type: "campaign", entity_id: String(campaign.id),
    metadata: { offer_id: id, invited },
  });

  return ok({
    offer_id: id, campaign_id: campaign.id, originator_id: campaign.originator_id,
    campaign_title: campaign.title, invited,
  });
}

function withdrawPoolOffer(store: MockStore, params: Record<string, unknown>, uid: string | null, h: PoolHelpers): RpcResult {
  if (!uid) return fail("UNAUTHENTICATED");
  const offer = store.rows("campaign_partner_offers").find((o) => o.id === params.p_offer_id);
  if (!offer) return fail("NOT_FOUND: no such offer");
  if (offer.partner_id !== uid) return fail("FORBIDDEN: only the partner who made an offer can withdraw it");
  if (offer.status !== "open") return fail("CONFLICT: this offer is no longer open");

  offer.status = "withdrawn";
  offer.decided_at = nowIso();
  offer.updated_at = nowIso();
  store.persist("campaign_partner_offers");

  h.writeAudit({
    actor_id: uid, actor_role: "mentor", action: "campaign.offer_withdrawn",
    entity_type: "campaign", entity_id: String(offer.campaign_id),
    metadata: { offer_id: offer.id },
  });
  return ok({ offer_id: offer.id, campaign_id: offer.campaign_id, status: "withdrawn" });
}

function invitePartnerToPool(store: MockStore, params: Record<string, unknown>, uid: string | null, h: PoolHelpers): RpcResult {
  if (!uid) return fail("UNAUTHENTICATED");
  if (!poolPartnerChoiceOnMock(store)) return fail("FEATURE_DISABLED");

  const handle = String(params.p_username ?? "").trim().replace(/^@/, "").toLowerCase();
  if (!handle) return fail("VALIDATION_FAILED: enter the partner's username");

  const campaign = campaignOf(store, params.p_campaign_id);
  if (!campaign) return fail("NOT_FOUND: no such campaign");
  if (campaign.originator_id !== uid) {
    return fail("FORBIDDEN: only the person who started this pool can invite a partner to it");
  }
  if (campaign.status !== "open_to_mentors") return fail("CAMPAIGN_CLOSED");
  if (deadlinePassedMock(campaign)) {
    return fail("POOL_DEADLINE_PASSED: this pool reached its deadline, so it can no longer invite a partner");
  }

  const matches = store.rows("profiles").filter(
    (p) => typeof p.username === "string" && p.username.toLowerCase() === handle);
  if (matches.length === 0) return fail("NOT_FOUND: nobody has that username");
  if (matches.length > 1) {
    return fail("VALIDATION_FAILED: more than one person matches that username - check it with them");
  }
  const partnerId = String(matches[0]!.id);
  // 276: a block, either way, answers exactly as a username that names nobody.
  if (store.rows("user_blocks").some((b) =>
        (b.blocker_id === uid && b.blocked_id === partnerId) || (b.blocker_id === partnerId && b.blocked_id === uid))) {
    return fail("NOT_FOUND: nobody has that username");
  }

  if (partnerId === uid || inPoolMock(store, campaign, partnerId)) return fail(OWN_POOL_OTHER);
  if (poolPartnerRefusalMock(store, partnerId, String(campaign.vertical_key ?? "general"))) {
    return fail("PARTNER_NOT_ELIGIBLE: that person is not a verified partner for this pool's track");
  }

  const invites = store.rows("campaign_partner_invites");
  const already = invites.some((i) => i.campaign_id === campaign.id && i.partner_id === partnerId);
  if (!already && invites.filter((i) => i.campaign_id === campaign.id).length >= 20) {
    return fail("CONFLICT: this pool has already invited 20 partners");
  }
  if (!already) {
    invites.push({ campaign_id: campaign.id, partner_id: partnerId, invited_by: uid, created_at: nowIso() } satisfies Row);
    store.persist("campaign_partner_invites");
    h.writeAudit({
      actor_id: uid, actor_role: actorRole(store, uid), action: "campaign.partner_invited",
      entity_type: "campaign", entity_id: String(campaign.id),
      metadata: { partner_id: partnerId },
    });
  }

  return ok({
    campaign_id: campaign.id, partner_id: partnerId,
    partner_name: matches[0]!.full_name ?? null,
    invited: !already, campaign_title: campaign.title,
  });
}

function choosePoolPartner(store: MockStore, params: Record<string, unknown>, uid: string | null, h: PoolHelpers): RpcResult {
  if (!uid) return fail("UNAUTHENTICATED");
  if (!poolPartnerChoiceOnMock(store)) return fail("FEATURE_DISABLED");

  const offers = store.rows("campaign_partner_offers");
  const offer = offers.find((o) => o.id === params.p_offer_id);
  if (!offer) return fail("NOT_FOUND: no such offer");
  const campaign = campaignOf(store, offer.campaign_id);
  if (!campaign) return fail("NOT_FOUND: no such campaign");

  if (campaign.originator_id !== uid) return fail("FORBIDDEN: only the person who started this pool chooses its partner");
  if (campaign.status !== "open_to_mentors") return fail("CAMPAIGN_CLOSED");
  if (deadlinePassedMock(campaign)) {
    return fail("POOL_DEADLINE_PASSED: this pool reached its deadline, so a partner can no longer be chosen");
  }
  if (offer.status !== "open") return fail("CONFLICT: that offer was withdrawn or has closed");

  const partnerId = String(offer.partner_id);
  if (partnerId === uid || inPoolMock(store, campaign, partnerId)) return fail(OWN_POOL_OTHER);
  if (poolPartnerRefusalMock(store, partnerId, String(campaign.vertical_key ?? "general"))) {
    return fail("PARTNER_NOT_ELIGIBLE: that partner can no longer teach this pool's track");
  }

  const move = campaignMoveRefusal(store, campaign, "mentor_accepted");
  if (move) return fail(move);

  campaign.status = "mentor_accepted";
  campaign.mentor_id = partnerId;
  campaign.mentor_outline = offer.outline;
  campaign.updated_at = nowIso();
  store.persist("campaigns");

  const at = nowIso();
  offer.status = "chosen";
  offer.decided_at = at;
  offer.updated_at = at;
  const closed: { offer_id: unknown; partner_id: unknown }[] = [];
  for (const other of offers) {
    if (other.campaign_id === campaign.id && other.status === "open" && other.id !== offer.id) {
      other.status = "closed";
      other.decided_at = at;
      other.updated_at = at;
      closed.push({ offer_id: other.id, partner_id: other.partner_id });
    }
  }
  store.persist("campaign_partner_offers");

  h.writeAudit({
    actor_id: uid, actor_role: actorRole(store, uid), action: "campaign.partner_chosen",
    entity_type: "campaign", entity_id: String(campaign.id),
    metadata: {
      offer_id: offer.id, partner_id: partnerId,
      per_learner_paise: campaign.per_learner_paise, offers_closed: closed.length,
    },
  });

  return ok({
    campaign_id: campaign.id, mentor_id: partnerId,
    per_learner_paise: campaign.per_learner_paise, offer_id: offer.id,
    campaign_title: campaign.title, closed,
  });
}

function poolPartnerView(store: MockStore, params: Record<string, unknown>, uid: string | null, h: PoolHelpers): RpcResult {
  if (!uid) return fail("UNAUTHENTICATED");
  const campaign = campaignOf(store, params.p_campaign_id);
  if (!campaign) return fail("NOT_FOUND: no such campaign");

  const choice = poolPartnerChoiceOnMock(store);
  const staff = h.isAdmin(uid);
  const creator = campaign.originator_id === uid;
  const inPool = inPoolMock(store, campaign, uid);
  const domain = String(campaign.vertical_key ?? "general");
  const isPartner = store.rows("role_memberships").some(
    (r) => r.user_id === uid && r.role === "mentor" && r.status === "active");
  const refusal = poolPartnerRefusalMock(store, uid, domain);
  const open = campaign.status === "open_to_mentors" && !campaign.mentor_id && !deadlinePassedMock(campaign);
  const invitedMe = store.rows("campaign_partner_invites").some((i) => i.campaign_id === campaign.id && i.partner_id === uid);

  const offers = store.rows("campaign_partner_offers").filter((o) => o.campaign_id === campaign.id);
  const mine = offers.find((o) => o.partner_id === uid && o.status === "open");
  const nameOf = (id: unknown) => store.rows("profiles").find((p) => p.id === id);
  const invites = store.rows("campaign_partner_invites").filter((i) => i.campaign_id === campaign.id);

  const visibleOffers = creator || staff
    ? offers
        .filter((o) => o.status === "open" || o.status === "chosen")
        .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
        .map((o) => ({
          id: o.id,
          partnerId: o.partner_id,
          partnerName: nameOf(o.partner_id)?.full_name ?? null,
          verifiedTitle: store.rows("mentor_profiles").find((m) => m.user_id === o.partner_id)?.verified_title ?? null,
          outline: o.outline,
          status: o.status,
          createdAt: o.created_at,
          holdsTrackCredential: isVerifiedInDomainMock(store, String(o.partner_id), domain),
          invited: invites.some((i) => i.partner_id === o.partner_id),
        }))
    : [];

  const visibleInvites = creator || staff
    ? invites
        .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
        .map((i) => ({
          partnerId: i.partner_id,
          partnerName: nameOf(i.partner_id)?.full_name ?? null,
          username: nameOf(i.partner_id)?.username ?? null,
          invitedAt: i.created_at,
          offered: offers.some((o) => o.partner_id === i.partner_id && (o.status === "open" || o.status === "chosen")),
        }))
    : [];

  return ok({
    campaignId: campaign.id,
    choiceMode: choice,
    status: campaign.status,
    deadlinePassed: deadlinePassedMock(campaign),
    isCreator: creator,
    inPool,
    isPartner,
    refusal,
    canAccept: !choice && open && !inPool && refusal === null,
    canOffer: choice && open && !inPool && refusal === null && !mine,
    canChoose: choice && open && creator,
    canInvite: choice && open && creator,
    invitedMe,
    myOffer: mine ? { id: mine.id, outline: mine.outline, status: mine.status, createdAt: mine.created_at } : null,
    offers: visibleOffers,
    invites: visibleInvites,
  });
}

/** The only entry point rpc.ts routes to. */
export function poolPartnerChoiceRpcMock(
  store: MockStore,
  name: string,
  params: Record<string, unknown>,
  uid: string | null,
  helpers: PoolHelpers,
): RpcResult {
  switch (name) {
    case "offer_to_teach_pool": return offerToTeachPool(store, params, uid, helpers);
    case "withdraw_pool_offer": return withdrawPoolOffer(store, params, uid, helpers);
    case "invite_partner_to_pool": return invitePartnerToPool(store, params, uid, helpers);
    case "choose_pool_partner": return choosePoolPartner(store, params, uid, helpers);
    case "pool_partner_view": return poolPartnerView(store, params, uid, helpers);
    default: return fail(`NOT_FOUND: no such function ${name}`);
  }
}
