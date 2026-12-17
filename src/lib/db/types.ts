/**
 * ═══════════════════════════════════════════════════════════════════════
 *  DOMAIN TYPES
 * ═══════════════════════════════════════════════════════════════════════
 *  What the application sees. camelCase, no vendor types, no snake_case
 *  column names leaking upward — those stop at the repositories.
 * ═══════════════════════════════════════════════════════════════════════
 */

/**
 * 193. The class lifecycle is DEFINED in `@/lib/sessions/classState` and
 * only re-exported here, so a search result and a card cannot end up with
 * two different ideas of what states exist.
 */
import type { ClassState } from "@/lib/sessions/classState";
export type { ClassState };

export type Role = "learner" | "mentor" | "admin";
export type MembershipStatus = "active" | "pending" | "suspended" | "revoked";
export type Language = "en" | "hi" | "bn";

export type Profile = {
  id: string;
  /** Stable public handle; never an authentication secret. */
  username: string | null;
  fullName: string | null;
  email: string | null;
  phone: string | null;
  phoneVerified: boolean;
  preferredLanguage: Language;
  timezone: string;
  activeRole: Role | null;
  isInternal: boolean;
};

export type Membership = {
  role: Role;
  status: MembershipStatus;
  onboardedAt: string | null;
};

export type LearnerProfile = {
  educationStage: string | null;
  background: string | null;
  goal: string | null;
};

export type LearnerInterest = {
  verticalKey: string;
  subVertical: string | null;
};

export type ServiceStatus =
  | "selected_not_joined"
  | "serving"
  | "retired"
  | "private"
  | "student";

export type MentorProfile = {
  userId: string;
  verifiedTitle: string | null;
  displayTitle: string | null;
  domain: string | null;
  bio: string | null;
  serviceStatus: ServiceStatus | null;
  kycStatus: "not_started" | "pending" | "verified" | "rejected";
  ratingAvg: number | null;
  ratingCount: number;
  sessionsCompleted: number;
  /** Distinct attendees across completed sessions. Derived, never written. */
  learnersTaught: number;
};

export type VerticalRecord = {
  key: string;
  label: string;
  /** A stable, admin-managed category key. `general` is a track, not a category. */
  category: string;
  enabled: boolean;
  sortOrder: number;
  /** Optional master product flag required in addition to this vertical's own enabled switch. */
  requiresFeatureFlag: string | null;
  /** The example a search box offers for this track (`config.searchExample`, 282). Data, not code. */
  searchExample?: string | null;
  /**
   * Explicitly approved by platform staff for anonymous campaign-audience
   * aggregates. False is the safe default; this never exposes a profile.
   */
  creatorReachEligible?: boolean;
  /** Active catalogue metadata, attached at the config boundary for presentation surfaces. */
  categoryLabel?: string | null;
  categorySortOrder?: number | null;
};

/**
 * A published learning category. Keys are intentionally immutable: cookies,
 * bookmarks and database foreign keys use them as stable identifiers.
 */
export type LearningCategoryRecord = {
  key: string;
  label: string;
  sortOrder: number;
  active: boolean;
};

/** Kept as a named alias for setting and preference APIs. */
export type VerticalCategory = string;

/**
 * 262. The field the signed-out landing page leads its hero pool with when
 * the visitor has made no choice. `null` = no featured field, neutral order.
 */
export type LandingSettings = {
  featuredCategory: VerticalCategory | null;
};

/**
 * 285. The payment provider an admin chose by name for NEW checkouts, or
 * null to follow PAYMENTS_GATEWAY. A name only: keys stay in env vars.
 */
export type PaymentGatewaySettings = {
  activeGateway: string | null;
  updatedBy: string | null;
  updatedAt: string | null;
};

/** 285. One zero-money provider self-check the server ran, as recorded. */
export type PaymentGatewayCheck = {
  id: string;
  gateway: string;
  mode: "test" | "live" | null;
  passed: boolean;
  detail: string;
  checkedBy: string;
  checkedAt: string;
};

export type FeatureFlagCategory =
  | "learning" | "delivery" | "money" | "trust" | "growth"
  | "support" | "operations" | "experimental";
export type FeatureFlagRisk = "low" | "medium" | "high";

export type PlatformFeeRule = {
  id: string;
  name: string;
  priority: number;
  enabled: boolean;
  feeBps: number;
  sessionId: string | null;
  mentorId: string | null;
  verticalKey: string | null;
  minAmountPaise: number | null;
  maxAmountPaise: number | null;
  minSeriesIndex: number | null;
  maxSeriesIndex: number | null;
  minSeriesOccurrences: number | null;
  maxSeriesOccurrences: number | null;
  mentorIncidentKind: "cancelled" | "no_show" | "cancelled_or_no_show" | null;
  minMentorIncidents: number | null;
  incidentLookbackDays: number | null;
  effectiveFrom: string;
  note: string | null;
  setBy: string | null;
};

export type PlatformFeeRuleInput = Omit<
  PlatformFeeRule,
  "id" | "effectiveFrom" | "note" | "setBy"
> & {
  id?: string | null;
  /** Audit reason stored as the effective-dated rule note. */
  reason: string;
};
export type FeatureFlagLifecycle = "active" | "beta" | "planned";

export type FeatureFlagRecord = {
  key: string;
  label: string;
  /** Derived from `rollout`: true only when it is `all`. Means "on for everyone". */
  enabled: boolean;
  /**
   * `none` nobody (the kill switch — beats the list).
   * `listed` only the people named in the overrides table.
   * `all` everyone, minus anyone listed as excluded.
   */
  rollout: FeatureFlagRollout;
  /** `null` means "follow the master switch" — a real third state, not a boolean. */
  learnerEnabled: boolean | null;
  mentorEnabled: boolean | null;
  anonymousEnabled: boolean | null;
  description: string | null;
  category: FeatureFlagCategory;
  riskLevel: FeatureFlagRisk;
  lifecycle: FeatureFlagLifecycle;
  isGuardrail: boolean;
  /** False: no code path reads this flag. Flipping it changes nothing observable. */
  isConnected: boolean;
  /**
   * The flag above this one in the hierarchy (160), or null at the root.
   *
   * ⚠️  WITHOUT THIS THE CONSOLE CANNOT EXPLAIN ITSELF. A child whose parent
   *     is off resolves `false` (164) while its own row still says
   *     `enabled: true` — so the screen showed "on" for something that was
   *     switched off, and there was nothing on the page pointing at the
   *     switch responsible. `parentKey` did not exist anywhere in TypeScript
   *     until this was noticed.
   */
  parentKey: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
};

export type FeatureFlagRollout = "none" | "listed" | "all";

export type EffectiveFeatureFlag = {
  key: string;
  enabled: boolean;
  /**
   * `not_on_list`: the flag reaches only named people and this one is not
   * among them.
   *
   * `parent_off` (164): this flag's own value is ON, but an ancestor in the
   * `parent_key` chain is off and suppression flows downward. Distinct from
   * `master_off` on purpose — an admin seeing a row read false while its own
   * switch says true needs to know a PARENT decided, otherwise the console
   * appears to contradict itself.
   */
  source: "master_off" | "user_override" | "not_on_list" | "anonymous" | "learner" | "mentor" | "master" | "parent_off";
};

export type FeatureFlagUserOverride = {
  userId: string;
  username: string | null;
  fullName: string | null;
  email: string | null;
  enabled: boolean;
  reason: string;
  updatedAt: string;
};

export type AuditEntry = {
  id: number;
  actorId: string | null;
  /**
   * 218. A name a CREDENTIAL GATE verified — today only the `/sales`
   * operator. NOT a platform identity: there is no profile behind it and
   * nothing to join to, which is why it is a separate field from
   * `actorId` rather than a fallback for it. Read them together: a null
   * `actorId` with an `actorLabel` means a gated operator.
   */
  actorLabel: string | null;
  actorRole: string | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  reason: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
};

// ── Notifications ─────────────────────────────────────────────────────
export type NotificationStatus = "pending" | "sent" | "failed";

export type NotificationRecord = {
  id: number;
  userId: string;
  eventType: string;
  entityId: string;
  channel: "whatsapp" | "email" | "in_app";
  status: NotificationStatus;
  payload: Record<string, unknown>;
  readAt: string | null;
  sentAt: string | null;
  createdAt: string;
};

export type NotificationPreferences = {
  preferredChannel: "whatsapp" | "email";
  marketingOptIn: boolean;
  feedOptIn: boolean;
  /** 251: the person's master pause for every OPTIONAL notice, follows included. */
  optionalPaused: boolean;
};

// ── Campaigns and peer invites (the moat mechanic) ────────────────────
export type CampaignStatus =
  | "gathering_learners"
  | "open_to_mentors"
  | "mentor_accepted"
  | "expired"
  | "cancelled";

export type Campaign = {
  id: string;
  originatorId: string;
  title: string;
  verticalKey: string;
  description: string | null;
  /** Integer paise (rule 1). Fixed for everyone, locked on mentor accept. */
  perLearnerPaise: number;
  /** Pooled value that makes the campaign worth a mentor's time. Paise. */
  viabilityPaise: number;
  floorLearners: number;
  status: CampaignStatus;
  mentorId: string | null;
  mentorOutline: string | null;
  expiresAt: string;
  createdAt: string;
  /**
   * 148. A pool is discoverable BY DESIGN — that visibility is what attracts
   * a partner — so unlike a class this is set by staff only, on a complaint.
   */
  visibility: SessionVisibility;
  /**
   * 014 + 265. Who started it — a learner, or a partner gathering a group
   * someone else will teach. Written at creation from the creator's active
   * role; the database refuses `mentor` from anybody who is not a partner.
   * Absent (null/undefined) means "not readable here", never "learner".
   */
  origin?: CampaignOrigin | null;
  /** 311. Private control identities; never included in public catalogue projections. */
  campaignOwnerId?: string | null;
  teachingLeadId?: string | null;
  mentorSlots?: number;
};

export type CampaignOrigin = "learner" | "mentor";

/** 265. One partner's offer to teach a pool, as its creator sees it. */
export type PoolPartnerOffer = {
  id: string;
  partnerId: string;
  partnerName: string | null;
  verifiedTitle: string | null;
  outline: string;
  status: "open" | "withdrawn" | "chosen" | "closed";
  createdAt: string;
  /** A live credential in THIS pool's track. `general` carries none (026). */
  holdsTrackCredential: boolean;
  invited: boolean;
};

/** 265. A partner the creator asked to offer. */
export type PoolPartnerInvite = {
  partnerId: string;
  partnerName: string | null;
  username: string | null;
  invitedAt: string;
  offered: boolean;
};

/**
 * 265. What a signed-in viewer may do about who teaches a pool — from
 * `pool_partner_view`, so the page and the database cannot disagree.
 */
export type PoolPartnerView = {
  campaignId: string;
  /** The creator chooses (enablePoolPartnerChoice, platform-wide). */
  choiceMode: boolean;
  status: CampaignStatus;
  deadlinePassed: boolean;
  isCreator: boolean;
  /** The creator or a committed member: never this pool's partner. */
  inPool: boolean;
  isPartner: boolean;
  /** Why the viewer may not teach it (an error code), or null. */
  refusal: string | null;
  canAccept: boolean;
  canOffer: boolean;
  canChoose: boolean;
  canInvite: boolean;
  invitedMe: boolean;
  myOffer: { id: string; outline: string; status: string; createdAt: string } | null;
  offers: PoolPartnerOffer[];
  invites: PoolPartnerInvite[];
};

/** A campaign plus the aggregates every surface needs. Never exposes
 *  individual member identities — Feature 16, privacy scenario. */
export type CampaignSummary = Campaign & {
  learnerCount: number;
  pooledPaise: number;
  viable: boolean;
  /**
   * ⚠️  WHO ACCEPTED, AND WHAT THEY CLEARED. NULL UNTIL ONE HAS.
   *
   *     A card reading only "Learning Partner assigned" names nobody — and
   *     on a product whose premise is that a verified recent qualifier runs
   *     the session, WHICH qualifier is the entire decision. `mentorId` was
   *     already on the row; nothing resolved it to a person.
   */
  mentorName: string | null;
  mentorVerifiedTitle: string | null;
  /** When the resulting class runs, once one exists. */
  scheduledAt: string | null;
  /**
   * ⚠️  HOW MUCH OF THE PROGRAMME IS STILL AHEAD.
   *
   *     Most important on a LATE JOIN, which is exactly when a card is least
   *     honest without it: "Learning Partner assigned · ₹1,299" on a
   *     five-part course that is three parts in tells somebody they are
   *     buying five parts. `null` when the class has no parts, which is not
   *     the same as zero remaining.
   */
  partsTotal: number | null;
  partsRemaining: number | null;
};

/**
 * Private, privacy-thresholded reach for one campaign. This never contains a
 * viewer id, name, profile field, precise event time, or raw interest.
 */
export type CampaignCreatorReach = {
  /** False until there are enough delayed, unique signed-in viewers to share safely. */
  sampleReady: boolean;
  /** Unique campaign-detail viewers in the fixed 30-day window, or withheld. */
  uniqueViews: number | null;
  /** Broad role mix. Keys are deliberately closed, not profile role text. */
  viewerKinds: Array<{ key: "learner" | "verified_mentor"; count: number }>;
  /**
   * Specific, admin-approved learning or verified-credential segments (for
   * example `Preparing for BPSC`). Never a raw skill, title, or background.
   */
  segments: Array<{ key: string; label: string; count: number }>;
  /** Fixed delayed observation boundary, not a viewer-event timestamp. */
  updatedAt: string;
};

/**
 * 158. One row of the staff refund matrix.
 *
 * Most specific wins: a subject's own row, then any group it belongs to
 * (the stricter, if two), then the single platform row. `null` on a tier
 * list or a rail means inherit rather than "none".
 */
export type RefundGrant = {
  id: string;
  scope: "platform" | "mentor" | "mentor_group" | "institution" | "institution_group";
  /** Null only for the platform row. */
  subjectId: string | null;
  /** One label whichever kind of subject it is — resolved in SQL. */
  subjectName: string;
  canInitiate: boolean;
  canSetPolicy: boolean;
  allowedTiers: string[] | null;
  defaultRefundRail: "cash" | "credit" | null;
  allowLearnerRailChoice: boolean | null;
  reason: string;
  updatedAt: string | null;
};

/**
 * 159. One entry in a learner's store-credit ledger.
 *
 * `deltaPaise` is signed — positive adds, negative spends. The balance is
 * the sum of these and is never stored anywhere, because a stored balance
 * plus a ledger is two sources of truth for money.
 */
export type CreditLedgerEntry = {
  id: string;
  deltaPaise: number;
  kind: "refund_credit" | "spend" | "expiry" | "admin_adjustment" | "promotional";
  reason: string;
  /** Null never expires. An expiry is a negative entry, never a deletion. */
  expiresAt: string | null;
  createdAt: string | null;
};

/**
 * 156. How a cohort admits people.
 *
 * Only `open_code` and `approval` are honoured today. The other three are
 * reserved so that adding one is a new VALUE rather than a new table —
 * each needs a real sub-feature underneath (a roster import, or
 * domain-ownership proof), and shipping a checkbox for them would be a lie.
 */
export type CohortJoinMethod =
  | "open_code" | "approval" | "phone_roster" | "email_allowlist" | "email_domain";

export type CohortJoinPolicy = {
  policyId: string;
  method: CohortJoinMethod;
  /** The role this door admits — a property of the door, not the person. */
  memberRole: CohortMemberRole;
  /** Null for `approval`, which has nothing to hand out. */
  code: string | null;
  maxUses: number | null;
  uses: number;
  expiresAt: string | null;
  active: boolean;
  createdAt: string | null;
};

export type CohortJoinEvent = {
  userId: string;
  fullName: string | null;
  method: CohortJoinMethod;
  memberRole: CohortMemberRole;
  outcome: "joined" | "pending_approval" | "refused";
  /** Only ever populated for a refusal, and only visible to staff. */
  reason: string | null;
  createdAt: string | null;
};

export type CampaignMember = {
  campaignId: string;
  userId: string;
  invitedBy: string | null;
  inviteDepth: number;
  joinedAt: string;
};

export type InviteStatus = "sent" | "accepted" | "declined" | "expired";

export type CampaignInvite = {
  id: string;
  campaignId: string;
  token: string;
  inviterId: string;
  inviteeId: string | null;
  inviteeContact: string | null;
  status: InviteStatus;
  depth: number;
  expiresAt: string;
  createdAt: string;
};

/**
 * What `/invite/[token]` may know about an invite, for a viewer who is
 * very often SIGNED OUT — which is the normal case on an invite link.
 *
 * ⚠️  DELIBERATELY NOT `CampaignInvite`. That type carries `inviterId`,
 *     `inviteeId` and `inviteeContact` — the last being a raw phone number
 *     or email — and the invite page is reachable by anybody holding a URL.
 *     Migration 261 projects these FOUR fields and nothing else (223 had
 *     two); widening this type means widening that function, which asserts
 *     its key count in its own proof precisely to make that deliberate.
 *
 * 261:
 *   · `accepted` is its own verdict — a link somebody already used must not
 *     read as fresh to the next person who opens it.
 *   · `campaignId` is set for EVERY verdict but `not_found`, so an expired or
 *     declined invite can still lead to a pool that is open. Pools are
 *     public reading by design.
 *   · `poolOpen`: the pool still takes joiners (gathering or open to
 *     partners, not past its own date). Always false for `not_found`.
 *   · `inviterFirstName`: one word, or null when the inviter must not be
 *     introduced (no active role, suspended/revoked, leaving, or a "name"
 *     that is an email or phone). Never a surname, id or contact.
 */
export type InviteVerdict = "valid" | "accepted" | "expired" | "declined" | "not_found";

export type InvitePreview = {
  verdict: InviteVerdict;
  campaignId: string | null;
  poolOpen: boolean;
  inviterFirstName: string | null;
};

export type CampaignWaitingResource = {
  id: string;
  kind: "intro" | "resource" | "checklist" | "link";
  title: string;
  url: string | null;
  note: string | null;
  sortOrder: number;
  createdAt: string;
  canManage: boolean;
};

export type CampaignWaitingQuestion = {
  id: string;
  body: string;
  votes: number;
  voted: boolean;
  createdAt: string;
  canModerate: boolean;
};

export type CampaignWaitingRoom = {
  campaignId: string;
  status: CampaignStatus;
  resources: CampaignWaitingResource[];
  questions: CampaignWaitingQuestion[];
  canManage: boolean;
};

// ── Creator-authored FAQ, read before joining (214) ───────────────────
//
// ⚠️  NOT CampaignWaitingQuestion, and not SessionQuestion. Those two
//     carry a question INWARD from somebody already committed. This one
//     goes OUTWARD to a stranger deciding whether to join at all, and a
//     signed-out visitor can read it.
export type FaqAuthorRole = "originator" | "partner";
export type FaqReviewStatus = "published" | "pending_review" | "hidden";

export type FaqEntry = {
  id: string;
  question: string;
  answer: string;
  authorRole: FaqAuthorRole;
  sortOrder: number;
  reviewStatus: FaqReviewStatus;
  /** Why it is waiting for a person. Shown to its author, never publicly. */
  reviewReason: string | null;
  createdAt: string;
  mine: boolean;
};

/** The facts the four generated system entries are composed from. */
export type FaqFactsRow = {
  free: boolean;
  pricePaise: number;
  scheduledAt: string | null;
  timezone: string | null;
  durationMinutes: number | null;
  mode: string | null;
  partnerName: string | null;
  verifiedTitle: string | null;
  refundTier: string | null;
  refundFarHours: number | null;
  refundNearHours: number | null;
  refundBpsFar: number | null;
  refundBpsMid: number | null;
  refundBpsNear: number | null;
  refundBpsNoShow: number | null;
  nonDeliveryBps: number;
  certificatesEnabled: boolean;
};

export type FaqForParent = {
  found: boolean;
  parent: "campaign" | "session" | null;
  enabled: boolean;
  authorRole: FaqAuthorRole | null;
  canManage: boolean;
  /** A paid order exists, so existing answers are frozen. Adding stays open. */
  locked: boolean;
  facts: FaqFactsRow;
  entries: FaqEntry[];
};

export type FaqEntryForReview = {
  id: string;
  question: string;
  answer: string;
  reviewReason: string | null;
  createdAt: string;
  authorRole: FaqAuthorRole;
  campaignId: string | null;
  sessionId: string | null;
  parentTitle: string | null;
};

// ── Private advisory / consulting (052) ───────────────────────────────
export type AdvisoryKind =
  | "career_advisory"
  | "portfolio_review"
  | "mock_interview"
  | "onboarding_readiness";

export type AdvisoryStatus =
  | "open" | "accepted" | "scheduled" | "declined" | "cancelled" | "completed";

export type AdvisoryRequest = {
  id: string;
  learnerId: string;
  learnerName: string | null;
  preferredPartnerId: string | null;
  preferredPartnerName: string | null;
  acceptedBy: string | null;
  acceptedPartnerName: string | null;
  sessionId: string | null;
  kind: AdvisoryKind;
  title: string;
  goal: string;
  contextSummary: string | null;
  joiningDate: string | null;
  desiredStartAt: string | null;
  timezone: string;
  language: Language;
  mode: SessionMode;
  durationMinutes: number;
  budgetMaxPaise: number;
  visibility: "selected_partner" | "verified_partners";
  partnerNote: string | null;
  status: AdvisoryStatus;
  createdAt: string;
  updatedAt: string;
};

// ── Sessions, attendance and ratings ──────────────────────────────────
/**
 * Every state the `sessions.status` CHECK allows.
 *
 * ⚠️  This union used to omit `confirmed`, `mentor_no_show` and
 *     `not_held` — added by migrations 014 and 015 and never reflected
 *     here. Nothing caught it because no exhaustive switch existed yet;
 *     the first one written would have silently missed three cases.
 */
export type SessionStatus =
  | "scheduled" | "confirmed" | "live" | "completed"
  | "cancelled" | "mentor_no_show" | "not_held";
export type SessionMode = "video" | "audio" | "text";
export type SeatStatus = "reserved" | "confirmed" | "released";

/**
 * 148. Ordered from most open to least, which is the order the narrowing
 * rule in `set_session_visibility` depends on.
 */
export type SessionVisibility = "public" | "unlisted" | "roster";

export type Session = {
  id: string;
  campaignId: string | null;
  mentorId: string;
  title: string;
  verticalKey: string;
  description: string | null;
  /** Integer paise. 0 IS the free case — there is no separate boolean. */
  pricePaise: number;
  mode: SessionMode;
  language: Language;
  /** UTC instant. Always rendered with BOTH zones — see <SessionTime>. */
  scheduledAt: string;
  durationMinutes: number;
  /** IANA name, never an offset. */
  timezone: string;
  floorLearners: number;
  capacity: number;
  status: SessionStatus;
  /**
   * Who may find it (migration 148).
   *
   * `unlisted` is absent from every listing but readable by anyone with the
   * link — obscurity, not a boundary. `roster` is the one with a real
   * guarantee, enforced by RLS. Declared on the domain type rather than left
   * to the row shape because a listing query that forgets to filter is the
   * whole failure mode, and TypeScript can at least make the field visible
   * to whoever writes the next one.
   */
  visibility: SessionVisibility;
  meetingLink: string | null;
  completedAt: string | null;
  /**
   * When the mentor actually turned up.
   *
   * ⚠️  `sessions.mentor_joined_at` has existed since migration 015 and was
   *     never mapped onto this type — the same drift that hid `confirmed`
   *     and `charged_back`. It is THE field that distinguishes delivery from
   *     a no-show, so nothing that reasons about attendance can be correct
   *     without it.
   */
  mentorJoinedAt: string | null;
  createdAt: string;
  /** User-facing format. Internal role naming stays unchanged. */
  engagementKind: "class" | AdvisoryKind;
  /** Present when this one-to-one session came from an advisory request. */
  advisoryRequestId: string | null;
  /** V13 delivery template; class is the backwards-compatible default. */
  experienceType: ExpertiseExperienceType;
  /**
   * 032. Null for an ordinary session. When set, this occurrence shares a
   * definition with others under `seriesId` — each row is still independently
   * dated, enrollable and cancellable; only discovery collapses them.
   */
  seriesId: string | null;
  /** 1-based position within the series. Null exactly when `seriesId` is. */
  seriesIndex: number | null;
};

export type SessionSummary = Session & {
  free: boolean;
  enrolledCount: number;
  attendedCount: number;
  seatsLeft: number;
  /** Enough learners to run. Headcount, which is what free campaigns need. */
  meetsFloor: boolean;
};

export type SessionParticipant = {
  sessionId: string;
  userId: string;
  seatStatus: SeatStatus;
  attended: boolean;
  joinedAt: string | null;
  enrolledAt: string;
  /** Reset to `pending` whenever the session is rescheduled — a time you
   *  agreed to is not a time you have agreed to. */
  response: "pending" | "accepted" | "withdrawn";
  /** Always false while every session is free. The payments hook. */
  refundRequired: boolean;
  /**
   * 188. When this hold lapses. Null on a confirmed seat — it is theirs —
   * and on a released one.
   *
   * ⚠️  AN EXPIRED HOLD MUST NOT COUNT TOWARD CAPACITY, whether or not the
   *     sweep has run. Otherwise a paused scheduler makes a class falsely
   *     appear full, which is the phantom sell-out 188 exists to prevent.
   */
  reservedUntil: string | null;
};

export type JoinWindowMode = "auto" | "manual";

export type SessionJoinWindow = {
  id: string;
  sessionId: string;
  mode: JoinWindowMode;
  opensAt: string;
  closesAt: string;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
};

export type JoinRequestStatus = "pending" | "approved" | "declined" | "auto_admitted" | "cancelled";

export type SessionJoinRequest = {
  id: string;
  sessionId: string;
  learnerId: string;
  status: JoinRequestStatus;
  requestedAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
  declineReason: string | null;
  createdAt: string;
};

// ── Payments (integer paise throughout — rule 1) ──────────────────────
export type PaymentStatus =
  | "created" | "attempted" | "paid_held" | "released"
  | "refunded" | "partially_refunded" | "failed" | "cancelled"
  // Migration 020. The bank pulled the payment back — distinct from a
  // refund, which is us returning it.
  | "charged_back";

/**
 * Mirrors an order the AGGREGATOR owns. `paid_held` means the aggregator
 * is holding the funds — we never do, and there is deliberately no field
 * here for a balance of ours.
 */
export type PaymentOrder = {
  id: string;
  sessionId: string | null;
  campaignId: string | null;
  /** The primary beneficiary. See `order_beneficiaries` for all seats. */
  learnerId: string;
  /**
   * Who PAID. Usually equals `learnerId` — but in Indian exam prep it is
   * often a parent, and a refund returns here rather than to the learner.
   */
  payerUserId: string;
  mentorId: string;
  gatewayOrderId: string | null;
  /** Razorpay payment id captured from a signed webhook; required for refunds. */
  gatewayPaymentId: string | null;
  gateway: string;
  amountPaise: number;
  platformFeePaise: number;
  mentorAmountPaise: number;
  status: PaymentStatus;
  refundedPaise: number;
  paidAt: string | null;
  releasedAt: string | null;
  createdAt: string;
};

export type Refund = {
  id: string;
  orderId: string;
  amountPaise: number;
  reason: string;
  status: "pending" | "processed" | "failed";
  gatewayRefundId: string | null;
  createdAt: string;
  gatewaySubmitState?: "queued" | "retry_due" | "submitted" | "completed" | "exhausted" | "awaiting_payment_id";
  gatewaySubmitAttempts?: number;
  gatewaySubmitMaxAttempts?: number;
  lastGatewaySubmitAt?: string | null;
  nextGatewaySubmitAt?: string | null;
  gatewaySubmitError?: string | null;
};

/**
 * 267. A refund finance must watch:
 *
 *   awaiting_payment_id           owed and reserved, waiting for the order's
 *                                 captured payment id before it can be sent
 *   exhausted_without_payment_id  138 spent its attempts on that missing id
 *   second_capture                a second charge on a paid order, being
 *                                 given back against its own payment
 */
export type StrandedRefund = {
  refundId: string;
  kind: "awaiting_payment_id" | "exhausted_without_payment_id" | "second_capture";
  /** The payment a second charge's refund goes back against; null otherwise. */
  refundPaymentId: string | null;
  orderId: string;
  amountPaise: number;
  status: string;
  state: string;
  lastError: string | null;
  attempts: number;
  createdAt: string;
  waitingSince: string;
  sessionId: string | null;
  learnerId: string | null;
  orderStatus: string | null;
  gatewayOrderId: string | null;
  /** True once the id has arrived; the refund then returns to the queue. */
  paymentReferenceKnown: boolean;
};

export type Payout = {
  id: string;
  mentorId: string;
  sessionId: string | null;
  /** Which order this tranche is drawn from. Payouts are counted per order. */
  orderId: string | null;
  /** GROSS. `netPaise` is what the aggregator actually sends. */
  amountPaise: number;
  tranche: number;
  status: "pending" | "processing" | "paid" | "failed";
  createdAt: string;
  paidAt: string | null;
  failureReason: string | null;
  attempts: number;
  maxAttempts: number;
  nextRetryAt: string | null;
  tdsPaise: number;
  netPaise: number;
  /** Retries are exhausted. It stays attributable; it belongs in the queue. */
  exhausted: boolean;
  /** 283. How this payout reaches the partner, fixed when it was released. */
  payoutMethod: PayoutMethod;
};

export type Invoice = {
  id: string;
  orderId: string;
  invoiceNumber: string;
  learnerId: string;
  amountPaise: number;
  platformFeePaise: number;
  issuedAt: string;
  /** Null on an invoice issued before tax configuration existed. */
  taxableValuePaise: number | null;
  taxRateBps: number | null;
  taxAmountPaise: number | null;
  sacCode: string | null;
  gstin: string | null;
  /**
   * 284. The business model this invoice was ISSUED under — who it names as
   * the seller. Never the live switch: an issued invoice is immutable. Null
   * only on a row that predates the stamp (the mock).
   */
  businessModel: "marketplace" | "seller" | null;
};

/** 284. The published contact details. Null means "not shown". */
export type ContactSettings = {
  supportEmail: string | null;
  supportPhone: string | null;
  postalAddress: string | null;
};

/** An opaque gateway reference — never an account number or PAN (rule 9). */
export type PayoutAccount = {
  userId: string;
  gatewayAccountRef: string;
  gateway: string;
  kycStatus: "pending" | "verified" | "rejected";
  kycNote: string | null;
  /** True while a recovery case is open against this mentor. */
  payoutsHeld: boolean;
  holdReason: string | null;
};

export type PayoutOnboardingStatus =
  | "requested" | "awaiting_provider" | "linked" | "rejected" | "cancelled";

export type PayoutOnboardingRequest = {
  id: string;
  status: PayoutOnboardingStatus;
  provider: "razorpay";
  mentorNote: string | null;
  operatorNote: string | null;
  kycStatus: "pending" | "verified" | "rejected" | null;
  requestedAt: string;
  updatedAt: string;
  resolvedAt: string | null;
};

export type AdminPayoutOnboardingRequest = PayoutOnboardingRequest & {
  mentorId: string;
  mentorName: string | null;
  mentorUsername: string | null;
};

// ── Support centre (migration 035) ───────────────────────────────────
export type SupportCategory =
  | "general" | "account" | "payments" | "class" | "mentor"
  | "safety" | "technical" | "in_person_request"
  | "mentor_replacement" | "learner_seat_transfer";
export type SupportStatus = "open" | "waiting_on_user" | "waiting_on_support" | "closed";
export type SupportConversation = {
  id: string;
  userId: string | null;
  guestName: string | null;
  guestEmail: string | null;
  category: SupportCategory;
  subject: string;
  status: SupportStatus;
  priority: "low" | "normal" | "high" | "urgent";
  context: Record<string, unknown>;
  assignedTo: string | null;
  lastMessageAt: string;
  createdAt: string;
  updatedAt: string;
};
/**
 * `not_applicable` covers almost every row — only a staff reply on a
 * no-account (guest) conversation ever touches an email provider at all.
 */
export type SupportEmailDeliveryStatus =
  | "not_applicable" | "pending" | "accepted" | "delivered" | "failed" | "bounced";
export type SupportMessage = {
  id: string;
  conversationId: string;
  senderKind: "user" | "admin" | "bot" | "system";
  senderId: string | null;
  body: string;
  createdAt: string;
  emailDeliveryStatus: SupportEmailDeliveryStatus;
  emailDeliveryError: string | null;
  emailDeliveryAttemptedAt: string | null;
  emailDeliveryAttemptCount: number;
  emailDeliveryProviderId: string | null;
  emailDeliveryNextRetryAt: string | null;
  emailDeliveryLastEventAt: string | null;
};
export type SupportFaq = {
  key: string;
  category: string;
  question: string;
  answer: string;
  keywords: string[];
  href: string | null;
  enabled: boolean;
  sortOrder: number;
};

// ── Disputes (F23) ────────────────────────────────────────────────────
export type DisputeStatus =
  | "gathering" | "open" | "upheld_mentor" | "upheld_learners" | "withdrawn" | "expired";

export type Dispute = {
  id: string;
  sessionId: string;
  /** The ONLY tranche this holds. Earlier released tranches are untouched. */
  tranche: number;
  deliverableId: string | null;
  status: DisputeStatus;
  paidLearners: number;
  votes: number;
  /** How many votes a majority needs, from the snapshot on the row. */
  votesNeeded: number;
  openedAt: string | null;
  resolution: string | null;
  resolvedAt: string | null;
  createdAt: string;
};

export type Milestone = {
  id: string;
  sessionId: string;
  label: string;
  sortOrder: number;
  tranche: number | null;
  completedAt: string | null;
  completedBy: string | null;
  /**
   * 258. The part (`session_chapters`) this milestone covers, or null. When
   * set, it can be marked delivered only after THAT part began; when null,
   * after the class began (255).
   */
  chapterId: string | null;
};

/**
 * 266. What a partner may still change about a class's payment stages, as
 * the database decides it (`payment_stage_locks`). Read fail-closed: a
 * missing fact maps to "locked".
 */
export type PaymentStageAuthoring = {
  classBegun: boolean;
  moneyHeld: boolean;
  stageSettled: boolean;
  stageCount: number;
  maxStages: number;
  /** Add a stage (allowed after payment, until the class begins). */
  canAdd: boolean;
  /** Rename, move or remove (closed once a learner has paid). */
  canRestructure: boolean;
  /** Say which part a stage covers (until the class begins). */
  canLink: boolean;
  lockedBy: "class_begun" | "stage_settled" | "money_held" | "stage_limit" | null;
};

/** 266. A class's payment stages in display order, and what may still change. */
export type PaymentStageSnapshot = {
  stages: Milestone[];
  authoring: PaymentStageAuthoring;
};

// ── Chargebacks and recovery ──────────────────────────────────────────
export type Chargeback = {
  id: string;
  orderId: string;
  gatewayChargebackId: string;
  amountPaise: number;
  reason: string;
  status: "received" | "representing" | "won" | "lost";
  /** True when funds had already left for the mentor — the expensive case. */
  afterRelease: boolean;
  evidence: Record<string, unknown>;
  evidenceSubmittedAt: string | null;
  receivedAt: string;
};

export type RecoveryCase = {
  id: string;
  mentorId: string;
  chargebackId: string;
  amountPaise: number;
  status: "open" | "recovered" | "written_off" | "waived";
  exposurePaise: number;
  note: string | null;
  createdAt: string;
  resolvedAt: string | null;
};

// ── Tax (F30) ─────────────────────────────────────────────────────────
/**
 * Resolved from `tax_rates`, never from a literal. `tax.test.ts` fails the
 * build if a rate, SAC code, TDS section or threshold appears inline in
 * application code.
 */
export type TaxRate = {
  kind: "gst" | "tds";
  code: string;
  label: string;
  rateBps: number;
  thresholdPaise: number | null;
  effectiveFrom: string;
  note: string | null;
};

export type TaxIdentity = {
  legalName: string | null;
  gstin: string | null;
  address: string | null;
  placeOfSupplyStateCode: string | null;
};

export type TdsEntry = {
  id: string;
  mentorId: string;
  payoutId: string | null;
  financialYear: string;
  grossPaise: number;
  tdsPaise: number;
  section: string;
  rateBps: number;
  cumulativeGrossPaise: number;
  createdAt: string;
};

/** Below the threshold this carries a reason, not a silent zero. */
export type TdsCalculation = {
  grossPaise: number;
  tdsPaise: number;
  netPaise: number;
  section: string | null;
  rateBps: number;
  thresholdPaise: number | null;
  cumulativeGrossPaise: number;
  financialYear: string;
  thresholdCrossed: boolean;
  reason: string;
};

// ── Reconciliation ────────────────────────────────────────────────────
export type DiscrepancyKind =
  | "missed_webhook" | "phantom_order" | "amount_mismatch" | "unrecorded_refund";

export type ReconciliationRun = {
  id: string;
  runDate: string;
  gateway: string;
  compared: number;
  matched: number;
  discrepancies: number;
  status: "running" | "clean" | "discrepancies_found" | "failed";
  startedAt: string;
  finishedAt: string | null;
};

export type Discrepancy = {
  id: string;
  runId: string;
  orderId: string | null;
  gatewayOrderId: string | null;
  kind: DiscrepancyKind;
  ourState: string | null;
  theirState: string | null;
  ourAmountPaise: number | null;
  theirAmountPaise: number | null;
  status: "open" | "escalated" | "resolved";
  resolution: string | null;
  resolvedAt: string | null;
  escalatedAt: string | null;
  createdAt: string;
};

// ── Refund policy tiers (F23 completion) ──────────────────────────────
export type RefundTier = "flexible" | "standard" | "strict";

export type RefundPolicy = {
  id: string;
  tier: RefundTier;
  label: string;
  description: string;
  /** Hours before the start where the "far" band begins. */
  farHours: number;
  nearHours: number;
  refundBpsFar: number;
  refundBpsMid: number;
  refundBpsNear: number;
  refundBpsNoShow: number;
  /**
   * Always 10000. Not configurable, by CHECK constraint — if the session
   * did not happen the money goes back, whatever the tier says.
   */
  nonDeliveryBps: number;
  version: number;
  effectiveFrom: string;
};

export type UserPolicyOverride = {
  userId: string;
  allowedTiers: RefundTier[];
  reason: string;
  createdAt: string;
};

/** Immutable once written — what the learner agreed to at checkout. */
export type OrderRefundPolicy = {
  orderId: string;
  tier: RefundTier;
  policyId: string;
  acknowledgedAt: string;
};

/**
 * Why a refund is being computed.
 *
 * The first five are NON-DELIVERY and always refund in full. Only the last
 * two consult the tier.
 */
export type RefundSituation =
  | "mentor_cancelled"
  | "pool_not_filled"
  | "mentor_no_show"
  | "not_held"
  | "platform_cancelled"
  | "partial_delivery"
  | "learner_withdrawal"
  | "learner_no_show";

export type RefundReasonCode =
  | "policy_withdrawal"
  | "non_delivery"
  | "partial_delivery"
  | "chargeback"
  | "admin_discretion";

/**
 * What a learner gets back, and why — computed, so the withdrawal screen
 * can state the exact figure before the confirm button rather than
 * describing it in prose.
 */
export type RefundQuote = {
  refundPaise: number;
  refundBps: number;
  reasonCode: RefundReasonCode;
  /** False whenever the tier was bypassed — non-delivery or pro-rata. */
  tierConsulted: boolean;
  tier: RefundTier | null;
  band: string | null;
  /** Plain-language explanation, safe to show a learner. */
  basis: string;
  milestonesTotal: number | null;
  milestonesDelivered: number | null;
  /**
   * 264. What may still go back under the policy: the order's base less
   * refunds already PENDING or paid under it. The most generous terms
   * (tiers off) lift to this, never to the paid amount — a pending refund
   * is money already promised. Null from a driver that predates 264.
   */
  roomPaise: number | null;
  /** 264. Policy refunds already pending or paid on this order. */
  alreadyRefundedPaise: number | null;
};

// ── Earnings statement (Sprint 7 G2) ──────────────────────────────────
/**
 * What a mentor's accountant asks for. Gross, fees, TDS, net, and the
 * platform's own registration details.
 *
 * The total is checked against `tds_ledger` before this is produced — a
 * statement that quietly disagrees with the ledger is worse than none,
 * because somebody files a return on it.
 */
export type EarningsStatement = {
  mentorId: string;
  financialYear: string;
  grossPaise: number;
  platformFeePaise: number;
  tdsPaise: number;
  netPaise: number;
  /** Null until the entity is registered. Never a placeholder. */
  legalName: string | null;
  gstin: string | null;
  tan: string | null;
  payouts: {
    payoutId: string;
    paidAt: string;
    sessionId: string | null;
    sessionTitle: string | null;
    grossPaise: number;
    tdsPaise: number;
    netPaise: number;
  }[];
};

// ── Deletion with money in flight (Sprint 7 G3) ───────────────────────
/**
 * A queued deletion is NOT a refused one. `accepted` is always true; the
 * status says whether anything must settle first, and `blockers` say what
 * in the user's own terms.
 */
export type DeletionState = {
  requestId: string;
  status: "queued" | "blocked" | "ready" | "completed" | "cancelled";
  accepted: true;
  blockers: { kind: string; detail: string; until: string }[];
  earliestCompletion: string | null;
};

// ── Credentials and topics (Sprint 7 G1 + open topics) ────────────────
/**
 * One verified domain. A mentor may hold several — a BPSC qualifier who
 * also cleared CUET holds two, and publishing is gated per domain.
 *
 * `verifiedTitle` is immutable per credential: re-approving one domain
 * never rewrites another.
 */
export type MentorCredential = {
  domain: string;
  verifiedTitle: string;
  approvedAt: string;
};

/**
 * Free text somebody typed, normalised to a slug.
 *
 * NOT a vertical. A vertical is a curated track the platform operates and
 * gates; a topic carries no operational promise, so anyone can create one.
 * That separation is what lets a learner ask for help with "pointers in C"
 * without the platform claiming to run a C track.
 */
export type Topic = {
  slug: string;
  label: string;
  /** How many mentors, learners and sessions reference it. */
  usageCount: number;
};

// ── Payer ≠ learner, multi-seat (Sprint 6 B2) ─────────────────────────
/**
 * A link a learner sends to whoever is paying — usually a parent.
 *
 * The token is the capability. There is no way to look one up by learner,
 * so a guessed session id reveals nothing.
 */
// ── Phase D (migration 028) ───────────────────────────────────────────

/**
 * A question asked before a session.
 *
 * `askerName` and `askerId` are BOTH null on an anonymous question. That
 * is the projection's doing, not the caller's — nothing outside
 * `list_questions` reads `session_questions.asked_by`, because RLS grants
 * whole rows and cannot blank a column.
 */
export type SessionQuestion = {
  id: string;
  body: string;
  anonymous: boolean;
  askerName: string | null;
  askerId: string | null;
  upvotes: number;
  answer: string | null;
  answeredAt: string | null;
  /** Whether the CURRENT viewer has upvoted it. */
  voted: boolean;
  /** Participant question or a public question asked before joining. */
  kind: "participant" | "pre_join";
  /** True only for the signed-in asker. */
  mine: boolean;
  /** Server-computed permission; the button must not guess. */
  canVote: boolean;
  moderationStatus: "visible" | "hidden";
  createdAt: string;
};

export type SessionQuestionSettings = {
  preJoinEnabled: boolean;
  maxOpenPerLearner: number;
};

/**
 * An attendance certificate. Every field is a snapshot taken at issue.
 *
 * Nothing here is joined at read time on purpose: a certificate is a claim
 * about a moment, and somebody has already shown it to someone. A mentor
 * renaming themselves must not silently restate a certificate in the
 * wild.
 */
export type Certificate = {
  id: string;
  sessionId: string;
  /** The public handle. Type-able off a printout. */
  code: string;
  learnerName: string;
  sessionTitle: string;
  mentorName: string;
  mentorTitle: string;
  verticalKey: string;
  sessionDate: string;
  durationMinutes: number;
  issuedAt: string;
};

/** What a public verification returns — the claim, and nothing else. */
export type CertificateClaim = Omit<Certificate, "id" | "sessionId" | "code">;

/** A stronger claim than an attendance certificate. Issued only after a
 * completed session, recorded attendance, a passed assessment, evidence and
 * an explicit Learning Partner endorsement. */
export type SkillCredentialClaim = {
  valid: boolean;
  learnerName: string;
  skillName: string;
  sessionTitle: string;
  assessmentTitle: string;
  mentorName: string;
  mentorTitle: string;
  verticalKey: string;
  scoreBps: number;
  passBps: number;
  projectTitle: string;
  evidenceUrl: string;
  criteriaText: string;
  mentorEndorsement: string;
  issuedAt: string;
};

export type SkillCredential = SkillCredentialClaim & {
  id: string;
  code: string;
  revoked: boolean;
};

export type OpenBadgeMetadataPreview = {
  preview: true;
  standard: "Open Badges 3.0";
  warning: string;
  credential: Record<string, unknown>;
};

export type ReferralStatus = "pending" | "qualified" | "rewarded" | "void";

export type Referral = {
  id: string;
  referredId: string;
  referredName: string | null;
  status: ReferralStatus;
  /** Integer paise. Zero until the referred learner actually attends. */
  rewardPaise: number;
  qualifiedAt: string | null;
  createdAt: string;
};

/**
 * A search result that carries its own justification.
 *
 * `rankReasons` is not decoration and is not optional — F12 is the reason
 * this type has the field. A ranking that could in principle be explained
 * is not an explained ranking.
 */
export type SessionSearchResult = {
  sessionId: string;
  title: string;
  verticalKey: string;
  language: string;
  pricePaise: number;
  scheduledAt: string;
  timezone: string;
  mentorId: string;
  mentorName: string | null;
  mentorTitle: string;
  enrolled: number;
  capacity: number;
  meetsFloor: boolean;
  score: number;
  rankReasons: string[];
  /**
   * 193. The state the class is actually in — derived from the clock and the
   * seats, never from `sessions.status`, which is routinely stale.
   */
  state: ClassState;
};

export type SearchFilters = {
  query?: string;
  vertical?: string | null;
  language?: string | null;
  maxPricePaise?: number | null;
  freeOnly?: boolean;
  limit?: number;
  /**
   * 193. Absent means "upcoming only" — the behaviour every caller had
   * before, kept because widening it by default would republish every past
   * class into the catalogue.
   */
  states?: ClassState[];
};

// ── Live delivery (migration 029) ─────────────────────────────────────

export type SessionChapter = {
  id: string;
  sessionId: string;
  title: string;
  description: string | null;
  sortOrder: number;
  /** Integer paise. Zero is a free chapter, and a deliberate one. */
  pricePaise: number;
  durationMinutes: number;
};

/**
 * A quote, not a debt.
 *
 * `amountPaise` is snapshotted at request time so the learner is charged
 * what they were shown, even if the mentor reprices afterwards — and it
 * expires, because a frozen price cannot be frozen forever.
 */
export type ChapterQuote = {
  requestId: string;
  amountPaise: number;
  chapters: number;
};

export type ChapterRequest = {
  id: string;
  sessionId: string;
  learnerId: string;
  amountPaise: number;
  status: "quoted" | "paid" | "expired" | "cancelled";
  orderId: string | null;
  expiresAt: string;
  createdAt: string;
  chapterIds: string[];
};

export type LiveProviderUsageReservation = {
  reserved: boolean;
  provider: "cloudflare_realtimekit" | "daily" | "hundred_ms" | "livekit" | "zego";
  periodKey: string;
  reservedMinutes: number;
  usedMinutes: number;
  remainingMinutes: number;
  actualMinutes: number;
  reason?: string;
};

export type LiveRoom = {
  sessionId: string;
  provider: string;
  /** Opaque. The live seam turns this into a short-lived per-person URL. */
  roomRef: string;
  openedAt: string | null;
  closedAt: string | null;
};

/** Media modes the provider may actually grant after feature and budget checks. */
export type LiveMediaMode = "video_audio" | "audio_only" | "text_only";

/**
 * Conservative monthly media reservation. The provider will bill actual
 * participant-minutes; MentorPool reserves the complete scheduled duration
 * so reconnects and concurrent joins cannot push the owner over the cap.
 */
export type MediaBudgetDecision = {
  mediaMode: LiveMediaMode;
  reason: string;
  reservedMinutes: number;
  reservedMicrousd: number;
  usedMicrousd: number;
  budgetMicrousd: number;
};

export type MediaBudgetSnapshot = {
  billingMonth: string;
  monthlyBudgetMicrousd: number;
  videoMicrousdPerMinute: number;
  audioMicrousdPerMinute: number;
  videoSoftLimitBps: number;
  maxReservedMinutesPerPerson: number;
  usedMicrousd: number;
  remainingMicrousd: number;
  videoReservedMinutes: number;
  audioReservedMinutes: number;
  participantReservations: number;
  updatedAt: string;
};

/**
 * Time actually present — which is what earns attendance, and therefore
 * the certificate and the recording. Enrolment is a purchase; this is a
 * fact.
 */
export type LiveAttendee = {
  sessionId: string;
  userId: string;
  firstJoinedAt: string;
  lastSeenAt: string;
  secondsPresent: number;
};

/** Three switches, because "read only" is a distinct and necessary state. */
export type ChatSettings = {
  sessionId: string;
  enabled: boolean;
  /** False → the backlog stays visible, nothing new is accepted. */
  postingEnabled: boolean;
  /** False → learners cannot reply to each other; the mentor still can. */
  repliesEnabled: boolean;
  cooldownSeconds: number;
};

export type ChatMessage = {
  id: string;
  authorId: string;
  authorName: string | null;
  /**
   * Replaced with a placeholder when hidden, unless the reader holds the
   * safety scope. The moderated text never reaches an ordinary client.
   */
  body: string;
  replyTo: string | null;
  hidden: boolean;
  isMentor: boolean;
  createdAt: string;
};

export type PulseSignal =
  | "following" | "too_fast" | "too_slow" | "lost" | "louder" | "repeat_that";

/**
 * ⚠️  THE AGGREGATE, AND ONLY THE AGGREGATE. There is deliberately no
 *     per-user shape here: a learner will not admit to being lost if the
 *     person grading them can see who said it.
 */
export type PulseSummary = {
  total: number;
  signals: { signal: PulseSignal; count: number }[];
};

export type RecordingCaptionTrack = {
  languageCode: string;
  label: string;
  /** A storage PATH. The API signs it only after the recording access check. */
  storagePath: string;
  isDefault: boolean;
};

export type RecordingPlayback = {
  recordingId: string;
  /** A storage PATH. The storage seam signs it at playback (rule 9). */
  storagePath: string;
  availableUntil: string;
  durationSeconds: number | null;
  /** Legacy default track retained for backwards-compatible rows. */
  captionsPath: string | null;
  captionTracks: RecordingCaptionTrack[];
  positionSeconds: number;
  completed: boolean;
  /** Timestamp of the server progress fact used to resolve cross-device conflicts. */
  progressUpdatedAt: string | null;
};

export type RecordingProgress = {
  recordingId: string;
  positionSeconds: number;
  durationSeconds: number | null;
  completed: boolean;
};

export type RecordingUploadPurpose = "recording" | "captions";
export type RecordingUploadStatus = "reserved" | "uploaded" | "published" | "abandoned" | "deleted";
export type RecordingUpload = {
  id: string;
  sessionId: string;
  uploadedBy: string;
  purpose: RecordingUploadPurpose;
  storagePath: string;
  contentType: string;
  sizeBytes: number;
  status: RecordingUploadStatus;
  createdAt: string;
  uploadedAt: string | null;
  publishedAt: string | null;
  abandonedAt: string | null;
  deletedAt: string | null;
};

/** Platform-owned policy used for future recording publications only. */
export type RecordingRetentionSettings = {
  retentionDays: number;
  updatedAt: string | null;
};

/** Service-only work item. Its storage path must never be serialized to a user. */
export type RecordingStorageCleanupJob = {
  jobId: string;
  lockToken: string;
  storagePath: string;
  artifactKind: "video" | "captions";
  attempts: number;
};

/** 294. A recording download is a distinct digital product, never a class seat or payout. */
export type RecordingDownloadOfferStatus =
  | "draft" | "submitted" | "approved" | "paused" | "removed";

export type RecordingDownloadSettings = {
  defaultPricePaise: number | null;
  defaultLicense: string | null;
  configured: boolean;
  updatedAt: string | null;
};

/** Safe per-viewer projection; it contains neither a storage URL nor another buyer's order. */
export type RecordingDownloadOfferState = {
  enabled: boolean;
  available: boolean;
  granted: boolean;
  purchasable: boolean;
  mentorOffer: boolean;
  status: RecordingDownloadOfferStatus | null;
  suggestedPricePaise: number | null;
  pricePaise: number | null;
  licenseVersion: string | null;
  reviewReason: string | null;
};

export type RecordingDownloadAdminOffer = {
  id: string;
  recordingId: string;
  sessionId: string;
  mentorId: string;
  mentorName: string | null;
  sessionTitle: string;
  status: RecordingDownloadOfferStatus;
  suggestedPricePaise: number | null;
  pricePaise: number | null;
  licenseVersion: string | null;
  rightsConfirmedAt: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewReason: string | null;
  createdAt: string;
  updatedAt: string;
  activeGrantCount: number;
};

export type RecordingDownloadOrderStatus = "created" | "captured" | "cancelled";

/** A standalone order for one personal offline copy. Never a class seat. */
export type RecordingDownloadOrder = {
  orderId: string;
  status: RecordingDownloadOrderStatus;
  amountPaise: number;
  gatewayOrderId: string | null;
  gateway: string | null;
};

export type RecordingDownloadGrantStatus = {
  enabled: boolean;
  granted: boolean;
};

/** Service-route-only result. Never serialize its storage path to a client. */
export type RecordingDownloadServerFile = {
  recordingId: string;
  storagePath: string;
};

export type RecordingDownloadGatewayCapture = {
  /** False means the webhook belongs to another commerce domain. */
  matched: boolean;
  duplicate: boolean;
  movedMoney: boolean;
  orderId: string | null;
  grantId: string | null;
};

export type RecordingDownloadGrantRevocation = {
  grantId: string;
  revoked: boolean;
  alreadyRevoked: boolean;
};

// ── Phase G / H / I (migrations 030–032) ──────────────────────────────

/**
 * A file against a session, and usually against a specific milestone.
 *
 * `deliverableId` null means "generally useful" rather than evidence of a
 * particular promise — both exist, and only the second answers a dispute.
 */
export type SessionMaterial = {
  id: string;
  sessionId: string;
  deliverableId: string | null;
  title: string;
  /** A storage PATH. Signed at download time, never stored as a URL. */
  storagePath: string;
  contentType: string | null;
  sizeBytes: number | null;
  uploadedBy: string | null;
  createdAt: string;
};

export type ReviewReport = {
  id: string;
  ratingId: string;
  reporterId: string;
  reason: string;
  detail: string | null;
  status: "open" | "upheld" | "dismissed";
  createdAt: string;
};

/**
 * An open report, enriched with the review it targets — everything a
 * safety admin needs to decide, MINUS who reported it. `reporterId` is
 * deliberately absent: the whole point of the reporting flow is that
 * retaliation is not possible, and that starts with never reading the
 * reporter's id past the query that resolves this list.
 */
export type ReviewReportDetail = {
  id: string;
  ratingId: string;
  reason: string;
  detail: string | null;
  createdAt: string;
  reviewStars: number | null;
  reviewText: string | null;
  mentorName: string | null;
  /** True when an earlier decision already hid the review this report is about. */
  alreadyHidden: boolean;
};

/**
 * The result of a mentor withdrawing before delivery.
 *
 * `abandonmentFlag` is here, and false, on purpose: it is the field that
 * distinguishes this from a cancellation, and having it in the type means
 * the UI can state it rather than the reader having to know.
 */
export type WithdrawalResult = {
  ordersRefunded: number;
  /** The pool survives and returns to `open_to_mentors`. */
  poolReopened: boolean;
  abandonmentFlag: boolean;
};

/** "2 more learners unlocks ₹800 for everyone." */
export type NextTier = {
  learnersNeeded: number;
  pricePaise: number;
};

export type CoMentor = {
  mentorId: string;
  /** Basis points. The lead keeps 10000 minus the sum of these. */
  shareBps: number;
  acceptedAt: string | null;
  declinedAt: string | null;
};

/** A co-mentor row with the name, for the lead's roster. */
export type CoMentorSeat = CoMentor & { mentorName: string | null };

/**
 * An invitation as the invited mentor sees it.
 *
 * ⚠️  `acceptedAt` and `declinedAt` both null means UNANSWERED, and an
 *     unanswered invitation blocks every payout on that session (036). The
 *     UI has to say so, or the lead cannot tell why money has not moved.
 */
export type CoMentorInvite = {
  sessionId: string;
  title: string | null;
  verticalKey: string | null;
  scheduledAt: string | null;
  /** IANA name, never an offset. */
  sessionTimezone: string | null;
  leadName: string | null;
  shareBps: number;
  acceptedAt: string | null;
  declinedAt: string | null;
};

/**
 * A held order as the release console sees it (038).
 *
 * ⚠️  EVERY FIELD IS A FACT, NOT A VERDICT. There is deliberately no
 *     `canRelease` boolean: whether money may move is decided by
 *     `release_payout`, which re-derives all of it. A precomputed verdict
 *     here would be a second implementation of the payout rules.
 */
export type ReleasableOrder = {
  orderId: string;
  sessionId: string;
  sessionTitle: string | null;
  sessionStatus: string | null;
  completedAt: string | null;
  mentorId: string | null;
  mentorName: string | null;
  learnerName: string | null;
  amountPaise: number;
  mentorAmountPaise: number;
  refundedPaise: number;
  /** Includes `failed` — still attributable, and it will be retried. */
  paidOutPaise: number;
  milestoneCount: number;
  deliveredCount: number;
  releasedTranches: number[];
  disputedTranches: number[];
  /** Unanswered co-mentor invitations. Any at all blocks the whole release. */
  pendingCoMentors: number;
  kycReady: boolean;
  payoutsHeld: boolean;
};

// ── Institutions and cohorts (037) ────────────────────────────────────

export type InstitutionKind = "college" | "coaching_centre" | "school" | "other";
export type CohortStatus = "draft" | "active" | "archived";
export type CohortMemberRole = "learner" | "mentor";
export type CohortMemberStatus = "invited" | "active" | "declined" | "removed";

export type Institution = {
  institutionId: string;
  name: string | null;
  kind: InstitutionKind | null;
  city: string | null;
  state: string | null;
  contactEmail: string | null;
  /** Staff decision, never a self-declaration. */
  verified: boolean;
  adminRole: "owner" | "staff";
  cohortCount: number;
};

export type Cohort = {
  cohortId: string;
  name: string | null;
  description: string | null;
  verticalKey: string | null;
  status: CohortStatus | null;
  startsOn: string | null;
  endsOn: string | null;
  institutionId: string;
  institutionName: string | null;
  institutionKind: InstitutionKind | null;
  memberRole: CohortMemberRole;
  /** `admin` when the caller administers it without being on the roster. */
  memberStatus: CohortMemberStatus | "admin";
  isAdmin: boolean;
  /**
   * 154. Distinct from `isAdmin`: an assigned coordinator administers this
   * cohort but cannot choose who else runs it. If scoped staff could assign
   * each other, any one of them could take every batch and the scoping would
   * mean nothing.
   */
  isOwner: boolean;
  memberCount: number;
  sessionCount: number;
};

export type CohortMember = {
  userId: string;
  fullName: string | null;
  memberRole: CohortMemberRole;
  status: CohortMemberStatus;
  joinedAt: string | null;
  invitedAt: string | null;
};

export type CohortSession = {
  sessionId: string;
  title: string | null;
  status: string | null;
  scheduledAt: string | null;
  sessionTimezone: string | null;
  pricePaise: number;
  capacity: number;
  mentorId: string | null;
  mentorName: string | null;
  attachedAt: string | null;
};

/**
 * 162. One held order an institution may return, as its cohort staff see it.
 *
 * Deliberately narrower than PaymentOrder: no gateway ids, no payer, no fee
 * split. Staff need who, which class and how much - nothing that would make
 * the cohort page worth breaking into.
 */
export type CohortRefundableOrder = {
  orderId: string;
  sessionId: string;
  sessionTitle: string | null;
  learnerId: string;
  learnerName: string | null;
  amountPaise: number;
  refundedPaise: number;
  status: string;
  paidAt: string | null;
};

export type CohortPost = {
  postId: string;
  kind: "discussion" | "resource" | "announcement";
  body: string;
  resourceUrl: string | null;
  pinned: boolean;
  authorId: string;
  authorName: string | null;
  createdAt: string;
  replyCount: number;
};

export type CohortReply = {
  replyId: string;
  body: string;
  authorId: string;
  authorName: string | null;
  createdAt: string;
};

export type CohortNote = {
  noteId: string;
  title: string;
  content: string;
  version: number;
  format: "text" | "code";
  language: string | null;
  updatedBy: string;
  updatedByName: string | null;
  updatedAt: string;
};

export type CohortLeaderboardEntry = {
  rank: number;
  userId: string;
  displayName: string | null;
  attendedClasses: number;
  certificates: number;
  points: number;
  isCurrentUser: boolean;
};

export type TopicSuggestion = {
  slug: string;
  label: string;
  usageCount: number;
};

/**
 * Unmet demand. A topic with 40 followers and no sessions is a recruitment
 * target with a number attached — the cheapest supply-side intelligence in
 * the product.
 */
export type TopicDemand = {
  slug: string;
  label: string;
  followers: number;
  upcomingSessions: number;
  learnersInterested: number;
};

/**
 * A topic from a creator currently under review (032's `topic_creator_state`
 * — three blocks in thirty days) that nobody has looked at yet. Not a
 * separate "pending" status: the topic is already `active` and usable, this
 * is just `reviewed_at is null` scoped to a flagged creator.
 */
export type PendingTopic = {
  slug: string;
  label: string;
  createdAt: string;
  createdByName: string | null;
};

/** A currently blocked topic — the admin console's unblock list. */
export type BlockedTopicInfo = {
  slug: string;
  label: string;
  blockedAt: string | null;
  blockedReason: string | null;
};

/**
 * What a merge would move, before it moves — the admin preview screen.
 * `status` is shown because a source picked by slug (an old link, say)
 * might already be `merged` or `blocked` rather than `active`.
 */
export type TopicMergePreview = {
  slug: string;
  label: string;
  status: string;
  sessions: number;
  followers: number;
  interests: number;
};

export type SeriesSummary = {
  seriesId: string;
  title: string;
  cadence: string;
  occurrences: number;
  /** Per session, integer paise. A series enrolment is this times the count. */
  pricePaise: number;
  nextAt: string | null;
  remaining: number;
  enrolled: number;
};

/**
 * What a refund actually returns, split into the learner's money and ours.
 *
 * The credit note has to match this. A note claiming a full reversal while
 * we kept the fee is a document that misstates a transaction.
 */
export type FeeBreakdown = {
  refundPaise: number;
  platformFeeReversedPaise: number;
  platformFeeRetainedPaise: number;
  feeReversed: boolean;
  reasonCode: string;
};

export type PaymentRequest = {
  id: string;
  token: string;
  sessionId: string;
  requestedBy: string;
  note: string | null;
  /**
   * ⚠️  `claimed` IS NOT `paid`, AND CONFLATING THEM WAS A P0 (185).
   *
   *     `claimed` means somebody opened the payment sheet. Only a captured
   *     gateway event produces `paid`. A declined card returns it to
   *     `pending` rather than burning the link.
   */
  status: "pending" | "claimed" | "paid" | "expired" | "cancelled";
  orderId: string | null;
  claimedBy: string | null;
  claimedAt: string | null;
  paidBy: string | null;
  paidAt: string | null;
  expiresAt: string;
  createdAt: string;
};

/** What a payer sees before signing in. Deliberately minimal. */
export type PaymentRequestPreview = {
  sessionId: string;
  title: string;
  scheduledAt: string;
  timezone: string;
  durationMinutes: number;
  pricePaise: number;
  /** First name only in practice — never the learner's email or phone. */
  learnerName: string;
  note: string | null;
  expiresAt: string;
};

/** Shown to a learner as "paid by <name>". */
export type SeatFunding =
  | { paid: false }
  | { paid: true; paidBySelf: true }
  | { paid: true; paidBySelf: false; payerName: string };

// ── Account recovery (Sprint 6 B4) ────────────────────────────────────
export type RecoveryRequest = {
  id: string;
  userId: string;
  channel: "phone" | "admin";
  status: "pending" | "verified" | "completed" | "rejected" | "expired";
  newEmail: string | null;
  /** What identity evidence a human actually checked. Admin route only. */
  evidence: string | null;
  expiresAt: string;
  createdAt: string;
};

// ── Learner progress (F46) ────────────────────────────────────────────
export type ProgressSession = {
  id: string;
  title: string;
  verticalKey: string;
  scheduledAt: string;
  timezone?: string;
  status?: string;
  mentorId: string;
  mentorName: string | null;
  attended?: boolean;
  materials?: number;
  milestonesDone: number;
  milestonesTotal: number;
  myRating?: number | null;
};

export type LearnerProgress = {
  completed: ProgressSession[];
  upcoming: ProgressSession[];
  /** Verticals this learner has actually finished something in. */
  verticals: string[];
  attendedCount: number;
};

export type SuggestedSession = {
  id: string;
  title: string;
  verticalKey: string;
  scheduledAt: string;
  timezone: string;
  pricePaise: number;
  mentorId: string;
  mentorName: string | null;
  verifiedTitle: string | null;
  followingMentor: boolean;
};

/** What the aggregator's settlement report gives us for one order. */
export type GatewayLedgerRow = {
  gatewayOrderId: string;
  status: string;
  amountPaise: number;
  refundedPaise: number;
};

// ── Waitlist and safety ───────────────────────────────────────────────
export type WaitlistStatus = "waiting" | "offered" | "claimed" | "expired" | "closed";

export type WaitlistEntry = {
  id: string;
  sessionId: string;
  userId: string;
  status: WaitlistStatus;
  position: number;
  offeredAt: string | null;
  offerExpiresAt: string | null;
  createdAt: string;
};

export type ReportCategory =
  | "harassment" | "inappropriate_content" | "no_show"
  | "misrepresentation" | "off_platform_payment" | "spam" | "other";

export type SafetyReport = {
  id: string;
  reporterId: string;
  reportedId: string;
  sessionId: string | null;
  category: ReportCategory;
  detail: string;
  status: "open" | "upheld" | "dismissed";
  resolution: string | null;
  resolvedAt: string | null;
  createdAt: string;
};

export type UserBlock = {
  blockerId: string;
  blockedId: string;
  reason: string | null;
  createdAt: string;
};

/** An append-only record of every time a session moved or died. */
export type ScheduleChange = {
  id: string;
  sessionId: string;
  changedBy: string;
  kind: "reschedule" | "cancel";
  oldStartsAt: string;
  newStartsAt: string | null;
  reason: string;
  /** Stored, not derived: the fairness judgement is fixed when it was made. */
  noticeHours: number;
  late: boolean;
  createdAt: string;
};

export type SessionRating = {
  id: string;
  sessionId: string;
  raterId: string;
  mentorId: string;
  stars: number;
  review: string | null;
  createdAt: string;
};

/** A review as shown publicly — the rater is named only by first name. */
export type PublicReview = {
  id: string;
  sessionId: string;
  sessionTitle: string | null;
  stars: number;
  review: string | null;
  /** F32: "the reply appears beneath the review" — as public as the review itself. */
  mentorReply: string | null;
  createdAt: string;
};

// ── Public mentor profile and profile links ───────────────────────────
export type LinkStatus = "pending_review" | "approved" | "rejected";

export type ProfileLink = {
  id: string;
  userId: string;
  platform: "linkedin" | "youtube" | "github" | "x" | "kaggle" | "credly" | "researchgate" | "digilocker" | "website";
  url: string;
  /** Shown to the learner so the destination is never hidden. */
  hostname: string;
  status: LinkStatus;
  reviewerNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
};

/** A link as it appears publicly — approved only, no review metadata. */
export type PublicProfileLink = Pick<ProfileLink, "platform" | "url" | "hostname">;

/**
 * The narrow projection a public visitor may see. Deliberately NOT a
 * `Profile` — email, phone and internal flags have no business here, and
 * `ratingAvg` is null rather than rounded when the sample is too small.
 */
/** 306. What a reviewer checked about a Learning Partner. Shown as a badge; the document never is. */
export type PartnerCheckKind = "identity" | "result" | "work_experience" | "certification" | "qualification";

/** 306. How a new Learning Partner joins. 'documents' is the shipped value. */
export type PartnerOnboardingMode = "documents" | "approval" | "instant";

export type PublicMentorProfile = {
  userId: string;
  fullName: string | null;
  /**
   * The primary, kept for display compatibility. See `credentials`.
   * 306: null for a partner nobody has checked a result for — they teach,
   * and simply show no title badge.
   */
  verifiedTitle: string | null;
  /** 306. The live checks, as kinds. Empty when nothing was checked. */
  checks: PartnerCheckKind[];
  domain: string | null;
  /**
   * EVERY verified domain, not just the first. A mentor qualified in two
   * things showed as qualified in one before migration 026, which
   * understated them on their own public page.
   */
  credentials: MentorCredential[];
  bio: string | null;
  sessionsCompleted: number;
  learnersTaught: number;
  ratingCount: number;
  /** Null until `ratingVisible` — withheld in Postgres, not in the UI. */
  ratingAvg: number | null;
  ratingVisible: boolean;
  minRatings: number;
  /** Shown, never hidden. A learner is entitled to know. */
  abandonmentFlags: number;
  /**
   * The denominator for `abandonmentFlags` (migration 128).
   *
   * Null when `enableMentorReliabilityStat` is off. `visible` is false
   * below `minSessions` — a ratio out of one class is noise — but the
   * abandonment COUNT is shown either way, because suppressing a first
   * ghost behind "not enough data" hides it exactly when it matters most.
   */
  reliability: {
    delivered: number;
    ghosted: number;
    committed: number;
    visible: boolean;
    minSessions: number;
    reliabilityBps: number | null;
  } | null;
  links: PublicProfileLink[];
};

/** Narrow public projection used to rank Live Track without an N+1 profile load. */
export type LiveTrackMentorSignal = {
  userId: string;
  fullName: string | null;
  verifiedTitle: string | null;
  sessionsCompleted: number;
  learnersTaught: number;
  ratingCount: number;
  ratingAvg: number | null;
  reliabilityBps: number | null;
};

// ── Reconfirmation ladder (migration 128) ─────────────────────────────
/**
 * One rung. `t24` buys a day to find cover; `t2` catches the mentor who
 * confirmed yesterday and has since gone quiet.
 */
export type SessionReconfirmation = {
  stage: "t24" | "t2";
  dueAt: string;
  confirmedAt: string | null;
  /** Set the FIRST time a sweep saw this past due and unanswered. */
  atRiskAt: string | null;
};

/**
 * An at-risk class, for operations and the notifier.
 *
 * Ordered by money then time in Postgres, because that is the order an
 * operator with twenty minutes should work in.
 */
export type SessionAtRisk = {
  sessionId: string;
  title: string;
  mentorId: string;
  mentorName: string | null;
  scheduledAt: string;
  stage: "t24" | "t2";
  dueAt: string;
  atRiskAt: string;
  notifiedAt: string | null;
  seatsSold: number;
  amountPaise: number;
};

// ── Replacement and standby (migration 130) ───────────────────────────
/**
 * A partner who could take somebody else's class. Already filtered by the
 * projection to those verified in the track, unrestricted by 129, and
 * willing to accept this much notice — so a caller cannot widen it.
 */
export type ReplacementCandidate = {
  userId: string;
  fullName: string | null;
  verifiedTitle: string | null;
  note: string | null;
  minNoticeHours: number;
  delivered: number;
  ghosted: number;
  reliabilityBps: number;
};

export type ReplacementSettlement = {
  settled: boolean;
  /**
   * `handed_over` — a substitute took it and enough learners stayed.
   * `nobody_stayed` / `abandoned` — cancelled and refunded instead.
   */
  outcome: "handed_over" | "nobody_stayed" | "abandoned" | null;
  /** Why it did not settle: still seeking, or waiting on learners. */
  reason: string | null;
  learnersStaying: number;
  ordersRefunded: number;
};

/** A partner volunteering to cover at short notice, per track. */
export type StandbyOffer = {
  verticalKey: string;
  minNoticeHours: number;
  active: boolean;
  note: string | null;
};

/** A pending link plus who is asking for it, for the admin queue. */
export type ReviewableProfileLink = ProfileLink & {
  mentorName: string | null;
  mentorVerifiedTitle: string | null;
};

// ── Mentor verification ───────────────────────────────────────────────
export type VerificationStatus = "pending" | "approved" | "rejected";

export type VerificationDocument = {
  id: number;
  submissionId: string;
  kind: "result" | "government_id" | "sanction_letter" | "admit_card" | "work_proof" | "certificate" | "degree";
  /** Storage PATH, never a URL (CLAUDE.md portability rule). */
  storagePath: string;
  sha256: string | null;
  uploadedAt: string;
};

export type VerificationSubmission = {
  id: string;
  userId: string;
  claimedTitle: string;
  exam: string;
  stage: string;
  verticalKey: string;
  serviceStatus: ServiceStatus;
  status: VerificationStatus;
  reviewerId: string | null;
  reviewerNote: string | null;
  /** Set only when a serving-government submission is approved. */
  conductAcknowledgedBy: string | null;
  conductAcknowledgedAt: string | null;
  reviewedAt: string | null;
  createdAt: string;
};

export type IdentityFlagKind = "document_reuse_other_person" | "document_reuse_other_domain" | "multiple_identities";

export type IdentityFlag = {
  id: string;
  kind: IdentityFlagKind;
  detail: string;
  status: "open" | "cleared" | "confirmed";
  createdAt: string;
};

export type VerificationSubmissionDetail = VerificationSubmission & {
  documents: VerificationDocument[];
  applicant: { fullName: string | null; email: string | null } | null;
  /**
   * From `identity_flags` (030) — written automatically by a trigger on
   * every document upload, for BOTH a document reused by someone else and
   * the same person reusing a document across a different domain
   * (Feature 41). Never an automatic rejection, always a flag for a human.
   */
  identityFlags: IdentityFlag[];
};

// ── Native product analytics (054) ────────────────────────────────────
export type NativeAnalyticsOverview = {
  days: number;
  retentionDays: number;
  total: number;
  uniqueActors: number;
  byEvent: Array<{ eventName: string; count: number }>;
  daily: Array<{ day: string; count: number }>;
};

// ── Institution / LMS connectors (055) ───────────────────────────────
export type InstitutionIntegration = {
  integrationId: string;
  kind: "signed_webhook" | "csv_export";
  displayName: string;
  endpointUrl: string | null;
  /** Environment-variable suffix only; never the secret. */
  secretKeyRef: string | null;
  eventTypes: string[];
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
};

export type IntegrationOutboxItem = {
  eventId: string;
  integrationId: string;
  integrationName: string;
  eventType: string;
  entityType: string;
  entityId: string;
  status: "pending" | "processing" | "delivered" | "failed" | "dead";
  attempts: number;
  availableAt: string;
  deliveredAt: string | null;
  lastError: string | null;
  createdAt: string;
};

export type ClaimedIntegrationEvent = {
  eventId: string;
  lockToken: string;
  integrationId: string;
  eventType: string;
  entityType: string;
  entityId: string;
  payload: Record<string, unknown>;
  attempts: number;
  endpointUrl: string;
  secretKeyRef: string;
};

/**
 * Errors carry the same stable codes the RPCs raise, so the API layer maps
 * them to HTTP statuses identically whichever driver is underneath.
 */
export class DataError extends Error {
  constructor(public readonly code: string, message?: string) {
    super(message ?? code);
    this.name = "DataError";
  }
}

// ── Privacy-first nearby learning circles (066) ──────────────────────
export type LearningCircleProfile = {
  displayAlias: string;
  cityCode: string;
  cityLabel: string;
  areaLabel: string | null;
  radiusKm: number;
  onlineOk: boolean;
  inPersonOk: boolean;
  languages: string[];
  topicSlugs: string[];
  availabilitySummary: string;
  intro: string | null;
  enabled: boolean;
  updatedAt: string;
};

export type LearningCircleCandidate = {
  peerId: string;
  displayAlias: string;
  cityLabel: string;
  distanceBand: "same area" | "same city";
  sharedTopics: string[];
  sharedLanguages: string[];
  onlineOk: boolean;
  inPersonOk: boolean;
  availabilitySummary: string;
  intro: string | null;
  score: number;
};

export type LearningCircleMatch = Omit<LearningCircleCandidate, "score"> & {
  matchedAt: string;
};

// ── Optional local demand radar for Learning Partners (085) ──────────
export type PartnerLocalDiscoveryPreference = {
  enabled: boolean;
  cityCode: string;
  cityLabel: string;
  areaLabel: string | null;
  topicSlugs: string[];
  languages: string[];
  acceptsOnline: boolean;
  acceptsInPerson: boolean;
  availabilityNote: string | null;
  consentedAt: string;
  updatedAt: string;
};

export type PartnerLocalDemandItem = {
  kind: "offline_consulting" | "aggregate_learning_demand";
  entityId: string;
  title: string;
  subtitle: string;
  href: string;
  demandBand: string;
  rankReasons: string[];
  startsAt: string | null;
};

// ── Learner credential wallet and public proof (070) ─────────────────
export type LearnerCredentialKind =
  | "exam_result" | "school" | "college" | "certification"
  | "employment" | "course" | "badge" | "other";
export type LearnerCredentialEvidenceSource =
  | "self_declared" | "external_link" | "digilocker" | "mentorpool";
export type LearnerCredentialVerificationStatus =
  | "self_declared" | "pending" | "verified" | "rejected";
export type LearnerCredentialVerificationMethod =
  | "manual" | "digilocker_reference" | "digilocker_api"
  | "mentorpool" | "partner_endorsement";

export type LearnerCredentialProfile = {
  userId: string;
  headline: string | null;
  summary: string | null;
  publicEnabled: boolean;
  createdAt: string;
  updatedAt: string;
};

export type LearnerCredential = {
  id: string;
  kind: LearnerCredentialKind;
  title: string;
  issuerName: string;
  fieldOfStudy: string | null;
  resultSummary: string | null;
  credentialId: string | null;
  evidenceSource: LearnerCredentialEvidenceSource;
  evidenceUrl: string | null;
  evidenceHost: string | null;
  startedOn: string | null;
  completedOn: string | null;
  expiresOn: string | null;
  instructorUserId: string | null;
  instructorName: string | null;
  durationMonths: number | null;
  publicEnabled: boolean;
  verificationStatus: LearnerCredentialVerificationStatus;
  verificationMethod: LearnerCredentialVerificationMethod | null;
  verifiedAt: string | null;
  reviewerNote: string | null;
  createdAt: string;
  updatedAt: string;
};

export type PublicLearnerProfile = {
  username: string;
  fullName: string | null;
  headline: string | null;
  summary: string | null;
  credentialCount: number;
  verifiedCount: number;
  joinedAt: string;
};

export type PublicLearnerCredential = Omit<
  LearnerCredential,
  "instructorUserId" | "publicEnabled" | "reviewerNote" | "createdAt" | "updatedAt"
>;

export type LearnerCredentialEndorsementRequest = {
  id: string;
  credentialId: string;
  learnerId: string;
  learnerName: string | null;
  title: string;
  issuerName: string;
  startedOn: string | null;
  completedOn: string | null;
  durationMonths: number | null;
  requestNote: string | null;
  status: "pending" | "accepted" | "declined" | "revoked";
  requestedAt: string;
};

export type AdminLearnerCredentialReview = {
  id: string;
  learnerId: string;
  learnerName: string | null;
  learnerUsername: string | null;
  kind: LearnerCredentialKind;
  title: string;
  issuerName: string;
  resultSummary: string | null;
  credentialId: string | null;
  evidenceSource: LearnerCredentialEvidenceSource;
  evidenceUrl: string | null;
  documentUri: string | null;
  verificationStatus: LearnerCredentialVerificationStatus;
  createdAt: string;
};

export type LearnerProfileLinkKind =
  | "linkedin" | "github" | "portfolio" | "company"
  | "credly" | "institution" | "other"
  | "kaggle" | "youtube" | "researchgate";

export type LearnerProfileLink = {
  id: string;
  kind: LearnerProfileLinkKind;
  label: string;
  url: string;
  host: string;
  publicEnabled: boolean;
  verificationStatus: LearnerCredentialVerificationStatus;
  verifiedAt: string | null;
  reviewerNote: string | null;
  createdAt: string;
  updatedAt: string;
};

export type PublicLearnerProfileLink = Omit<
  LearnerProfileLink,
  "publicEnabled" | "reviewerNote" | "createdAt" | "updatedAt"
>;

export type AdminLearnerProfileLinkReview = {
  id: string;
  learnerId: string;
  learnerName: string | null;
  learnerUsername: string | null;
  kind: LearnerProfileLinkKind;
  label: string;
  url: string;
  host: string;
  verificationStatus: LearnerCredentialVerificationStatus;
  createdAt: string;
};

// ── Offline consulting with itemised costs (076) ─────────────────────
export type OfflineConsultingVenueType =
  | "campus" | "coworking" | "training_centre" | "public_library"
  | "client_site" | "other_public";
export type OfflineConsultingStatus =
  | "open" | "accepted" | "declined" | "cancelled" | "completed";

export type OfflineConsultingCostBreakdown = {
  professionalFeePaise: number;
  transportPaise: number;
  accommodationPaise: number;
  venuePaise: number;
  equipmentRentalPaise: number;
  consumablesPaise: number;
  maintenancePaise: number;
  contingencyPaise: number;
  totalPaise: number;
};

export type OfflineConsultingRequest = {
  id: string;
  requesterId: string;
  requesterName: string | null;
  preferredPartnerId: string | null;
  preferredPartnerName: string | null;
  acceptedBy: string | null;
  acceptedPartnerName: string | null;
  title: string;
  outcome: string;
  cityCode: string;
  cityLabel: string;
  areaLabel: string | null;
  venueType: OfflineConsultingVenueType;
  startsAt: string;
  timezone: string;
  durationMinutes: number;
  capacity: number;
  visibility: "selected_partner" | "verified_partners";
  status: OfflineConsultingStatus;
  costs: OfflineConsultingCostBreakdown;
  costResponsibilityNote: string | null;
  logisticsNote: string | null;
  safetyAcknowledgedAt: string;
  acceptedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type OfflineConsultingAttendee = {
  requestId: string;
  userId: string;
  displayName: string | null;
  attendeeRole: "requester" | "partner" | "learner";
  status: "invited" | "accepted" | "declined" | "removed";
  invitedAt: string;
  respondedAt: string | null;
};

// ── Explainable unified recommendations and partner endorsements (077) ──
export type LearningRecommendationKind = "session" | "campaign" | "mentor" | "peer";
export type LearningRecommendation = {
  kind: LearningRecommendationKind;
  entityId: string;
  title: string;
  subtitle: string;
  href: string;
  score: number;
  rankReasons: string[];
  metadata: Record<string, unknown>;
  totalCount: number;
};

export type MentorSkillEndorsementSummary = {
  skillSlug: string;
  skillLabel: string;
  endorsementCount: number;
  viewerEndorsed: boolean;
};

// ── Standing search-to-pool requests (110) ───────────────────────────
export type PoolMatch = { anchorSignalId: string; anchorUserId: string };
export type PoolRequestStatus = {
  queryText: string; verticalKey: string | null; poolStatus: string | null;
  matchCount: number; convertedCampaignId: string | null; poolExpiresAt: string | null;
};
export type PoolRequestSummary = PoolRequestStatus & { signalId: string; createdAt: string };

// ── Search synonym thesaurus (111) ───────────────────────────────────
export type SearchSynonym = { term: string; canonical: string; updatedAt: string };

// ── Published notes: upvote, downvote, comment, share (113) ─────────
export type NoteFeedItem = {
  noteId: string; title: string; excerpt: string;
  hasAttachment: boolean; attachmentContentType: string | null;
  verticalKey: string | null; topicSlug: string | null;
  authorId: string; authorName: string | null;
  voteScore: number; commentCount: number; myVote: -1 | 1 | null;
  createdAt: string; totalCount: number;
};
export type NoteDetail = {
  noteId: string; title: string; body: string | null;
  hasAttachment: boolean; attachmentContentType: string | null;
  verticalKey: string | null; topicSlug: string | null;
  authorId: string; authorName: string | null; status: "published" | "hidden";
  voteScore: number; commentCount: number; myVote: -1 | 1 | null; createdAt: string; updatedAt: string;
};
export type NoteComment = {
  commentId: string; body: string; authorId: string; authorName: string | null; createdAt: string;
};

// ── Assessments and learner-controlled public results (078) ──────────
export type AssessmentCadence = "manual" | "daily" | "weekly";
export type AssessmentTemplateStatus = "draft" | "published" | "archived";
export type AssessmentRunStatus = "scheduled" | "open" | "closed" | "cancelled";
export type AssessmentAttemptStatus = "in_progress" | "submitted" | "graded" | "void";
export type AssessmentQuestionKind = "single_choice" | "multiple_choice" | "true_false";

export type AssessmentTemplateSummary = {
  id: string;
  title: string;
  description: string | null;
  cadence: AssessmentCadence;
  nextRunAt: string | null;
  status: AssessmentTemplateStatus;
  questionCount: number;
  runCount: number;
  publicResultsAllowed: boolean;
  attendanceShareAllowed: boolean;
  createdAt: string;
};

export type AssessmentRunSummary = {
  runId: string;
  templateId: string;
  title: string;
  description: string | null;
  creatorName: string | null;
  opensAt: string;
  closesAt: string;
  runStatus: AssessmentRunStatus;
  attemptId: string | null;
  attemptStatus: AssessmentAttemptStatus | null;
  scoreBps: number | null;
  passed: boolean | null;
  publicCode: string | null;
};

export type AssessmentQuestionPayload = {
  id: string;
  kind: AssessmentQuestionKind;
  prompt: string;
  options: string[];
  points: number;
};

/** One question as it appeared on a candidate's own paper, after grading (122). */
export type AssessmentReportQuestion = {
  id: string;
  prompt: string;
  points: number;
  given: string[];
  answered: boolean;
  /** Null until the answer key may be shown — same gate as `correctAnswers` (122): revealing whether one answer was right IS revealing the key, for a binary question. */
  correct: boolean | null;
  /** Null until the answer key may be shown — closed run, or explicit release. */
  correctAnswers: string[] | null;
  explanation: string | null;
  options: string[] | null;
};

export type AssessmentAttemptReport =
  | { status: "withheld"; attemptId: string; title: string; submittedAt: string | null }
  | {
      status: "graded";
      attemptId: string;
      title: string;
      submittedAt: string | null;
      scorePoints: number;
      maxPoints: number;
      scoreBps: number;
      passed: boolean;
      passBps: number;
      answersVisible: boolean;
      questions: AssessmentReportQuestion[];
    };

/** The creator's view of one run (122). */
export type AssessmentRunReport = {
  runId: string;
  title: string;
  opensAt: string;
  closesAt: string;
  status: string;
  resultRelease: "immediate" | "on_release";
  resultsReleasedAt: string | null;
  passBps: number;
  assigned: number;
  started: number;
  graded: number;
  inProgress: number;
  passed: number;
  averageBps: number;
  candidates: {
    attemptId: string;
    learnerId: string;
    name: string | null;
    status: string;
    scorePoints: number | null;
    maxPoints: number | null;
    scoreBps: number | null;
    passed: boolean | null;
    submittedAt: string | null;
    /** Advisory counts (120). Never a verdict, and labelled as such in the UI. */
    signals: Record<string, number>;
  }[];
  items: {
    id: string;
    sequenceNo: number;
    prompt: string;
    /** Who was SERVED it — with a per-candidate draw that is not everyone. */
    served: number;
    correct: number;
    correctBps: number | null;
  }[];
};

export type AssessmentAttemptPayload = {
  attemptId: string;
  attemptNo: number;
  status: AssessmentAttemptStatus;
  title: string;
  description: string | null;
  durationMinutes: number;
  opensAt: string;
  closesAt: string;
  /**
   * 120: `least(started + duration, run closes)` — the clock actually
   * enforced, as opposed to `durationMinutes`, which is only what it says on
   * the tin. Null on an older attempt started before the column existed.
   */
  deadlineAt: string | null;
  /** 120: answers already saved, so a reload resumes instead of restarting. */
  savedAnswers: Record<string, string[]>;
  randomizeOptions: boolean;
  publicResultsAllowed: boolean;
  attendanceShareAllowed: boolean;
  questions: AssessmentQuestionPayload[];
};

export type AssessmentResult = {
  attemptId: string;
  scorePoints: number;
  maxPoints: number;
  scoreBps: number;
  passed: boolean;
};

export type AssessmentPrivateResult = AssessmentResult & {
  submittedAt: string | null;
  publicEnabled: boolean;
  publicCode: string | null;
  shareAttendance: boolean;
  disclosureText: string | null;
  publicResultsAllowed: boolean;
  attendanceShareAllowed: boolean;
  attendanceConfirmed: boolean | null;
};

export type PublicAssessmentResult = {
  code: string;
  learnerUsername: string | null;
  learnerName: string | null;
  title: string;
  description: string | null;
  creatorName: string | null;
  scorePoints: number;
  maxPoints: number;
  scoreBps: number;
  passed: boolean;
  submittedAt: string;
  attendanceConfirmed: boolean | null;
  disclosureText: string | null;
  verificationLabel: string;
};

export type AssessmentCreatorQuestion = {
  id: string;
  sequenceNo: number;
  kind: AssessmentQuestionKind;
  prompt: string;
  options: string[];
  correctAnswers: string[];
  points: number;
  explanation: string | null;
  active: boolean;
};
export type AssessmentCreatorRun = {
  id: string;
  source: "manual" | "scheduled";
  opensAt: string;
  closesAt: string;
  status: AssessmentRunStatus;
  assignedCount: number;
  submittedCount: number;
};
export type AssessmentCreatorDetail = {
  id: string;
  title: string;
  description: string | null;
  sessionId: string | null;
  cohortId: string | null;
  verticalKey: string | null;
  language: string;
  cadence: AssessmentCadence;
  nextRunAt: string | null;
  cadenceTimezone: string;
  windowMinutes: number;
  durationMinutes: number;
  questionLimit: number;
  randomizeQuestions: boolean;
  randomizeOptions: boolean;
  unannounced: boolean;
  passBps: number;
  maxAttempts: number;
  status: AssessmentTemplateStatus;
  publicResultsAllowed: boolean;
  attendanceShareAllowed: boolean;
  /** 123: when marks appear — on submit, or when the creator releases them. */
  resultRelease: "immediate" | "on_release";
  questions: AssessmentCreatorQuestion[];
  runs: AssessmentCreatorRun[];
};

// ── V13 expertise modes, research and quiet personalization (089–094) ──
export type ExpertiseExperienceType = "class" | "workshop" | "webinar" | "consultation" | "research";
export type WorkshopSettings = {
  sessionId: string; preparationInstructions: string | null; materials: string[]; equipment: string[];
  safetyInstructions: string | null; learnerShowcaseEnabled: boolean; secondCameraRecommended: boolean;
};
export type WebinarSettings = {
  sessionId: string; presenterLimit: number; audienceChatEnabled: boolean; qnaEnabled: boolean; pollsEnabled: boolean;
  attendeeAudioMode: "off" | "stage_only"; attendeeVideoMode: "off" | "stage_only";
};
export type ImmersiveMediaItem = {
  id: string; sessionId: string; mediaType: "panorama360" | "video_walkthrough" | "floorplan" | "document" | "external_tour";
  title: string; storagePath: string | null; externalUrl: string | null; mimeType: string | null; visibility: "participants" | "public";
};
export type ResearchQuestion = { id: string; prompt: string; questionStage: "screening" | "survey"; responseType: "text" | "single_choice" | "multi_choice" | "yes_no" | "number"; options: string[]; required: boolean; sortOrder: number };
export type ResearchStudySummary = {
  id: string; researcherId: string; title: string; institutionName: string; purpose: string;
  studyMode: "survey" | "interview" | "focus_group" | "mixed"; eligibilityText: string; participantInformation: string;
  ethicsReference: string | null; language: string; targetParticipants: number; durationMinutes: number; compensationPaise: number;
  recordingPolicy: "none" | "optional" | "required"; retentionDays: number; status: string; createdAt: string;
};
export type ResearchParticipantSummary = { participantCode: string; status: string; screeningAnswers: Record<string, unknown>; recordingConsented: boolean; consentedAt: string };
export type WebinarQuestionSummary = { id: string; body: string; status: string; answer: string | null; createdAt: string; voteCount: number; viewerVoted: boolean; viewerOwns: boolean };
export type WebinarPollSummary = { id: string; question: string; options: string[]; status: string; viewerOption: number | null; responseCounts: Record<string, number> };
export type RecommendationPreferences = { enabled: boolean; behaviorSignalsEnabled: boolean; digestCadence: "off" | "weekly" | "biweekly" | "monthly"; maxCards: number; quietMode: boolean };
export type RecommendationDigestItem = { entityKind: string; entityId: string; title: string; href: string; reasons: string[]; score: number; generatedAt: string; expiresAt: string };
/** 227 — the learner's own switch for personalized ranking. `null` = never chosen. */
export type PersonalizationChoice = boolean | null;

// ── V22 explicit intent, availability and session continuity ──────────
export type PartnerAvailability = {
  mentorId: string;
  mentorName: string;
  verifiedTitle: string;
  quickCallMinutes: number;
  note: string | null;
  availableUntil: string;
  lastHeartbeatAt: string;
  verticalKeys: string[];
};

export type AvailabilityQueueEntry = {
  id: string;
  mentorId: string;
  mentorName: string;
  status: "waiting" | "notified";
  requestedAt: string;
  expiresAt: string;
  notifiedAt: string | null;
};

export type SessionScratchpad = {
  sessionId: string;
  body: string;
  version: number;
  updatedAt: string | null;
  editable: boolean;
};

export type SessionActionItem = {
  id: string;
  sessionId: string;
  learnerId: string;
  learnerName: string;
  assignedBy: string;
  assignedByName: string;
  title: string;
  note: string | null;
  dueAt: string | null;
  completedAt: string | null;
  createdAt: string;
};

export type LearnerActionItem = {
  id: string;
  sessionId: string;
  sessionTitle: string;
  title: string;
  note: string | null;
  dueAt: string | null;
  completedAt: string | null;
  assignedByName: string;
  createdAt: string;
};

/**
 * 165 — the four features 157 and 158 shipped without any way to read.
 *
 * Every one of these existed as a write function with no list beside it, so
 * no screen could be built and the reachability audit found all seven with
 * no caller. The shapes below are deliberately narrow: an institution's
 * staff see who they asked and what was answered, and nothing about a
 * teacher beyond the title the platform verified.
 */
export type InstitutionRefundPolicy = {
  allowedTiers: string[];
  requiredTier: string | null;
  setBy: string | null;
  setByName: string | null;
  reason: string | null;
  updatedAt: string | null;
};

export type InstitutionMentor = {
  userId: string;
  fullName: string | null;
  verifiedTitle: string | null;
  status: "invited" | "active" | "declined" | "removed";
  invitedAt: string | null;
  respondedAt: string | null;
  /** Whether a grant already lets them set their own terms (158). */
  canSetOwnTerms: boolean;
};

/** The same affiliation seen by the teacher being asked. */
export type MyInstitutionInvite = {
  institutionId: string;
  institutionName: string | null;
  institutionKind: string | null;
  verified: boolean;
  status: "invited" | "active";
  invitedAt: string | null;
  invitedByName: string | null;
};

export type DelegationRequest = {
  id: string;
  mentorId: string;
  mentorName: string | null;
  status: "pending" | "approved" | "refused" | "withdrawn";
  requestReason: string;
  requestedAt: string | null;
  decisionReason: string | null;
  decidedAt: string | null;
};

export type AdminDelegationRequest = DelegationRequest & {
  institutionId: string;
  institutionName: string | null;
  institutionVerified: boolean;
  mentorTitle: string | null;
  requestedByName: string | null;
  /** Already granted. Shown so staff do not approve the same thing twice. */
  mentorCanSetPolicy: boolean;
};

/**
 * The five states of a per-class terms negotiation (158).
 *
 * `not_proposed` was the ONLY reachable value in the whole product until
 * 165, because nothing could write to the table.
 */
export type ClassTermsState =
  | "not_proposed" | "awaiting_mentor" | "awaiting_institution"
  | "agreed" | "escalated" | "arbitrated";

export type EscalatedClassTerms = {
  cohortId: string;
  cohortName: string | null;
  institutionName: string | null;
  sessionId: string;
  sessionTitle: string | null;
  mentorId: string;
  mentorName: string | null;
  /** False means an INDEPENDENT partner — the case where both sides set terms. */
  mentorIsOwnTeacher: boolean;
  proposedTier: string | null;
  proposedByName: string | null;
  mentorAgreed: boolean;
  institutionAgreed: boolean;
  escalatedAt: string | null;
  escalatedByName: string | null;
  escalationReason: string | null;
};

/** Who decides the refund terms on one cohort class, and why (158). */
export type RefundTermsOwner = {
  owner: "mentor" | "institution" | "both" | "platform";
  institutionId: string | null;
  detail: string;
};

/**
 * 184 - what an uploaded image is FOR.
 *
 * A discriminator rather than four tables, because all four need the same
 * upload-review-approve cycle and the same answer to "what is shown while it
 * is pending". Four tables would be four copies of that answer, drifting.
 */
export type MediaKind = "avatar" | "session_preview" | "portfolio" | "workshop";

/**
 * `pending` is visible only to its owner and to safety staff - the window
 * before review is exactly when an abusive image would otherwise be public.
 * `withdrawn` is the owner taking their own image down; `rejected` is a
 * reviewer refusing it, and always carries a reason so it can be answered.
 */
export type MediaModerationStatus = "pending" | "approved" | "rejected" | "withdrawn";

export type MediaAsset = {
  id: string;
  ownerUserId: string;
  kind: MediaKind;
  /** An object key. Resolve it through the storage seam; never render it. */
  storagePath: string;
  moderationStatus: MediaModerationStatus;
  contentType: string;
  width: number | null;
  height: number | null;
  fileSize: number;
  createdAt: string;
  moderatedAt: string | null;
  moderatedBy: string | null;
  rejectionReason: string | null;
};

/** A queue entry, with enough about the owner for a reviewer to judge it. */
export type MediaAssetForReview = MediaAsset & {
  ownerName: string;
  ownerUsername: string | null;
};

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A PERSON FOUND OUTSIDE LEARNRELAY IS A SEARCH RESULT, NOT A MEMBER
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  Migration 197. Every field here exists so a result can be shown
 *  HONESTLY: what was claimed, where anybody can go and check it, what
 *  kind of source that is, and when it was seen.
 *
 *  ⚠️  THERE IS NO CONTACT FIELD, AND THAT IS THE DESIGN. Discovery and
 *      contact are different permissions — `enableWiderNetworkResults`
 *      versus `enableExternalResultInvites` — and a type that carried an
 *      email would make the second one an accident away.
 */
export type ExternalEvidence = {
  /** What the source says, in its own terms. */
  claim: string;
  /** Public URL. Mandatory: an unsourced claim about a person is a rumour. */
  sourceUrl: string;
  sourceType:
    | "paper" | "institutional_page" | "talk" | "public_profile"
    | "article" | "repository" | "community_post" | "dataset";
  /** When the source was observed saying it. Staleness is shown, not hidden. */
  observedAt: string;
  /** 0-100. Our confidence in the MATCH — a statement about us, not them. */
  confidence: number;
};

export type ExternalResult = {
  id: string;
  displayName: string;
  kind: "person" | "organisation" | "community";
  headline: string | null;
  /** They have claimed this entity themselves. Until then: not a member. */
  claimed: boolean;
  bestConfidence: number;
  evidence: ExternalEvidence[];
};


// ══════════════════════════════════════════════════════════════════════
//  LeadOps (migration 215) — lead intelligence for growth staff
// ══════════════════════════════════════════════════════════════════════
//  ⚠️  `score` IS A PRIORITY RANK, NOT A PROBABILITY. See
//      `src/lib/leadops/scoring.ts`. Nothing here is calibrated against
//      a conversion, because none has happened, and a UI that appends a
//      percent sign to it would be making a claim we cannot support.

/** One weighted component of a lead's priority score, as stored. */
export type LeadScoreReason = {
  key: string;
  label: string;
  value: number;
  weight: number;
  contribution: number;
  detail: string;
};

/** One platform account belonging to a lead. */
export type LeadIdentity = {
  platform: string;
  handle: string | null;
  profileUrl: string | null;
};

export type LeadBoardRow = {
  id: string;
  displayName: string | null;
  /** Every platform this human has been seen on. */
  platforms: string[];
  identities: LeadIdentity[];
  persona: string;
  stage: string;
  ownerUserId: string | null;
  ownerName: string | null;
  suppressed: boolean;
  suppressionReason: string | null;
  /**
   * Whether we hold an email or phone for them. FALSE means a duplicate
   * record for the same human is possible and undetectable — the console
   * says so rather than implying the list is one row per person.
   */
  hasStrongIdentifier: boolean;
  retentionBasis: string;
  retentionUntil: string | null;
  lastContactedAt: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  score: number;
  band: string;
  reasons: LeadScoreReason[];
  modelVersion: string | null;
  scoredAt: string | null;
  activityCount: number;
  outreachCount: number;
  lastActivityAt: string | null;
  interests: Array<{ domain: string; confidence: number }>;
  contactRoutes: Array<{ kind: string; consentBasis: string }>;
};

export type LeadBoard = {
  leads: LeadBoardRow[];
  counts: Record<string, number>;
};

export type LeadSourceRow = {
  id: string;
  platform: string;
  connector: string;
  authMode: string;
  label: string;
  personaHint: string;
  /** The per-source kill switch. Defaults false; nothing runs until it is on. */
  enabled: boolean;
  authorisationNote: string;
  retentionDays: number;
  /** Connector arguments — video ids, a subreddit, a query. Never a secret. */
  config: Record<string, unknown>;
  cursorToken: string | null;
  lastRunAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  /** This source's OWN last result (243), never the run's as a whole. */
  lastStatus: "success" | "failed" | null;
  /** Why the last pull failed, while `lastStatus` is failed — a kind the console turns into an action. */
  lastFailureKind: string | null;
  signalCount: number;
};

/** How one source did in one run (243). Never carries a credential. */
export type LeadRunSourceResult = {
  sourceId: string;
  label: string;
  status: "success" | "failed" | "skipped";
  /** Signals the source returned. */
  found: number;
  /** New leads it produced. */
  inserted: number;
  /** Signals we already held. */
  known: number;
  /** Signals the database refused. */
  refused: number;
  error: string | null;
  kind: string | null;
  action: string | null;
};

export type LeadRunRow = {
  id: string;
  sourceIds: string[];
  platforms: string[];
  targetPersona: string;
  /** When the run was created, which for a pulled search is when it was QUEUED. */
  startedAt: string;
  /** When a worker picked it up. Null while it is still queued. */
  claimedAt: string | null;
  finishedAt: string | null;
  /**
   * `queued | running | success | partial | failed` (218, 243). A pulled
   * multi-platform search is queued by the request and run by the cron
   * sweep, so the console must be able to say "queued" rather than
   * implying it finished — and "partial" rather than "finished" when some
   * sources failed.
   */
  status: string;
  /** One entry per source the run asked for (243). Empty for runs before 243. */
  sourceResults: LeadRunSourceResult[];
  /** How many times a worker has claimed it. Capped at five, then failed. */
  attempts: number;
  /** The gate-verified /sales operator who asked for it. Never a platform identity. */
  requestedByLabel: string | null;
  insertedCount: number;
  skippedCount: number;
  mergedCount: number;
  error: string | null;
};

export type LeadSourceBoard = {
  sources: LeadSourceRow[];
  runs: LeadRunRow[];
};

export type LeadDetail = {
  lead: LeadBoardRow;
  identities: LeadIdentity[];
  interests: Array<{ domain: string; confidence: number; evidence: string[] }>;
  contacts: Array<{
    kind: string;
    value: string;
    consentBasis: string;
    sourceUrl: string | null;
    lastUsedAt: string | null;
    createdAt: string;
  }>;
  activities: Array<{
    id: string;
    platform: string;
    observedAt: string;
    textExcerpt: string;
    sourceUrl: string | null;
  }>;
  outreach: Array<{
    id: string;
    channel: string;
    direction: string;
    outcome: string;
    startedAt: string;
    notes: string | null;
    nextActionAt: string | null;
    hasRecording: boolean;
  }>;
};
// ── 283: how a released payout reaches the partner ─────────────────────

/** route: Razorpay Route (the default). manual: paid by hand to the partner's UPI ID. automatic: a payout API on a schedule. */
export type PayoutMethod = "route" | "manual" | "automatic";
export type AutomaticPayoutSchedule = "weekly" | "after_class";

export type PayoutMethodSettings = {
  method: PayoutMethod;
  automaticSchedule: AutomaticPayoutSchedule;
  /** ISO weekday in Asia/Kolkata: 1 = Monday … 7 = Sunday. */
  automaticWeekday: number;
  automaticDaysAfterClass: number;
  updatedAt: string | null;
  updatedByName: string | null;
};

/** A payout released to be paid by hand and not yet paid ("Tutors to pay"). */
export type PayoutToPay = {
  payoutId: string;
  orderId: string | null;
  mentorId: string;
  mentorName: string | null;
  mentorUsername: string | null;
  sessionId: string | null;
  sessionTitle: string | null;
  tranche: number;
  grossPaise: number;
  /** What the ledger owes: net of any TDS. The only amount a payment may be recorded at. */
  owedPaise: number;
  releasedAt: string;
  /** Null: the partner has not added a UPI ID yet. */
  vpa: string | null;
  holdReasons: string[];
};

export type ManualPayoutRecord = {
  recordId: string;
  payoutId: string;
  mentorId: string;
  mentorName: string | null;
  sessionTitle: string | null;
  amountPaise: number;
  reference: string;
  paidOn: string;
  paidToVpa: string;
  recordedByName: string | null;
  recordedAt: string;
};

export type AutomaticPayoutQueueItem = {
  payoutId: string;
  mentorId: string;
  mentorName: string | null;
  sessionTitle: string | null;
  tranche: number;
  owedPaise: number;
  status: Payout["status"];
  attempts: number;
  dueAt: string | null;
  isDue: boolean;
  holdReasons: string[];
  hasUpi: boolean;
};

/** The partner's own view: their UPI ID, and whether payouts are being made to one. */
export type PartnerPayoutSetup = { vpa: string | null; usesUpi: boolean; methodKnown: boolean };

/** A payout the partner was paid by hand: the day, and the reference's last four characters. */
export type PayoutReceipt = { payoutId: string; payoutMethod: PayoutMethod; paidOn: string; referenceLast4: string };

export type GstTurnoverLevel = "ok" | "warning" | "urgent" | "over";

/** 283. Sales this Indian financial year against the GST registration threshold. Integer paise. */
export type GstTurnover = {
  financialYear: string;
  fromDate: string;
  toDate: string;
  capturedPaise: number;
  refundedPaise: number;
  netPaise: number;
  thresholdPaise: number;
  /** Basis points of the threshold used: 7500 is 75%. */
  usedBps: number;
  level: GstTurnoverLevel;
};
