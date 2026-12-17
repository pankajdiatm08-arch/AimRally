import { z } from "zod";
import { freeTextQuery } from "@/lib/api/freeText";
import { parseIntegrationEndpoint } from "@/lib/integrations/endpointPolicy";
import {
  FAQ_ANSWER_MAX, FAQ_ANSWER_MIN, FAQ_QUESTION_MAX, FAQ_QUESTION_MIN,
} from "@/lib/faq/rules";
import { terms } from "@/config/terminology";
import { CONTACT_EMAIL_RE, CONTACT_PHONE_RE } from "@/lib/legal/contact";
import {
  normaliseReference, normaliseVpa, referenceIsValid, vpaRefusal,
} from "@/lib/payments/payoutMethods";

const IANA = /^[A-Za-z]+\/[A-Za-z_+\-0-9\/]+$/;   // e.g. Asia/Kolkata, Europe/London

export const roleSchema = z.enum(["learner", "mentor", "admin"]);
export const langSchema = z.enum(["en", "hi", "bn"]);

/** Parse booleans from JSON or query strings without the JavaScript
 * Boolean("false") trap used by z.coerce.boolean(). */
const queryBooleanSchema = z.preprocess((value) => {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["true", "1", "yes", "on"].includes(normalized)) return true;
    if (["false", "0", "no", "off", ""].includes(normalized)) return false;
  }
  return value;
}, z.boolean());

export const timezoneSchema = z
  .string()
  .regex(IANA, "Must be an IANA timezone name such as Asia/Kolkata, not an offset");

export const switchRoleSchema = z.object({ role: roleSchema });

export const requestRoleSchema = z.object({ role: z.literal("mentor") });

export const learnerGoalCodeSchema = z.enum(["exam", "job", "promotion", "skill", "career_switch", "certification", "project", "other"]);

export const learnerRegistrationSchema = z.object({
  fullName: z.string().min(2).max(120),
  educationStage: z.enum(["class_12", "graduate", "working", "repeat_aspirant", "other"]),
  background: z.string().max(500).optional(),
  goal: z.string().max(500).optional(),
  interests: z
    .array(z.object({ verticalKey: z.string().min(1), subVertical: z.string().optional() }))
    .min(1, "Choose at least one interest"),
  preferredLanguage: langSchema,
  timezone: timezoneSchema,
  primaryVerticalKey: z.string().min(1).optional(),
  currentLevel: z.number().int().min(1).max(5).optional(),
  currentGoalCode: learnerGoalCodeSchema.optional(),
  institutionName: z.string().trim().min(2).max(160).nullish(),
  areaOfStudy: z.string().trim().min(2).max(160).nullish(),
  onboardingAnswers: z.record(z.unknown()).optional(),
});

/**
 * ⚠️  NO `fullName` HERE, AND THAT IS DELIBERATE. `PATCH /api/me` ALREADY
 *     OWNS IT.
 *
 *     `fullName` was briefly added to this schema so `/settings/profile`
 *     could edit the name, then removed: `patchMeSchema` above already
 *     accepts `username`, `fullName`, `preferredLanguage` and `timezone`,
 *     and `PATCH /api/me` already writes them. The gap was never the API —
 *     it was that NO UI called it.
 *
 *     Two schemas writing one column is how one of them stops being the one
 *     that gets fixed. The focus schema stays about the learning focus; the
 *     editor sends the name to `/api/me`.
 */
export const learnerFocusSchema = z.object({
  primaryVerticalKey: z.string().min(1),
  currentLevel: z.number().int().min(1).max(5),
  currentGoalCode: learnerGoalCodeSchema,
  institutionName: z.string().trim().min(2).max(160).nullish(),
  areaOfStudy: z.string().trim().min(2).max(160).nullish(),
  answers: z.record(z.unknown()).default({}),
});

export const learnerPartnerDiscoveryPreferencesSchema = z.object({
  discoverable: z.boolean(), allowInvites: z.boolean(), showActivityBand: z.boolean(),
}).refine(v => !v.allowInvites || v.discoverable, { message: "Turn on partner discovery before accepting invitations.", path: ["allowInvites"] });

export const partnerLearningInviteSchema = z.object({
  searchSignalId: z.string().uuid(), sessionId: z.string().uuid(), message: z.string().trim().min(3).max(500).nullish(),
});

export const partnerLearningInviteResponseSchema = z.object({ inviteId: z.string().uuid(), accept: z.boolean() });

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A PARTNER EDITING THEIR OWN BIO — AND NOTHING ELSE
 * ═══════════════════════════════════════════════════════════════════════
 *  `GET /api/me` already returned `displayTitle`, `domain` and
 *  `serviceStatus`, but `patchMeSchema` permitted only username, full name,
 *  language and timezone — so a verified partner could not write their own
 *  bio anywhere in the product. That is the paragraph the public profile
 *  page leads with, so it was the one field most worth having.
 *
 *  ⚠️  `primaryDomain` IS EDITABLE, BUT ONLY TO A TRACK ALREADY PROVED.
 *
 *      Skills move: manual testing to SDET, Java to .NET. Freezing the
 *      headline track forever would be wrong, and the schema already
 *      supports the change — migration 026 made `mentor_credentials` one row
 *      per (user, domain) precisely so "re-approving a CUET credential must
 *      not rewrite a BPSC one", and `idx_verification_one_pending_per_domain`
 *      lets an already-verified partner submit evidence for a NEW track.
 *
 *      So adding a skill is a verification, not an edit. What this permits is
 *      choosing which of the tracks you have ALREADY proved is the one your
 *      profile leads with. The route re-checks that with
 *      `isVerifiedIn` — a domain key arriving in a request body is not
 *      evidence of anything.
 *
 *  ⚠️  THE OTHER TWO FIELDS ARE DELIBERATELY NOT HERE. Each is a trust claim
 *      rather than presentation, and self-service editing would quietly undo
 *      a rule enforced elsewhere:
 *
 *      · `displayTitle` mirrors `verified_title`, which migration 011 writes
 *        ONCE and makes immutable. It is the credential a learner is
 *        choosing on. Free-text editing lets somebody publish "BPSC 2024
 *        Rank 1" with no evidence, which is the exact claim this product
 *        exists to check.
 *      · `serviceStatus` gates the serving-government acknowledgement (011).
 *        Flipping to `serving` after approval would bypass a consent step
 *        that exists for the partner's own protection.
 *
 *      Those need an admin path or a re-verification, not a text input. The
 *      bio is safe because it is prose about yourself, and it is still
 *      content-scanned for off-platform contact before it is stored.
 */
export const mentorBioSchema = z.object({
  bio: z.string().trim().max(1000),
  /** Omitted = leave the headline track alone. */
  primaryDomain: z.string().min(1).max(60).optional(),
});

/**
 * Editing a class or a group (migration 144).
 *
 * Two schemas, because the two tiers have different callers and different
 * requirements — presentation is the owner's own words and needs no
 * justification; terms are what a learner agreed to and cannot be changed
 * without one. Bundling them into one optional-everything schema would let
 * a caller omit `reason` on a repricing.
 */
export const editDetailsSchema = z.object({
  title: z.string().trim().min(3).max(160),
  description: z.string().trim().max(4000).nullish().transform((v) => v ?? null),
});

export const editSessionTermsSchema = z.object({
  vertical: z.string().min(1).max(60).nullish().transform((v) => v ?? null),
  pricePaise: z.coerce.number().int().min(0).nullish().transform((v) => v ?? null),
  // 10 characters, matching the function. "typo" is not a reason somebody
  // reading the audit log in a year can act on.
  reason: z.string().trim().min(10).max(500),
});

export const editCampaignTermsSchema = z.object({
  vertical: z.string().min(1).max(60).nullish().transform((v) => v ?? null),
  perLearnerPaise: z.coerce.number().int().min(0).nullish().transform((v) => v ?? null),
  reason: z.string().trim().min(10).max(500),
});

export const mentorRegistrationSchema = z.object({
  fullName: z.string().min(2).max(120),
  domain: z.string().min(1),
  bio: z.string().max(1000).optional(),
  serviceStatus: z.enum([
    "selected_not_joined", "serving", "retired", "private", "student",
  ]),
  preferredLanguage: langSchema,
  timezone: timezoneSchema,
});

export const grantRoleSchema = z.object({
  userId: z.string().uuid(),
  role: z.enum(["mentor", "admin"]),
  reason: z.string().min(3, "A reason is required and is recorded in the audit log"),
});

export const setFlagSchema = z.object({
  scope: z.enum(["flag", "vertical"]),
  key: z.string().min(1),
  enabled: z.boolean(),
  reason: z.string().min(3, "A reason is required and is recorded in the audit log"),
});
export const setFlagAudienceSchema = z
  .object({
    key: z.string().min(1),
    audience: z.enum(["global", "learner", "mentor", "anonymous"]),
    // `null` resets this audience to "follow the master switch" — only
    // meaningful for a per-audience column, never for `global` itself.
    enabled: z.boolean().nullable(),
    reason: z.string().min(3, "A reason is required and is recorded in the audit log"),
  })
  .refine((v) => v.audience !== "global" || v.enabled !== null, {
    message: "The master switch is always definitely on or off, never following itself",
    path: ["enabled"],
  });
export const setFlagOverridesSchema = z.object({
  key: z.string().min(1),
  identifiers: z.array(z.string().min(1)).min(1).max(100),
  action: z.enum(["set_on", "set_off", "clear"]),
  reason: z.string().min(3, "A reason is required and is recorded in the audit log"),
});

/**
 * `none` beats the list — it is the emergency stop. `listed` reaches only
 * the people named in the overrides table. See migration 125.
 */
export const setFlagRolloutSchema = z.object({
  key: z.string().min(1),
  rollout: z.enum(["none", "listed", "all"]),
  reason: z.string().min(3, "A reason is required and is recorded in the audit log"),
});

export const patchMeSchema = z.object({
  username: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{2,39}$/).optional(),
  fullName: z.string().min(2).max(120).optional(),
  preferredLanguage: langSchema.optional(),
  timezone: timezoneSchema.optional(),
});

export const notificationPreferencesSchema = z.object({
  preferredChannel: z.enum(["whatsapp", "email"]).optional(),
  marketingOptIn: z.boolean().optional(),
  feedOptIn: z.boolean().optional(),
  optionalPaused: z.boolean().optional(),
});

export const supportCategorySchema = z.enum([
  "general", "account", "payments", "class", "mentor", "safety", "technical",
  "in_person_request", "mentor_replacement", "learner_seat_transfer",
]);
export const createSupportSchema = z.object({
  name: z.string().max(120).optional(),
  email: z.string().email().max(254).optional(),
  category: supportCategorySchema,
  subject: z.string().min(3).max(160),
  message: z.string().min(5).max(4000),
  context: z.record(z.unknown()).optional(),
});
export const supportMessageSchema = z.object({ message: z.string().min(1).max(4000) });
export const closeSupportSchema = z.object({ reason: z.string().min(3).max(500) });
export const supportBotSchema = z.object({ query: z.string().min(2).max(300) });
export const devPersonaSchema = z.object({
  username: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{2,39}$/),
  fullName: z.string().min(2).max(120),
  role: z.enum(["learner", "mentor", "dual"]),
  learnerState: z.enum(["none", "enrolled_paid", "unpaid", "waitlisted", "refunded", "expired"]).default("none"),
  mentorState: z.enum(["none", "pending", "verified", "verified_kyc"]).default("none"),
});

// ── Lower-environment password login (test-lab/login) ──────────────────
export const testLoginSchema = z.object({
  username: z.string().trim().min(1).max(100),
  password: z.string().min(1).max(200),
});


// ── Demand campaigns and peer invites ─────────────────────────────────
/** Integer paise, never rupees and never a float (rule 1). */
const paise = z
  .number()
  .int("Amounts are integer paise — Rs 99.00 is 9900, not 99")
  .nonnegative();

export const createCampaignSchema = z
  .object({
    title: z.string().min(3).max(160),
    verticalKey: z.string().min(1),
    description: z.string().max(2000).optional(),
    perLearnerPaise: paise,
    /** Zero for a free campaign — its gate is floorLearners, not money. */
    viabilityPaise: paise,
    floorLearners: z.number().int().min(1).max(100).default(3),
    expiresInDays: z.number().int().min(1).max(90).default(30),
    mentorSlots: z.number().int().min(1).max(10).default(1),
  })
  .refine(
    (v) => v.perLearnerPaise === 0 || v.viabilityPaise > 0,
    { message: "A paid campaign needs a viability marker", path: ["viabilityPaise"] }
  )
  .refine(
    (v) => v.perLearnerPaise > 0 || v.viabilityPaise === 0,
    {
      message: "A free campaign is gated on learner count, so its money marker must be 0",
      path: ["viabilityPaise"],
    }
  );

// ── Learning-partner advisory (052) ──────────────────────────────────
export const advisoryKindSchema = z.enum([
  "career_advisory", "portfolio_review", "mock_interview", "onboarding_readiness",
]);

export const createAdvisorySchema = z.object({
  kind: advisoryKindSchema.default("career_advisory"),
  title: z.string().trim().min(5).max(160),
  goal: z.string().trim().min(10).max(1200),
  contextSummary: z.string().trim().max(1200).optional(),
  preferredPartnerId: z.string().uuid().nullish(),
  joiningDate: z.string().date().nullish(),
  desiredStartAt: z.string().datetime({ offset: true }).nullish(),
  timezone: timezoneSchema.default("Asia/Kolkata"),
  language: langSchema.default("en"),
  mode: z.enum(["video", "audio", "text"]).default("video"),
  durationMinutes: z.coerce.number().int().min(20).max(120).default(45),
  budgetMaxPaise: paise.default(0),
  visibility: z.enum(["selected_partner", "verified_partners"]).default("selected_partner"),
  confidentialityAcknowledged: z.literal(true, {
    errorMap: () => ({ message: "Confirm the confidential-information boundary before continuing." }),
  }),
}).superRefine((value, ctx) => {
  if (value.visibility === "selected_partner" && !value.preferredPartnerId) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom, path: ["preferredPartnerId"],
      message: `Choose a ${terms.partner} or allow all verified partners to respond.`,
    });
  }
});

export const acceptAdvisorySchema = z.object({
  scheduledAt: z.string().datetime({ offset: true }),
  pricePaise: paise,
  partnerNote: z.string().trim().max(1200).optional(),
});

export const declineAdvisorySchema = z.object({
  note: z.string().trim().max(1200).optional(),
});

export const cancelAdvisorySchema = z.object({
  reason: z.string().trim().min(3).max(1000),
});

// ── Sessions ──────────────────────────────────────────────────────────
/**
 * 148. Matches the CHECK constraint on all three tables exactly.
 *
 * ⚠️  DECLARED HERE, NOT BESIDE ITS SIBLINGS 1200 LINES DOWN. `const` has no
 *     hoisting, so a reference from `createSessionSchema` below to a
 *     declaration further down the file throws "cannot access before
 *     initialization" the moment this module is imported — which is every
 *     request. Zod schemas are evaluated at module load, not at call time,
 *     so declaration order is load-bearing here in a way it is not for
 *     functions.
 */
export const sessionVisibilitySchema = z.enum(["public", "unlisted", "roster"]);

/**
 * The URL is validated again by the security-definer RPC, where the exact
 * provider hostname allowlist is authoritative. This schema only keeps an
 * obviously malformed payload out of the route before it reaches Postgres.
 */
export const externalMeetingDeliverySchema = z.object({
  provider: z.enum(["google_meet", "zoom"]),
  joinUrl: z.string().trim().min(12).max(2000).url(),
  // This is not a provider-plan inference. The mentor chooses the earliest
  // cutoff that applies to their account or their lesson plan.
  timeLimitMinutes: z.number().int().min(5).max(720),
});

/** 302: continuation meetings, parts 2–6 in order. An empty list removes them. */
export const externalMeetingPartsSchema = z.object({
  joinUrls: z.array(z.string().trim().min(12).max(2000).url()).max(5),
});

/**
 * 302: the join action may name the part it is for (the continuation
 * button sends the next part). Absent or unreadable means "the live part";
 * the database decides either way.
 */
export const externalMeetingJoinPartSchema = z.coerce.number().int().min(1).max(6);

export const createSessionSchema = z.object({
  title: z.string().min(3).max(160),
  verticalKey: z.string().min(1),
  description: z.string().max(2000).optional(),
  /** 0 is free and needs no payment path at all. */
  pricePaise: paise,
  mode: z.enum(["video", "audio", "text"]).default("video"),
  language: langSchema.default("en"),
  scheduledAt: z.string().datetime({ offset: true }),
  durationMinutes: z.number().int().min(10).max(480).default(60),
  timezone: timezoneSchema.default("Asia/Kolkata"),
  floorLearners: z.number().int().min(1).max(100).default(3),
  capacity: z.number().int().min(1).max(500).default(20),
  experienceType: z.enum(["class", "workshop", "webinar"]).default("class"),
  /**
   * 148. Defaults to public, so a caller that predates this — and every
   * existing test — creates exactly what it created before. The service
   * refuses anything but `public` while `enableSessionVisibility` is off,
   * rather than silently downgrading the request.
   */
  visibility: sessionVisibilitySchema.default("public"),
  workshop: z.object({
    preparation: z.string().max(3000).optional(), materials: z.array(z.string().min(1).max(120)).max(30).default([]), equipment: z.array(z.string().min(1).max(120)).max(30).default([]),
    safety: z.string().max(3000).optional(), showcase: z.boolean().default(false), secondCamera: z.boolean().default(false),
  }).optional(),
  webinar: z.object({ presenterLimit: z.number().int().min(1).max(8).default(3), chat: z.boolean().default(true), qna: z.boolean().default(true), polls: z.boolean().default(true) }).optional(),
});

// ── I4 recurring series ────────────────────────────────────────────────
export const seriesCadenceSchema = z.enum(["daily", "weekly", "fortnightly"]);

export const createSeriesSchema = z.object({
  // ⚠️  149, NOT 160. `create_series` names each occurrence
  //     "<title> — <i> of <occurrences>" and `sessions.title` itself is
  //     capped at 160 — a title submitted at the ordinary 160-char limit
  //     would pass this check and then blow that one, deep inside the
  //     RPC's loop, as a raw constraint violation on some occurrence past
  //     the first. 149 leaves room for the longest suffix this schema can
  //     produce (" — 52 of 52", 11 characters).
  title: z.string().min(3).max(149, "Leave room for \" — 1 of N\" — try a shorter title"),
  verticalKey: z.string().min(1),
  cadence: seriesCadenceSchema.default("weekly"),
  // Matches the CHECK on session_series.occurrences exactly.
  occurrences: z.number().int().min(2).max(52),
  /** Per occurrence, integer paise. 0 is a free series. */
  pricePaise: paise,
  firstAt: z.string().datetime({ offset: true }),
  durationMinutes: z.number().int().min(10).max(480).default(60),
  timezone: timezoneSchema.default("Asia/Kolkata"),
  // Matches create_series's own default (2) — NOT createSessionSchema's
  // (3). A series commits a mentor to many dates at once, so the bar to
  // "will run" is deliberately lower per occurrence.
  floorLearners: z.number().int().min(1).max(100).default(2),
  capacity: z.number().int().min(1).max(500).default(20),
});

export const confirmCampaignSchema = z.object({
  scheduledAt: z.string().datetime({ offset: true }),
  durationMinutes: z.number().int().min(10).max(480).default(60),
  timezone: timezoneSchema.default("Asia/Kolkata"),
  mode: z.enum(["video", "audio", "text"]).default("video"),
});

export const markAttendanceSchema = z.object({
  present: z.array(z.string().uuid()).default([]),
  absent: z.array(z.string().uuid()).default([]),
});

export const rateSessionSchema = z.object({
  stars: z.number().int().min(1).max(5),
  review: z.string().min(3).max(2000).optional(),
});

// ── Scheduling (Sprint 4) ─────────────────────────────────────────────
/** A reason is mandatory on both: the participant is shown it. */
export const rescheduleSessionSchema = z.object({
  scheduledAt: z.string().datetime({ offset: true }),
  reason: z.string().min(3).max(1000),
});

export const cancelSessionSchema = z.object({
  reason: z.string().min(3).max(1000),
});

export const scheduleResponseSchema = z.object({
  response: z.enum(["accepted", "withdrawn"]),
});

export const contestNoShowSchema = z.object({
  explanation: z.string().min(10).max(2000),
});

// ── Payments ──────────────────────────────────────────────────────────
export const startCheckoutSchema = z.object({
  sessionId: z.string().uuid(),
});

export const requestRefundSchema = z.object({
  orderId: z.string().uuid(),
  /** Integer paise. A rupee float here would be a rounding loss at scale. */
  amountPaise: paise.refine((v) => v > 0, "A refund must be greater than zero"),
  reason: z.string().min(3).max(1000),
});

export const releasePayoutSchema = z.object({
  orderId: z.string().uuid(),
  tranche: z.number().int().min(1).max(10).default(1),
});

// ── Disputes, chargebacks, reconciliation (Sprint 5) ──────────────────
export const raiseDisputeSchema = z.object({
  sessionId: z.string().uuid(),
  tranche: z.number().int().min(1).max(10),
  // Longer than a refund reason on purpose: this holds a mentor's money,
  // and "didn't like it" is not something an admin can adjudicate.
  reason: z.string().min(10).max(2000),
});

export const resolveDisputeSchema = z.object({
  disputeId: z.string().uuid(),
  direction: z.enum(["mentor", "learners"]),
  reason: z.string().min(10).max(2000),
});

export const markMilestoneSchema = z.object({
  deliverableId: z.string().uuid(),
});

// ── Payment stages, authored by the class's partner (migration 266) ─────
/** Mirrors `payment_stage_label_refusal` and the 12-stage limit in 266. */
export const PAYMENT_STAGE_LABEL_MIN = 3;
export const PAYMENT_STAGE_LABEL_MAX = 120;
export const MAX_PAYMENT_STAGES = 12;

const paymentStageLabel = z
  .string()
  .trim()
  .min(PAYMENT_STAGE_LABEL_MIN, `Name the stage in at least ${PAYMENT_STAGE_LABEL_MIN} characters.`)
  .max(PAYMENT_STAGE_LABEL_MAX, `Keep the stage name to ${PAYMENT_STAGE_LABEL_MAX} characters.`);

/** The class and, for a stage route, the stage — both from the URL. */
export const paymentStageRouteSchema = z.object({
  sessionId: z.string().uuid(),
  stageId: z.string().uuid().optional(),
});

export const addPaymentStageSchema = z.object({
  label: paymentStageLabel,
  /** A part of the same class (`session_chapters`), or null for the whole class. */
  chapterId: z.string().uuid().nullable().optional(),
});

/** One change per request, so each is audited as exactly what it was. */
export const updatePaymentStageSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("rename"), label: paymentStageLabel }),
  z.object({ action: z.literal("move"), position: z.number().int().min(1).max(MAX_PAYMENT_STAGES) }),
  z.object({ action: z.literal("link"), chapterId: z.string().uuid().nullable() }),
]);

export const recordChargebackSchema = z.object({
  gatewayChargebackId: z.string().min(3).max(200),
  gatewayOrderId: z.string().min(3).max(200),
  amountPaise: paise.refine((v) => v > 0, "A chargeback must be greater than zero"),
  reason: z.string().min(3).max(1000),
});

export const resolveRecoverySchema = z.object({
  caseId: z.string().uuid(),
  outcome: z.enum(["recovered", "written_off", "waived"]),
  note: z.string().min(5).max(2000),
});

/** 273. A resolution note needs this many words as well as 10 characters. */
export const MIN_RESOLUTION_WORDS = 5;

/**
 * Words as resolve_discrepancy counts them (273): whitespace-separated tokens
 * that contain a letter or digit, so "ok ok" padding and punctuation do not count.
 */
export function resolutionWordCount(note: string): number {
  return note.trim().split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

export const resolveDiscrepancySchema = z.object({
  id: z.string().uuid(),
  // Must say what was CHECKED, not just what was decided — the whole point
  // of forbidding automatic correction is that a human looked.
  resolution: z.string().min(10).max(2000).refine(
    (note) => resolutionWordCount(note) >= MIN_RESOLUTION_WORDS,
    { message: "Say what you checked and what you did, in at least five words." },
  ),
});

export const runReconciliationSchema = z.object({
  runDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").optional(),
  // 285: reconcile one provider's orders. Omitted: the PAYMENTS_GATEWAY default, as before.
  gateway: z.enum(["razorpay", "cashfree", "payu", "instamojo", "easebuzz"]).optional(),
});

// ── Refund policy tiers and admin scopes (Sprint 6) ───────────────────
export const refundTier = z.enum(["flexible", "standard", "strict"]);

/**
 * The five non-delivery situations are listed explicitly rather than
 * inferred. A caller must name what happened; the server decides what it
 * is worth.
 */
export const refundSituation = z.enum([
  "mentor_cancelled", "pool_not_filled", "mentor_no_show",
  "not_held", "platform_cancelled", "partial_delivery",
  "learner_withdrawal", "learner_no_show",
]);

export const setSessionTierSchema = z.object({
  sessionId: z.string().uuid(),
  tier: refundTier,
});

// ── 157/158, reachable at last (165) ───────────────────────────────────

/**
 * An institution's own refund policy.
 *
 * ⚠️  AT LEAST ONE TIER, and the database re-checks it against the
 *     platform's allowed set. A college may be stricter than the platform,
 *     never laxer — an empty list would mean no class could be sold to their
 *     students at all, which reads as a broken cohort rather than a policy.
 */
/**
 * A seasonal spotlight (104) — an exam date or deadline shown to learners.
 *
 * ⚠️  THIS ROUTE TOOK FIFTEEN FIELDS STRAIGHT FROM THE BODY WITH NO
 *     VALIDATION, found by `verify:boundary-validation`. Staff-scoped, so
 *     not reachable by a learner — but rule 8 says validate at the boundary
 *     regardless, and two of these fields are rendered TO learners:
 *
 *       · `sourceUrl` becomes a link on the spotlight card. Unconstrained, it
 *         accepts `javascript:` and `data:` — the same reasoning that gave
 *         mentor profile links a hostname allowlist in S12.2.
 *       · `priority` went through `Number(b.priority ?? 50)`, so any
 *         non-numeric string became NaN and was handed to the RPC.
 */
export const seasonalEventSchema = z.object({
  id: z.string().uuid().nullish(),
  title: z.string().trim().min(3).max(160),
  summary: z.string().trim().max(1000).nullish(),
  eventType: z.enum(["exam", "result", "application", "counselling", "deadline", "other"]),
  verticalKey: z.string().trim().max(40).nullish(),
  domainKey: z.string().trim().max(40).nullish(),
  // https only, like every other learner-visible link in the product.
  sourceUrl: z.string().trim().url().startsWith("https://").max(1000).nullish(),
  sourceLabel: z.string().trim().max(120).nullish(),
  official: z.boolean().default(false),
  importantAt: z.string().datetime({ offset: true }).nullish(),
  visibleFrom: z.string().datetime({ offset: true }),
  visibleUntil: z.string().datetime({ offset: true }),
  priority: z.number().int().min(0).max(100).default(50),
  ctaLabel: z.string().trim().min(2).max(60).default("Explore"),
  // A path on this site, never an absolute URL: a spotlight is our own
  // navigation, and an off-site call to action is how a staff account
  // becomes a redirector.
  ctaHref: z.string().trim().regex(/^\/[^/]/, "must be a path on this site").max(300).default("/search"),
  status: z.enum(["draft", "active", "archived"]).default("draft"),
  reason: z.string().trim().min(10, "Say why in at least ten characters").max(1000),
}).refine((v) => Date.parse(v.visibleUntil) > Date.parse(v.visibleFrom), {
  message: "The spotlight must stop being visible after it starts",
  path: ["visibleUntil"],
});

export const institutionRefundPolicySchema = z.object({
  allowedTiers: z.array(refundTier).min(1, "Allow at least one tier"),
  requiredTier: refundTier.nullish(),
  reason: z.string().trim().min(10, "Say why in at least ten characters").max(1000),
});

export const institutionMentorSchema = z.object({
  /** By username, like every other person-picker — never by raw id. */
  username: z.string().trim().min(1).max(100),
});

export const respondInstitutionInviteSchema = z.object({
  institutionId: z.string().uuid(),
  accept: z.boolean(),
});

export const requestDelegationSchema = z.object({
  mentorId: z.string().uuid(),
  // Ten, not three: staff read this and the institution is told the answer.
  reason: z.string().trim().min(10, "Say why in at least ten characters").max(1000),
});

export const decideDelegationSchema = z.object({
  requestId: z.string().uuid(),
  approve: z.boolean(),
  reason: z.string().trim().min(10, "The institution reads this decision").max(1000),
});

/**
 * The per-class terms negotiation (158's table, 165's writers).
 *
 * One endpoint, four actions, because they are four transitions of ONE state
 * machine — splitting them across routes would let two of them disagree
 * about what the current state is.
 */
export const classTermsSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("propose"), sessionId: z.string().uuid(), tier: refundTier }),
  z.object({ action: z.literal("agree"), sessionId: z.string().uuid() }),
  z.object({
    action: z.literal("escalate"), sessionId: z.string().uuid(),
    reason: z.string().trim().min(10, "Staff read this before deciding").max(1000),
  }),
]);

/**
 * Start recording in the class (202).
 *
 * ⚠️  A DISCRIMINATED UNION, so `grant` cannot arrive without a `userId`
 *     and `start` cannot smuggle one. The waiting-room schema is the same
 *     shape, and getting the discriminator name wrong there cost a
 *     screenshot run: the API answered "Invalid discriminator value.
 *     Expected 'add_resource' | 'ask' | 'vote' | 'moderate'" and the
 *     arrangement fell back to "/" — so the field name is `action` here
 *     too, for consistency rather than novelty.
 */
export const liveRecordingActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start") }),
  z.object({ action: z.literal("stop") }),
  z.object({
    action: z.literal("request"),
    // Matches the CHECK in 202 so a too-short reason is a 422 naming the
    // field rather than a raw constraint violation.
    reason: z.string().trim().min(3).max(300).optional(),
  }),
  z.object({ action: z.literal("grant"), userId: z.string().uuid() }),
]);

export const arbitrateClassTermsSchema = z.object({
  cohortId: z.string().uuid(),
  sessionId: z.string().uuid(),
  tier: refundTier,
  reason: z.string().trim().min(10, "Both sides read this").max(1000),
});

export const refundQuoteSchema = z.object({
  orderId: z.string().uuid(),
  situation: refundSituation,
});

export const refundBySituationSchema = z.object({
  orderId: z.string().uuid(),
  situation: refundSituation,
  /**
   * OPTIONAL (263): "never block someone getting their money back". Trimmed;
   * blank or null arrives as absent, and the database stores a neutral
   * sentence for the situation's reason code instead, so the credit-note
   * line is never empty. Still capped at 1000.
   *
   * ⚠️  ONLY THIS SCHEMA. `requestRefundSchema` above is the amount-driven
   *     refund staff use, and staff discretion must be justified in the
   *     audit row (rule 6) — its reason stays required, and so does the
   *     database's for any caller who is not the order's learner or payer.
   */
  reason: z
    .string()
    .trim()
    .max(1000)
    .nullish()
    .transform((v) => (v ? v : undefined)),
  /**
   * Which rail the learner asked for, if they were offered the choice (159).
   *
   * ⚠️  OPTIONAL, AND ABSENT DOES NOT MEAN "cash". Silence means no
   *     preference was expressed and the configured default applies;
   *     collapsing the two would make the credit rail unreachable for
   *     anybody who never saw the control. `settle_refund_as_credit`
   *     records which of the two it was, because "they chose this" and "we
   *     chose it for them" are different facts in a dispute.
   */
  railPreference: z.enum(["cash", "credit"]).optional(),
});

export const policyOverrideSchema = z.object({
  userId: z.string().uuid(),
  // At least one tier must remain, or the mentor cannot publish at all.
  allowedTiers: z.array(refundTier).min(1),
  reason: z.string().min(10).max(2000),
});

/**
 * ⚠️  THIS LIST AND `AdminScope` IN `lib/auth/guards.ts` MUST AGREE, AND
 *     NOTHING CHECKS THAT THEY DO. A scope present in the union but
 *     absent here cannot be granted through the API at all — the grant
 *     screen would 422 on a value the rest of the product treats as
 *     real. Keep them in step by hand until something enforces it.
 */
export const adminScope = z.enum(["verification", "finance", "safety", "platform"]);

export const setScopesSchema = z.object({
  userId: z.string().uuid(),
  scopes: z.array(adminScope).min(1),
  reason: z.string().min(10).max(2000),
});

// ── Payer, seats, recovery, follows (Sprint 6 B2/B4/B6) ───────────────
export const seatOrderSchema = z.object({
  sessionId: z.string().uuid(),
  // Capped here as well as in the RPC: "how many seats" is otherwise an
  // unbounded number multiplied by a price.
  beneficiaries: z.array(z.string().uuid()).min(1).max(10),
});

export const paymentRequestSchema = z.object({
  sessionId: z.string().uuid(),
  note: z.string().max(280).optional(),
});

export const claimPaymentSchema = z.object({
  token: z.string().min(32).max(200),
});

/**
 * A phone, not an account id. The endpoint deliberately cannot tell you
 * whether the number belongs to anyone.
 */
export const beginRecoverySchema = z.object({
  phone: z.string().min(8).max(20),
});

export const completeRecoverySchema = z.object({
  phone: z.string().min(8).max(20),
  code: z.string().regex(/^\d{6}$/, "Six digits"),
});

// ── Phone sign-in (041) ────────────────────────────────────────────────
export const sendPhoneSigninSchema = z.object({
  phone: z.string().min(8).max(20),
});

export const completePhoneSigninSchema = z.object({
  phone: z.string().min(8).max(20),
  code: z.string().regex(/^\d{6}$/, "Six digits"),
  /**
   * ⚠️  `fullName` IS GONE, AND ITS ABSENCE IS THE POINT.
   *
   *     It was here because signing in with an unrecognised number used to
   *     CREATE the account, and this was the only chance to name it. Phone
   *     OTP no longer creates anything — see `phoneSignIn.ts` — so a name
   *     collected here would have nothing to name. Sign-up collects it, at
   *     `completePhoneSignupSchema` below.
   */
  next: z.string().optional(),
});

/**
 * The local payment simulator (`POST /api/dev/payments/simulate`). `outcome`
 * is an enum rather than a boolean so a third case — a pending or disputed
 * capture — can be added without changing every caller's shape.
 */
export const simulatePaymentSchema = z.object({
  orderId: z.string().uuid(),
  outcome: z.enum(["captured", "failed"]),
});

/**
 * ── Phone sign-UP ─────────────────────────────────────────────────────────
 *
 * Deliberately separate schemas from sign-in, mirroring the two service files.
 * Sign-in refuses a number with no account; sign-up refuses one that has an
 * account. Neither can drift into being the other.
 */
export const sendPhoneSignupSchema = z.object({
  phone: z.string().min(8).max(20),
});

export const completePhoneSignupSchema = z.object({
  phone: z.string().min(8).max(20),
  code: z.string().regex(/^\d{6}$/, "Six digits"),
  /**
   * ⚠️  BOTH REQUIRED — NOT `.optional()`, WHICH IS THE WHOLE REASON THIS
   *     SCHEMA EXISTS.
   *
   *     `profiles.username` has been nullable since migration 034 and every
   *     account ever created arrived with it null, because the only paths
   *     that created accounts were side effects of signing in. Every
   *     person-picker in the product resolves by username, so those people
   *     are signed in and findable by nobody.
   *
   *     The regex is the one `patchMeSchema` uses and the one the column's
   *     CHECK constraint enforces. Three copies of a rule is two too many,
   *     but the alternative — a server that accepts what the database will
   *     reject — is worse. If this ever changes, all three move together.
   */
  fullName: z.string().trim().min(2).max(120),
  username: z.string().trim().regex(
    /^[A-Za-z0-9][A-Za-z0-9._-]{2,39}$/,
    "3 to 40 characters: letters, numbers, dot, dash or underscore, starting with a letter or number."
  ),
  next: z.string().optional(),
});

export const adminRecoverSchema = z.object({
  userId: z.string().uuid(),
  newEmail: z.string().email(),
  // Long minimum on purpose: "verified" is not evidence. The reviewer has
  // to write down what they actually looked at.
  evidence: z.string().min(20).max(2000),
});

export const followSchema = z.object({
  mentorId: z.string().uuid(),
});

// ── Topics (Sprint 7) ─────────────────────────────────────────────────
/**
 * Free text, and deliberately permissive. A topic is a word somebody
 * typed — the only limits are length and count, because anything
 * stricter starts deciding what people are allowed to want.
 *
 * Normalisation to a slug happens in the database so two spellings of the
 * same thing converge no matter which caller wrote them.
 */
export const setTopicsSchema = z.object({
  topics: z.array(z.string().min(1).max(60)).max(20),
  role: z.enum(["mentor", "learner"]).optional(),
  /** When present, tags the session instead of the caller. Mentor only. */
  sessionId: z.string().uuid().optional(),
});

// ── Safety (Sprint 4) ─────────────────────────────────────────────────
export const fileReportSchema = z.object({
  reportedId: z.string().uuid(),
  sessionId: z.string().uuid().optional(),
  category: z.enum([
    "harassment", "inappropriate_content", "no_show",
    "misrepresentation", "off_platform_payment", "spam", "other",
  ]),
  detail: z.string().min(10).max(4000),
});

export const resolveReportSchema = z.object({
  reportId: z.string().uuid(),
  outcome: z.enum(["upheld", "dismissed"]),
  resolution: z.string().min(3).max(2000),
});

export const blockUserSchema = z.object({
  userId: z.string().uuid(),
  reason: z.string().max(500).optional(),
});

export const createInviteSchema = z.object({
  /** A known platform user, when the invite is addressed to one. */
  inviteeUserId: z.string().uuid().optional(),
  /** Phone or email for someone not on the platform yet. */
  inviteeContact: z.string().min(3).max(160).optional(),
});

export const mentorAcceptCampaignSchema = z.object({
  outline: z.string().min(10, "Learners need an outline of what you will teach before they pay").max(4000),
});

// ── 265. The pool's creator chooses its partner ─────────────────────────
/** An offer is a plan, never a price: the members' price is locked. */
export const poolOfferSchema = z.object({
  outline: z.string().trim().min(10, "Describe what you will teach in at least 10 characters").max(4000),
});

/** A username, as typed — with or without the leading @ (034's format). */
export const poolPartnerInviteSchema = z.object({
  username: z.string().trim().min(1, "Enter the partner's username").max(41)
    .regex(/^@?[A-Za-z0-9][A-Za-z0-9._-]{2,39}$/, "That is not a username"),
});

// ── Phone verification (S2.3) ─────────────────────────────────────────
/** Shape only. Normalisation to E.164 happens in src/lib/otp/provider.ts. */
export const sendOtpSchema = z.object({
  phone: z.string().min(6).max(20),
});

export const verifyOtpSchema = z.object({
  phone: z.string().min(6).max(20),
  code: z.string().regex(/^\d{6}$/, "The code is 6 digits"),
});

// ── Mentor profile links ──────────────────────────────────────────────
/**
 * Only shape is checked here. The security ruleset — allowlist, shorteners,
 * payment and messaging domains — lives in src/lib/mentors/links.ts, so it
 * is unit-testable without Zod and reusable by the admin queue.
 */
export const profileLinkSchema = z.object({
  url: z.string().min(4).max(300),
});

export const reviewProfileLinkSchema = z
  .object({
    linkId: z.string().uuid(),
    decision: z.enum(["approve", "reject"]),
    note: z.string().max(1000).optional(),
  })
  .refine(
    (v) => v.decision !== "reject" || (v.note ?? "").trim().length >= 3,
    { message: "A rejection note is required and is shown to the mentor", path: ["note"] }
  );

/**
 * 184 — a moderation verdict on one image.
 *
 * The rejection reason is required HERE as well as in the database, because
 * the person whose photograph is refused is shown this exact sentence. A
 * reason enforced only by a CHECK constraint arrives as a 500, not as an
 * explanation, which is the opposite of what a rejection needs to be.
 */
export const moderateMediaSchema = z
  .object({
    assetId: z.string().uuid(),
    decision: z.enum(["approved", "rejected"]),
    reason: z.string().max(500).optional(),
  })
  .refine(
    (v) => v.decision !== "rejected" || (v.reason ?? "").trim().length >= 3,
    { message: "Say why it was refused — the person is shown this", path: ["reason"] }
  );

// ── Mentor verification ───────────────────────────────────────────────
export const serviceStatusSchema = z.enum([
  "selected_not_joined", "serving", "retired", "private", "student",
]);

export const verificationDocumentSchema = z.object({
  // 306: admit card, work proof, certificate and degree earn their own badges.
  kind: z.enum(["result", "government_id", "sanction_letter", "admit_card", "work_proof", "certificate", "degree"]),
  /** A storage PATH inside the private bucket, never a URL. */
  storagePath: z.string().min(1).max(400).refine(
    (p) => !/^https?:\/\//i.test(p),
    "Store the storage path, not a URL"
  ),
  sha256: z.string().regex(/^[a-f0-9]{64}$/, "Expected a hex sha256").optional(),
});

export const submitVerificationSchema = z.object({
  claimedTitle: z.string().min(3).max(120),
  exam: z.string().min(1).max(80),
  stage: z.string().min(1).max(80),
  verticalKey: z.string().min(1),
  serviceStatus: serviceStatusSchema,
  // 306: at least one piece of evidence (a sanction letter alone proves
  // nothing). Which ones are REQUIRED depends on how tutors join right now,
  // so that rule is `verificationDocumentsRefusal`, checked by the service.
  documents: z
    .array(verificationDocumentSchema)
    .min(1)
    .refine((docs) => docs.some((d) => d.kind !== "sanction_letter"), "Add at least one document to check"),
});

// ── Phase D (migration 028) ───────────────────────────────────────────

export const askQuestionSchema = z.object({
  sessionId: z.string().uuid(),
  // Matches the CHECK in 028. Validating here as well means a too-short
  // question is a 422 naming the field, not a raw constraint violation.
  body: z.string().trim().min(5).max(1000),
  anonymous: z.boolean().default(false),
});

export const askPreJoinQuestionSchema = z.object({
  sessionId: z.string().uuid(),
  body: z.string().trim().min(10).max(500),
});

export const preJoinQuestionSettingsSchema = z.object({
  enabled: z.boolean(),
});

export const moderateQuestionSchema = z.object({
  questionId: z.string().uuid(),
  hidden: z.boolean(),
  reason: z.string().trim().min(3).max(300).optional(),
}).superRefine((value, ctx) => {
  if (value.hidden && !value.reason) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["reason"], message: "A reason is required when hiding a question" });
  }
});

export const answerQuestionSchema = z.object({
  questionId: z.string().uuid(),
  answer: z.string().trim().min(5).max(2000),
});

export const voteQuestionSchema = z.object({
  questionId: z.string().uuid(),
  voted: z.boolean(),
});

export const issueCertificatesSchema = z.object({
  sessionId: z.string().uuid(),
});

export const claimReferralSchema = z.object({
  // Not `.uuid()` — a referral code is 8 characters somebody types off a
  // message. Upper-cased at the database, so accept either case here.
  code: z.string().trim().min(4).max(16),
});

export const searchSchema = z.object({
  query: z.string().trim().max(120).optional(),
  vertical: z.string().trim().max(60).nullish(),
  language: z.enum(["en", "hi", "bn"]).nullish(),
  maxPricePaise: z.coerce.number().int().min(0).nullish(),
  freeOnly: z.coerce.boolean().default(false),
  limit: z.coerce.number().int().min(1).max(100).default(40),
  /**
   * 193. Filter by the state a class is actually in.
   *
   * ⚠️  `cancelled` IS DELIBERATELY NOT ACCEPTED. Nobody browses for
   *     cancelled classes, and offering it as a filter advertises our own
   *     failures. The SQL refuses it a second time regardless, because a
   *     schema is not a security boundary for a function granted to `anon`.
   *
   *     Comma-separated in the query string (`?states=open,in_progress`)
   *     because this is a URL people edit and share by hand.
   */
  states: z.string().trim().max(80).optional().transform((raw) => {
    if (!raw) return undefined;
    const allowed = ["open", "full", "in_progress", "completed"];
    const picked = raw.split(",").map((s) => s.trim()).filter((s) => allowed.includes(s));
    return picked.length > 0 ? picked : undefined;
  }),
});

// ── Live delivery (migration 029) ─────────────────────────────────────

export const postMessageSchema = z.object({
  body: z.string().trim().min(1).max(2000),
  replyTo: z.string().uuid().nullish(),
});

export const hideMessageSchema = z.object({
  messageId: z.string().uuid(),
  // Required, and stored. It is what a safety reviewer reads later, and
  // the audit row is worthless without it.
  reason: z.string().trim().min(3).max(500),
});

export const chatSettingsSchema = z
  .object({
    enabled: z.boolean().optional(),
    postingEnabled: z.boolean().optional(),
    repliesEnabled: z.boolean().optional(),
    cooldownSeconds: z.coerce.number().int().min(0).max(300).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: "Send at least one setting to change",
  });

export const pulseSchema = z.object({
  signal: z.enum(["following", "too_fast", "too_slow", "lost", "louder", "repeat_that"]),
});

/**
 * A learner's answer to a proposed substitute (130).
 *
 * No amount field and no session field: the route carries the session and
 * the server computes what is owed. A body that could name a refund amount
 * is a body that eventually will.
 */
export const replacementResponseSchema = z.object({
  response: z.enum(["accepted", "declined"]),
});

export const requestChaptersSchema = z.object({
  // ⚠️  IDS ONLY. There is deliberately no amount field — the server totals
  //     the chapter rows. A body that could carry a price is a body that
  //     eventually will.
  chapterIds: z.array(z.string().uuid()).min(1).max(50),
});

const captionTrackSchema = z.object({
  uploadId: z.string().uuid(),
  languageCode: z.string().trim().regex(/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/, "Use a BCP-47 language code such as en, hi or en-IN."),
  label: z.string().trim().min(2).max(80),
  isDefault: z.boolean().default(false),
});

export const publishRecordingSchema = z.object({
  // IDs, not paths. The server resolves each reservation to its path after
  // checking session, uploader, purpose, object metadata and upload state.
  uploadId: z.string().uuid(),
  durationSeconds: z.coerce.number().int().min(1).nullish(),
  captionTracks: z.array(captionTrackSchema).max(8).default([]),
  // Backward-compatible request shape for older clients. The route converts
  // it to an English track when captionTracks is absent.
  captionsUploadId: z.string().uuid().nullish(),
}).superRefine((value, ctx) => {
  const tracks = value.captionTracks;
  const languages = new Set<string>();
  let defaults = 0;
  for (const [index, track] of tracks.entries()) {
    const language = track.languageCode.toLowerCase();
    if (languages.has(language)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["captionTracks", index, "languageCode"], message: "Each subtitle language may appear only once." });
    }
    languages.add(language);
    if (track.isDefault) defaults += 1;
  }
  if (defaults > 1) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["captionTracks"], message: "Choose at most one default subtitle language." });
  }
});

export const recordingProgressSchema = z.object({
  positionSeconds: z.coerce.number().int().min(0).max(24 * 60 * 60),
  durationSeconds: z.coerce.number().int().positive().max(24 * 60 * 60).nullish(),
  completed: z.boolean().default(false),
});

export const reserveRecordingUploadSchema = z.object({
  purpose: z.enum(["recording", "captions"]),
  fileName: z.string().trim().min(1).max(255),
  contentType: z.enum(["video/mp4", "text/vtt"]),
  sizeBytes: z.coerce.number().int().positive().max(5 * 1024 * 1024 * 1024),
}).superRefine((value, ctx) => {
  if (value.purpose === "recording" && value.contentType !== "video/mp4") {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["contentType"], message: "Recording must be MP4." });
  }
  if (value.purpose === "captions" && value.contentType !== "text/vtt") {
    // Plain words for the person uploading: "WebVTT" is a format name.
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["contentType"], message: "Subtitle files must be .vtt files." });
  }
  if (value.purpose === "captions" && value.sizeBytes > 5 * 1024 * 1024) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["sizeBytes"], message: "Subtitle files must be 5 MB or smaller." });
  }
});

export const abandonRecordingUploadsSchema = z.object({
  uploadIds: z.array(z.string().uuid()).min(1).max(4),
});

// ── Phase G / H / I (migrations 030–032) ──────────────────────────────

export const followTopicSchema = z
  .object({
    slug: z.string().trim().min(1).max(80).optional(),
    // A free-text label that may not be an existing topic yet (G8: the
    // "follow the topic" affordance on a zero-result search). Creating
    // from a label is meaningless for unfollow, so DELETE never accepts it.
    label: z.string().trim().min(2).max(80).optional(),
  })
  .refine((v) => Boolean(v.slug) || Boolean(v.label), {
    message: "Provide either an existing topic's slug or a label to create one",
    path: ["slug"],
  });

/** I2 — admin topic merge. Longer reason floor: this moves data and the
 *  old slug becomes a permanent redirect, closer to setScopes than to a
 *  routine reject note. */
export const mergeTopicsSchema = z
  .object({
    source: z.string().trim().min(1).max(80),
    target: z.string().trim().min(1).max(80),
    reason: z.string().trim().min(10).max(1000),
  })
  .refine((v) => v.source !== v.target, {
    message: "Source and target must be different topics",
    path: ["target"],
  });

// Support-centre schemas already exist above (`createSupportSchema`,
// `supportMessageSchema`, `closeSupportSchema`, `supportCategorySchema`) —
// added with migration 035. Reusing them rather than adding a second set:
// two validators for one endpoint is how the two drift.

export const attachMaterialSchema = z.object({
  title: z.string().trim().min(1).max(160),
  // A storage path, never a URL (rule 9).
  storagePath: z.string().trim().min(3).max(500),
  deliverableId: z.string().uuid().nullish(),
  contentType: z.string().trim().max(120).nullish(),
  sizeBytes: z.coerce.number().int().min(0).nullish(),
});

// ── Co-teaching lifecycle (036) ───────────────────────────────────────

/**
 * Basis points, never a percentage and never a float.
 *
 * Capped at 9999 rather than 10000 because the lead must keep something —
 * the database refuses `SHARES_MUST_TOTAL_10000` anyway, but a form that
 * accepts 100% and then fails is a worse experience than one that cannot
 * express it.
 */
const shareBps = z
  .number()
  .int("A share is basis points — 40% is 4000, not 40 and not 0.4")
  .min(1)
  .max(9999);

export const addCoMentorSchema = z.object({
  mentorId: z.string().uuid(),
  shareBps,
});

export const respondCoMentorSchema = z.object({ accept: z.boolean() });

export const removeCoMentorSchema = z.object({ mentorId: z.string().uuid() });

// ── Institutions and cohorts (037) ────────────────────────────────────

export const institutionKindSchema = z.enum(["college", "coaching_centre", "school", "other"]);
export const cohortMemberRoleSchema = z.enum(["learner", "mentor"]);

export const createInstitutionSchema = z.object({
  name: z.string().trim().min(2).max(160),
  kind: institutionKindSchema.default("college"),
  city: z.string().trim().max(120).nullish(),
  state: z.string().trim().max(120).nullish(),
  contactEmail: z.string().email().max(254).nullish(),
});

export const addInstitutionAdminSchema = z.object({
  // Either — the UI resolves a username so nobody pastes a UUID (034).
  userId: z.string().uuid().optional(),
  username: z.string().trim().min(3).max(40).optional(),
  adminRole: z.enum(["owner", "staff"]).default("staff"),
}).refine((v) => v.userId != null || v.username != null, {
  message: "A person is identified by userId or username",
  path: ["username"],
});

export const createCohortSchema = z.object({
  institutionId: z.string().uuid(),
  name: z.string().trim().min(2).max(160),
  verticalKey: z.string().trim().min(1).max(60),
  description: z.string().trim().max(2000).nullish(),
  // Dates, not timestamps: a cohort runs over days and a time of day would
  // imply a timezone this row has no business holding.
  startsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  endsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
});

export const inviteToCohortSchema = z.object({
  userId: z.string().uuid().optional(),
  username: z.string().trim().min(3).max(40).optional(),
  memberRole: cohortMemberRoleSchema.default("learner"),
}).refine((v) => v.userId != null || v.username != null, {
  message: "A person is identified by userId or username",
  path: ["username"],
});

export const respondCohortInviteSchema = z.object({ accept: z.boolean() });

export const cohortMemberSchema = z.object({ userId: z.string().uuid() });

export const cohortSessionSchema = z.object({ sessionId: z.string().uuid() });

export const verifyInstitutionSchema = z.object({
  verified: z.boolean(),
  reason: z.string().trim().min(3).max(500),
});


export const institutionIntegrationEventSchema = z.enum([
  "cohort.member_activated",
  "cohort.session_attached",
  "attendance.recorded",
  "certificate.issued",
  "recording.published",
]);

export const upsertInstitutionIntegrationSchema = z.object({
  integrationId: z.string().uuid().nullish(),
  kind: z.enum(["signed_webhook", "csv_export"]),
  displayName: z.string().trim().min(2).max(120),
  endpointUrl: z.string().url().superRefine((value, ctx) => {
    try { parseIntegrationEndpoint(value); }
    catch (error) { ctx.addIssue({ code: z.ZodIssueCode.custom, message: error instanceof Error ? error.message : "A public HTTPS endpoint is required" }); }
  }).nullish(),
  secretKeyRef: z.string().trim().regex(/^[A-Z][A-Z0-9_]{2,39}$/).nullish(),
  eventTypes: z.array(institutionIntegrationEventSchema).min(1).max(20).default([
    "cohort.member_activated",
    "cohort.session_attached",
    "attendance.recorded",
    "certificate.issued",
    "recording.published",
  ]),
}).superRefine((value, ctx) => {
  if (value.kind === "signed_webhook") {
    if (!value.endpointUrl) ctx.addIssue({ code: "custom", path: ["endpointUrl"], message: "Webhook URL is required" });
    if (!value.secretKeyRef) ctx.addIssue({ code: "custom", path: ["secretKeyRef"], message: "Secret key reference is required" });
  }
});

export const setInstitutionIntegrationSchema = z.object({
  integrationId: z.string().uuid(),
  enabled: z.boolean(),
});

export const queueIntegrationTestSchema = z.object({ integrationId: z.string().uuid() });



// ── Private cohort spaces (056) ──────────────────────────────────────
// ⚠️  `z.discriminatedUnion` REQUIRES EVERY MEMBER TO BE A PLAIN ZodObject.
//     It reads `member.shape[discriminator]` to build its lookup table at
//     CONSTRUCTION TIME — before any input is ever parsed — so wrapping a
//     member in `.superRefine()` (which produces a ZodEffects, not a
//     ZodObject) throws immediately when this module loads, not when a
//     caller sends bad input. That crash took down every route that
//     imports anything from this file, cohort-related or not — found by
//     actually booting the app, since a static read cannot tell a schema
//     that merely LOOKS right from one that also successfully constructs.
//     The fix: keep the union members plain, and apply the two cross-field
//     checks (resource posts need a link, plain-text notes don't have a
//     language) in one `.superRefine()' on the UNION itself afterwards.
export const cohortPostSchema = z.object({
  action: z.literal("createPost"),
  kind: z.enum(["discussion", "resource", "announcement"]).default("discussion"),
  body: z.string().trim().min(1).max(5000),
  resourceUrl: z.string().url().refine((value) => value.startsWith("https://"), "HTTPS is required").nullish(),
});

export const cohortReplySchema = z.object({
  action: z.literal("reply"),
  postId: z.string().uuid(),
  body: z.string().trim().min(1).max(3000),
});

export const cohortNoteSchema = z.object({
  action: z.literal("saveNote"),
  noteId: z.string().uuid().nullish(),
  title: z.string().trim().min(2).max(120),
  content: z.string().max(50000),
  expectedVersion: z.coerce.number().int().positive().nullish(),
  format: z.enum(["text", "code"]).default("text"),
  language: z.string().trim().regex(/^[A-Za-z0-9_+#.-]{1,40}$/).nullish(),
});

export const cohortLeaderboardPreferenceSchema = z.object({
  optIn: z.boolean(),
});

export const cohortModerationSchema = z.object({
  action: z.literal("moderate"),
  kind: z.enum(["post", "reply"]),
  id: z.string().uuid(),
  reason: z.string().trim().min(3).max(500),
});

export const cohortSpaceMutationSchema = z.discriminatedUnion("action", [
  cohortPostSchema, cohortReplySchema, cohortNoteSchema, cohortModerationSchema,
]).superRefine((value, ctx) => {
  if (value.action === "createPost" && value.kind === "resource" && !value.resourceUrl) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["resourceUrl"], message: "A resource post needs an HTTPS link." });
  }
  if (value.action === "saveNote" && value.format === "text" && value.language) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["language"], message: "Language is only used for code pads." });
  }
});


export const replyToReviewSchema = z.object({
  ratingId: z.string().uuid(),
  reply: z.string().trim().min(1).max(2000),
});

export const reportReviewSchema = z.object({
  ratingId: z.string().uuid(),
  reason: z.enum(["inaccurate", "abusive", "off_topic", "not_a_review", "personal_data"]),
  detail: z.string().trim().max(2000).optional(),
});

export const moderateReviewSchema = z.object({
  ratingId: z.string().uuid(),
  hide: z.boolean(),
  reason: z.string().trim().min(3).max(500),
});

export const withdrawSessionSchema = z.object({
  sessionId: z.string().uuid(),
  reason: z.string().trim().min(3).max(500),
});

export const reviewVerificationSchema = z
  .object({
    submissionId: z.string().uuid(),
    decision: z.enum(["approve", "reject"]),
    note: z.string().max(2000).optional(),
    /** Serving-government submissions cannot be approved without this. */
    conductAcknowledged: z.boolean().default(false),
  })
  .refine(
    (v) => v.decision !== "reject" || (v.note ?? "").trim().length >= 3,
    { message: "A rejection note is required and is shown to the applicant", path: ["note"] }
  );

export const setJoinWindowSchema = z
  .object({
    mode: z.enum(["auto", "manual"]),
    opensAt: z.string().datetime({ offset: true }).optional(),
    closesAt: z.string().datetime({ offset: true }).optional(),
  })
  .refine((v) => v.mode !== "manual" || (v.opensAt && v.closesAt), {
    message: "Manual mode needs both an open and a close time",
    path: ["opensAt"],
  });

export const decideJoinRequestSchema = z.object({
  requestId: z.string().uuid(),
  decision: z.enum(["approve", "decline"]),
  reason: z.string().max(500).optional(),
});

// ── I1 topic moderation (032) — block_topic / unblock_topic ────────────
/** Both actions require the safety scope and a reason; the RPCs enforce both. */
export const topicModerationSchema = z.object({
  slug: z.string().trim().min(1).max(80),
  action: z.enum(["block", "unblock"]),
  reason: z.string().trim().min(3).max(500),
});



export const mediaBudgetSchema = z.object({
  monthlyBudgetMicrousd: z.number().int().min(0).max(1_000_000_000),
  videoMicrousdPerMinute: z.number().int().min(0).max(1_000_000),
  audioMicrousdPerMinute: z.number().int().min(0).max(1_000_000),
  videoSoftLimitBps: z.number().int().min(0).max(10_000),
  maxReservedMinutesPerPerson: z.number().int().min(10).max(480),
  reason: z.string().trim().min(3).max(500),
});

export const analyticsRetentionSchema = z.object({
  retentionDays: z.number().int().min(30).max(730),
  reason: z.string().trim().min(3).max(500),
});

/** Platform policy for future hosted-class recording publications only. */
export const recordingRetentionSettingsSchema = z.object({
  retentionDays: z.number().int().min(1).max(365),
  reason: z.string().trim().min(3).max(500),
});

// ── Privacy-first nearby learning circles (066) ──────────────────────
export const learningCircleProfileSchema = z.object({
  displayAlias: z.string().trim().min(2).max(40),
  cityCode: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_-]{1,39}$/),
  cityLabel: z.string().trim().min(2).max(80),
  areaLabel: z.string().trim().min(2).max(80).nullish(),
  radiusKm: z.coerce.number().int().min(2).max(50).default(10),
  onlineOk: z.boolean().default(true),
  inPersonOk: z.boolean().default(false),
  languages: z.array(z.string().trim().regex(/^[A-Za-z]{2,3}(?:-[A-Za-z]{2})?$/)).min(1).max(5),
  topicSlugs: z.array(z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{0,79}$/)).min(1).max(12),
  availabilitySummary: z.string().trim().min(3).max(240),
  intro: z.string().trim().max(300).nullish(),
  adultConfirmed: z.literal(true, { errorMap: () => ({ message: "Confirm that you are 18 or older." }) }),
  enabled: z.boolean().default(true),
}).refine((value) => value.onlineOk || value.inPersonOk, {
  message: "Choose online, in-person, or both.",
  path: ["onlineOk"],
});

export const learningCirclePeerSchema = z.object({ peerId: z.string().uuid() });

// ── Razorpay browser handoff ─────────────────────────────────────────
export const confirmRazorpayPaymentSchema = z.object({
  orderId: z.string().uuid(),
  gatewayOrderId: z.string().regex(/^order_[A-Za-z0-9]+$/, "Invalid Razorpay order id"),
  paymentId: z.string().regex(/^pay_[A-Za-z0-9]+$/, "Invalid Razorpay payment id"),
  signature: z.string().regex(/^[A-Fa-f0-9]{64}$/, "Invalid Razorpay signature"),
});

// ── Learner credential wallet and public proof (070) ─────────────────
export const learnerCredentialKindSchema = z.enum([
  "exam_result", "school", "college", "certification",
  "employment", "course", "badge", "other",
]);

const optionalIsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish();
const optionalEvidenceUrl = z.string().trim().url().max(1000).superRefine((value, ctx) => {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:") {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Evidence links must use HTTPS." });
    }
    if (parsed.username || parsed.password) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Evidence links cannot contain embedded credentials." });
    }
  } catch {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Enter a valid HTTPS evidence link." });
  }
}).nullish();

export const learnerCredentialProfileSchema = z.object({
  headline: z.string().trim().min(3).max(160).nullish(),
  summary: z.string().trim().max(1200).nullish(),
  publicEnabled: z.boolean().default(false),
});

const learnerCredentialFields = z.object({
  title: z.string().trim().min(3).max(180),
  issuerName: z.string().trim().min(2).max(180),
  fieldOfStudy: z.string().trim().max(180).nullish(),
  resultSummary: z.string().trim().max(500).nullish(),
  credentialId: z.string().trim().max(180).nullish(),
  evidenceUrl: optionalEvidenceUrl,
  startedOn: optionalIsoDate,
  completedOn: optionalIsoDate,
  expiresOn: optionalIsoDate,
  instructorName: z.string().trim().max(180).nullish(),
  durationMonths: z.coerce.number().int().min(1).max(240).nullish(),
  publicEnabled: z.boolean().default(false),
}).superRefine((value, ctx) => {
  if (value.startedOn && value.completedOn && value.completedOn < value.startedOn) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["completedOn"], message: "Completion cannot be before the start date." });
  }
  if (value.completedOn && value.expiresOn && value.expiresOn < value.completedOn) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["expiresOn"], message: "Expiry cannot be before completion." });
  }
});

export const createLearnerCredentialSchema = z.intersection(
  z.object({ kind: learnerCredentialKindSchema }), learnerCredentialFields
);

export const updateLearnerCredentialSchema = z.intersection(
  z.object({ id: z.string().uuid() }), learnerCredentialFields
);

export const credentialEndorsementRequestSchema = z.object({
  partnerUsername: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{2,39}$/),
  note: z.string().trim().max(500).nullish(),
});

export const credentialEndorsementResponseSchema = z.object({
  accept: z.boolean(),
  note: z.string().trim().max(500).nullish(),
});

export const submitDigiLockerCredentialSchema = z.object({
  kind: learnerCredentialKindSchema,
  title: z.string().trim().min(3).max(180),
  issuerName: z.string().trim().min(2).max(180),
  resultSummary: z.string().trim().max(500).nullish(),
  credentialId: z.string().trim().max(180).nullish(),
  documentUri: z.string().trim().min(3).max(1000).refine((value) => !/\s/.test(value), "Document URI cannot contain whitespace."),
  issuerId: z.string().trim().max(180).nullish(),
  documentType: z.string().trim().max(180).nullish(),
  completedOn: optionalIsoDate,
  publicEnabled: z.boolean().default(false),
  consented: z.literal(true, { errorMap: () => ({ message: "Explicit consent is required for DigiLocker verification." }) }),
});

export const adminReviewLearnerCredentialSchema = z.object({
  decision: z.enum(["approve", "reject"]),
  method: z.enum(["manual", "digilocker_reference"]),
  note: z.string().trim().min(5).max(1200),
});

// ⚠️  THIS ENUM IS THE REACHABLE SET, NOT THE SQL CHECK CONSTRAINT. Migration
//     115 widened `learner_profile_links_kind_check` and the mock RPC's own
//     kind set with kaggle/youtube/researchgate, and the unit tests passed —
//     because they call the RPC directly. Every request goes through this
//     schema first (rule 8), so until it listed them too the three new kinds
//     were 422 at the boundary and unreachable through the API.
export const learnerProfileLinkKindSchema = z.enum([
  "linkedin", "github", "portfolio", "company", "credly", "institution", "other",
  "kaggle", "youtube", "researchgate",
]);

/**
 * When marks appear (123). `immediate` is the default and preserves 078's
 * behaviour; `on_release` holds them until the creator releases per run.
 */
export const resultReleaseSchema = z.object({
  mode: z.enum(["immediate", "on_release"]),
});

/**
 * Save-as-you-go (120). The answer set for ONE question; the server refuses a
 * question that is not on this candidate's own paper.
 */
export const saveAssessmentAnswerSchema = z.object({
  questionId: z.string().uuid(),
  // Bounded so a malformed client cannot post a megabyte of options.
  answers: z.array(z.string().max(500)).max(20),
});

/**
 * Integrity signals (120). A closed enum, matching the SQL check constraint
 * exactly — an unmapped kind is a 422 rather than a row nobody can interpret.
 */
export const assessmentSignalSchema = z.object({
  kind: z.enum([
    "tab_hidden", "window_blur", "fullscreen_exit",
    "copy_blocked", "paste_blocked", "context_menu_blocked", "camera_lost",
  ]),
});

/**
 * Assessment share links (121). A token is 32 hex chars from
 * `gen_random_bytes(16)`; the regex refuses anything else before it reaches a
 * query, so a probe with a 10 MB "token" costs nothing.
 */
export const redeemAssessmentLinkSchema = z.object({
  token: z.string().trim().regex(/^[0-9a-f]{32}$/, "That link is not valid."),
});

export const createAssessmentLinkSchema = z.object({
  runId: z.string().uuid(),
  label: z.string().trim().min(2).max(80).nullish(),
  expiresAt: z.string().datetime().nullish(),
  // A total cap across everyone, distinct from the template's per-candidate
  // `max_attempts`. Null means uncapped.
  maxUses: z.number().int().min(1).max(100_000).nullish(),
});

export const toggleAssessmentLinkSchema = z.object({
  id: z.string().uuid(),
  enabled: z.boolean(),
});

/**
 * Milestone authoring (119). Ranges match the SQL exactly — `session_chapters`
 * checks `length(trim(title)) between 3 and 160`, `price_paise >= 0` and
 * `duration_minutes between 5 and 480`. A Zod range wider than the constraint
 * is a 500 waiting to happen; narrower is a dead feature (the lesson from 115).
 */
export const saveMilestoneSchema = z.object({
  id: z.string().uuid().nullish(),
  title: z.string().trim().min(3).max(160),
  description: z.string().trim().max(2000).nullish(),
  // Integer paise, never a float (rule 1). Zero is a free part — a mentor
  // giving the first one away is the best conversion tool they have.
  pricePaise: z.number().int().min(0).max(10_000_000),
  durationMinutes: z.number().int().min(5).max(480),
  sortOrder: z.number().int().min(1).max(200).nullish(),
});

export const deleteMilestoneSchema = z.object({
  id: z.string().uuid(),
});

// Loose outer bound only — the real min/max is admin-configured
// (`milestone_auto_split_settings`) and enforced in the service.
export const autoSplitMilestonesSchema = z.object({
  parts: z.number().int().min(1).max(200),
});

export const adminSetMilestoneAutoSplitSettingsSchema = z.object({
  minParts: z.coerce.number().int().min(2),
  maxParts: z.coerce.number().int().max(200),
  reason: z.string().trim().min(3).max(500),
});

/**
 * ⚠️  IDS OR "WHATEVER IS LEFT" — NEVER AN AMOUNT. A learner who can name
 *     their own price will (029's own words). Both branches make the server
 *     compute the total from the chapter rows.
 */
export const quoteMilestonesSchema = z.object({
  remaining: z.boolean().optional(),
  milestoneIds: z.array(z.string().uuid()).min(1).max(50).optional(),
}).refine(
  (v) => v.remaining === true || (v.milestoneIds?.length ?? 0) > 0,
  { message: "Choose the parts you want, or ask for everything still to come." }
);

export const saveLearnerProfileLinkSchema = z.object({
  id: z.string().uuid().nullish(),
  kind: learnerProfileLinkKindSchema,
  label: z.string().trim().min(2).max(100),
  url: z.string().trim().url().max(1000).superRefine((value, ctx) => {
    try {
      const parsed = new URL(value);
      if (parsed.protocol !== "https:") ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Links must use HTTPS." });
      if (parsed.username || parsed.password) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Links cannot contain embedded credentials." });
      const host = parsed.hostname.toLowerCase();
      if (host === "localhost" || host === "::1" || /^127\.|^10\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2\d|3[01])\./.test(host)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Local or private network links are not allowed." });
      }
    } catch {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Enter a valid HTTPS link." });
    }
  }),
  publicEnabled: z.boolean().default(false),
});

export const adminReviewLearnerProfileLinkSchema = z.object({
  decision: z.enum(["approve", "reject"]),
  note: z.string().trim().min(5).max(1200),
});

export const requestPayoutOnboardingSchema = z.object({
  note: z.string().trim().max(500).nullish(),
});

export const adminResolvePayoutOnboardingSchema = z.object({
  action: z.enum(["awaiting_provider", "link", "reject"]),
  gatewayAccountRef: z.string().trim().regex(/^acc_[A-Za-z0-9]+$/, "Use the opaque Razorpay linked-account id beginning acc_").nullish(),
  kycStatus: z.enum(["pending", "verified", "rejected"]).nullish(),
  note: z.string().trim().min(5).max(1200),
}).superRefine((value, ctx) => {
  if (value.action === "link" && !value.gatewayAccountRef) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["gatewayAccountRef"], message: "Razorpay linked-account id is required." });
  }
  if (value.action === "link" && !value.kycStatus) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["kycStatus"], message: "KYC status is required." });
  }
});

// ── Offline consulting invitations and transparent cost plans (076) ──
export const offlineConsultingVenueSchema = z.enum([
  "campus", "coworking", "training_centre", "public_library", "client_site", "other_public",
]);

const broadLocationText = z.string().trim().min(2).max(80).refine(
  (value) => !/\b(flat|house|door|plot|lane|street|road|apartment|pin\s*code|pincode)\b/i.test(value) && !/\d{5,}/.test(value),
  "Use only a broad city or area. Add the exact venue after acceptance through a safe operator workflow."
);

export const createOfflineConsultingSchema = z.object({
  preferredPartnerId: z.string().uuid().nullish(),
  title: z.string().trim().min(5).max(160),
  outcome: z.string().trim().min(10).max(1600),
  cityCode: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_-]{1,39}$/),
  cityLabel: broadLocationText,
  areaLabel: broadLocationText.nullish(),
  venueType: offlineConsultingVenueSchema,
  startsAt: z.string().datetime({ offset: true }),
  timezone: timezoneSchema.default("Asia/Kolkata"),
  durationMinutes: z.coerce.number().int().min(30).max(480),
  capacity: z.coerce.number().int().min(1).max(100).default(1),
  visibility: z.enum(["selected_partner", "verified_partners"]).default("selected_partner"),
  professionalFeePaise: paise.default(0),
  transportPaise: paise.default(0),
  accommodationPaise: paise.default(0),
  venuePaise: paise.default(0),
  equipmentRentalPaise: paise.default(0),
  consumablesPaise: paise.default(0),
  maintenancePaise: paise.default(0),
  contingencyPaise: paise.default(0),
  costResponsibilityNote: z.string().trim().max(800).nullish(),
  logisticsNote: z.string().trim().max(1000).nullish(),
  safetyAcknowledged: z.literal(true, {
    errorMap: () => ({ message: "Confirm the public-venue, identity and safety boundary." }),
  }),
}).superRefine((value, ctx) => {
  if (value.visibility === "selected_partner" && !value.preferredPartnerId) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["preferredPartnerId"], message: `Choose a ${terms.partner} or allow all verified partners.` });
  }
  const combined = [value.title, value.outcome, value.costResponsibilityNote, value.logisticsNote].filter(Boolean).join(" ");
  if (/https?:\/\/|www\.|@|\b(?:whatsapp|telegram|signal|instagram|dm me|call me|text me)\b|(?:\+?91[- .]?)?[6-9]\d{9}/i.test(combined)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["outcome"], message: "Do not include contact details, private links or off-platform handles." });
  }
});

export const offlineConsultingDecisionSchema = z.object({
  action: z.enum(["accept", "decline", "cancel"]),
  reason: z.string().trim().max(500).nullish(),
}).superRefine((value, ctx) => {
  if (value.action === "cancel" && (!value.reason || value.reason.length < 3)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["reason"], message: "A cancellation reason is required." });
  }
});

export const offlineConsultingInviteSchema = z.object({
  username: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{2,39}$/),
});
export const offlineConsultingInviteResponseSchema = z.object({ accept: z.boolean() });

// ── Explainable unified recommendations and endorsements (077) ───────
export const smartRecommendationSchema = z.object({
  /*
   * ⚠️  `.trim()` DOES NOT REMOVE A NUL BYTE, and this string is matched
   *     against Postgres text. Rule 8 puts the cleaning at the boundary, so
   *     the service below never has to think about it. See `freeTextQuery`.
   */
  query: z.string().max(160).transform(freeTextQuery).nullish(),
  vertical: z.string().trim().max(60).nullish(),
  language: z.enum(["en", "hi", "bn"]).nullish(),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(30).default(12),
  shareWithCircles: queryBooleanSchema.default(false),
});

// ── Standing search-to-pool requests (110) ────────────────────────────
export const holdPoolRequestSchema = z.object({
  signalId: z.string().uuid(),
  // Honoured only when pool_request_settings.allow_learner_override is
  // true; ignored (not rejected) otherwise — see the RPC's own comment.
  expiryDays: z.coerce.number().int().min(1).max(90).nullish(),
});

export const linkPoolRequestSchema = z.object({
  campaignId: z.string().uuid(),
});

export const adminSetPoolRequestSettingsSchema = z.object({
  defaultExpiryDays: z.coerce.number().int().min(1).max(90),
  allowLearnerOverride: z.boolean(),
  reason: z.string().trim().min(3).max(500),
});

/**
 * Migration 147. Bounds match the column checks exactly, so the API and the
 * database cannot disagree about what is acceptable.
 *
 * The minimum on each is 1, not 0: a zero idle window would sign somebody
 * out on their first click, and a zero grace period is a warning with no
 * time to answer it — which is just a silent logout with extra steps.
 */
/**
 * 153. Editing a cohort. Every field optional — a rename must not require
 * resending the dates. `description: ""` clears it, which is why it is
 * `.max()` without `.min()`.
 *
 * `verticalKey` is deliberately not here: a cohort's track is fixed at
 * creation, because the dormant-vertical guarantee is enforced per row.
 */
export const updateCohortSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(2000).optional(),
  startsOn: z.string().date().nullish(),
  endsOn: z.string().date().nullish(),
  status: z.enum(["draft", "active", "archived"]).optional(),
}).refine((v) => Object.values(v).some((x) => x !== undefined), {
  message: "Change at least one field.",
});

export const setSessionVisibilitySchema = z.object({
  visibility: sessionVisibilitySchema,
});

export const adminSetVisibilitySchema = z.object({
  entityType: z.enum(["session", "series", "campaign"]),
  entityId: z.string().uuid(),
  visibility: sessionVisibilitySchema,
  /**
   * Ten characters, not the usual three. This one overrides somebody else's
   * decision about their own class — "fix" is not an account of why, and the
   * reason is what the partner reads if they ask.
   */
  reason: z.string().trim().min(10).max(500),
});

export const adminSetSessionTimeoutSchema = z.object({
  idleMinutes: z.coerce.number().int().min(1).max(1440),
  graceMinutes: z.coerce.number().int().min(1).max(60),
  reason: z.string().trim().min(3).max(500),
});

/**
 * 262. The landing page's featured field. `null` is a real value — no
 * featured field, neutral order — so it is accepted explicitly rather than
 * treated as "missing". The function re-checks all of this (rule 8 here,
 * the database as the authority).
 */
export const adminSetLandingFeaturedCategorySchema = z.object({
  // The database confirms this stable key is an active catalogue category.
  // The API only owns its safe wire shape, so approved future categories do
  // not require a deploy to reach the existing landing setting.
  featuredCategory: z.string().trim().regex(/^[a-z][a-z0-9_]{2,39}$/).nullable(),
  reason: z.string().trim().min(3).max(500),
});

export const adminSetNotificationSettingsSchema = z.object({
  retentionDays: z.coerce.number().int().min(1).max(90),
  maxPerUser: z.coerce.number().int().min(1).max(200),
  reason: z.string().trim().min(3).max(500),
});

const searchSynonymTermSchema = z.string().trim().toLowerCase().regex(/^[a-z0-9]+( [a-z0-9]+)*$/).max(40);

export const adminUpsertSearchSynonymSchema = z.object({
  term: searchSynonymTermSchema,
  canonical: searchSynonymTermSchema,
  reason: z.string().trim().min(3).max(500),
}).refine((v) => v.term !== v.canonical, { message: "term and canonical must differ" });

export const adminDeleteSearchSynonymSchema = z.object({
  term: searchSynonymTermSchema,
  reason: z.string().trim().min(3).max(500),
});

export const mentorSkillEndorsementSchema = z.object({
  skillSlug: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{0,79}$/),
  note: z.string().trim().max(500).nullish(),
  visible: z.boolean().default(true),
});

// ── Published notes: upvote, downvote, comment, share (113) ──────────
export const publishNoteSchema = z.object({
  title: z.string().trim().min(3).max(160),
  body: z.string().trim().max(20000).nullish(),
  vertical: z.string().trim().nullish(),
  topicSlug: z.string().trim().nullish(),
  attachmentPath: z.string().trim().min(1).max(500).nullish(),
  attachmentContentType: z.enum(["application/pdf", "image/jpeg", "image/png"]).nullish(),
}).refine((v) => Boolean(v.body?.trim()) || Boolean(v.attachmentPath), {
  message: "Add note text or an attachment",
});

// No body/attachment cross-check here, unlike `publishNoteSchema`: an update
// may legitimately send neither and still be valid if the note already has
// an attachment being kept unchanged — only the RPC knows the current state,
// so it is the sole source of truth for that rule (see 113's `update_note`).
export const updateNoteSchema = z.object({
  title: z.string().trim().min(3).max(160),
  body: z.string().trim().max(20000).nullish(),
  vertical: z.string().trim().nullish(),
  topicSlug: z.string().trim().nullish(),
  attachmentPath: z.string().trim().min(1).max(500).nullish(),
  attachmentContentType: z.enum(["application/pdf", "image/jpeg", "image/png"]).nullish(),
  removeAttachment: z.boolean().default(false),
});

export const noteFeedQuerySchema = z.object({
  vertical: z.string().trim().nullish(),
  topicSlug: z.string().trim().nullish(),
  sort: z.enum(["top", "new"]).default("top"),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export const voteNoteSchema = z.object({
  vote: z.union([z.literal(1), z.literal(-1), z.literal(0)]),
});

export const commentOnNoteSchema = z.object({
  body: z.string().trim().min(1).max(2000),
});

export const hideContentSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});

// ── Assessments and shareable learner results (078) ──────────────────
export const assessmentCadenceSchema = z.enum(["manual", "daily", "weekly"]);
export const assessmentQuestionKindSchema = z.enum(["single_choice", "multiple_choice", "true_false"]);

export const createAssessmentTemplateSchema = z.object({
  sessionId: z.string().uuid().nullish(),
  cohortId: z.string().uuid().nullish(),
  title: z.string().trim().min(5).max(160),
  description: z.string().trim().max(1600).nullish(),
  verticalKey: z.string().trim().max(60).nullish(),
  language: langSchema.default("en"),
  cadence: assessmentCadenceSchema.default("manual"),
  nextRunAt: z.string().datetime({ offset: true }).nullish(),
  cadenceTimezone: timezoneSchema.default("Asia/Kolkata"),
  windowMinutes: z.coerce.number().int().min(10).max(10080).default(1440),
  durationMinutes: z.coerce.number().int().min(5).max(240).default(30),
  questionLimit: z.coerce.number().int().min(1).max(100).default(10),
  randomizeQuestions: z.boolean().default(true),
  randomizeOptions: z.boolean().default(false),
  unannounced: z.boolean().default(false),
  passBps: z.coerce.number().int().min(0).max(10000).default(4000),
  maxAttempts: z.coerce.number().int().min(1).max(10).default(1),
  publicResultsAllowed: z.boolean().default(false),
  attendanceShareAllowed: z.boolean().default(false),
}).superRefine((value, ctx) => {
  if (value.sessionId && value.cohortId) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["sessionId"], message: "Choose a class, a cohort, or neither—not both." });
  if (value.cadence !== "manual" && !value.nextRunAt) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["nextRunAt"], message: "Scheduled tests need the first run time." });
});

export const assessmentQuestionSchema = z.object({
  templateId: z.string().uuid(),
  questionId: z.string().uuid().nullish(),
  sequenceNo: z.coerce.number().int().min(1).max(1000),
  kind: assessmentQuestionKindSchema,
  prompt: z.string().trim().min(3).max(2000),
  options: z.array(z.string().trim().min(1).max(300)).min(2).max(12),
  correctAnswers: z.array(z.string().trim().min(1).max(300)).min(1).max(12),
  points: z.coerce.number().int().min(1).max(100).default(1),
  explanation: z.string().trim().max(1600).nullish(),
}).superRefine((value, ctx) => {
  const unique = new Set(value.options);
  if (unique.size !== value.options.length) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["options"], message: "Options must be unique." });
  for (const answer of value.correctAnswers) if (!unique.has(answer)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["correctAnswers"], message: "Every correct answer must be one of the options." });
  if ((value.kind === "single_choice" || value.kind === "true_false") && value.correctAnswers.length !== 1) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["correctAnswers"], message: "Choose exactly one correct answer." });
  }
});

export const assessmentRunSchema = z.object({
  templateId: z.string().uuid(),
  opensAt: z.string().datetime({ offset: true }),
});
export const assessmentAssignmentSchema = z.object({
  runId: z.string().uuid(), username: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{2,39}$/), required: z.boolean().default(false),
});
export const assessmentSubmitSchema = z.object({
  attemptId: z.string().uuid(),
  answers: z.record(z.array(z.string().min(1).max(300)).max(12)),
}).superRefine((value, ctx) => {
  if (Object.keys(value.answers).length > 100) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["answers"], message: "Too many answers." });
});
export const assessmentPublishResultSchema = z.object({
  attemptId: z.string().uuid(), publish: z.boolean(), shareAttendance: z.boolean().default(false),
  disclosureText: z.string().trim().max(500).nullish(),
});

// ── Campaign waiting room + assessment-backed credentials (140-141) ────
const httpsOrInternalPath = z.string().trim().max(1200).refine(
  (value) => /^https:\/\/\S+$/.test(value) || /^\/[^/].*$/.test(value),
  "Use an https:// URL or a first-party /path"
);

export const campaignWaitingResourceSchema = z.object({
  kind: z.enum(["intro", "resource", "checklist", "link"]),
  title: z.string().trim().min(3).max(160),
  url: httpsOrInternalPath.nullish(),
  note: z.string().trim().max(1200).nullish(),
  sortOrder: z.number().int().min(0).max(10000).optional(),
});

export const campaignWaitingMutationSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("add_resource"), resource: campaignWaitingResourceSchema }),
  z.object({ action: z.literal("ask"), body: z.string().trim().min(5).max(1000) }),
  z.object({ action: z.literal("vote"), questionId: z.string().uuid(), voted: z.boolean() }),
  z.object({ action: z.literal("moderate"), questionId: z.string().uuid(), hidden: z.boolean() }),
]);

export const issueSkillCredentialSchema = z.object({
  attemptId: z.string().uuid(),
  skillName: z.string().trim().min(3).max(160),
  projectTitle: z.string().trim().min(3).max(180),
  evidenceUrl: z.string().trim().url().max(1200).refine((value) => value.startsWith("https://"), "Evidence must use https://"),
  criteriaText: z.string().trim().min(10).max(1200),
  mentorEndorsement: z.string().trim().min(10).max(1200),
});

export const revokeSkillCredentialSchema = z.object({
  code: z.string().trim().min(8).max(40),
  reason: z.string().trim().min(5).max(500),
});

// ── V22: Quick Match, partner availability and session continuity ─────
export const quickMatchQuerySchema = z.object({
  need: z.string().trim().max(120).default(""),
  topic: z.string().trim().max(120).default(""),
  vertical: z.string().trim().max(60).default(""),
  language: z.enum(["", "en", "hi", "bn"]).default(""),
  when: z.enum(["any", "now", "today", "week"]).default("any"),
  maxRupees: z.coerce.number().int().min(0).max(100000).default(0),
});

export const setPartnerAvailabilitySchema = z.object({
  available: z.boolean(),
  windowMinutes: z.coerce.number().int().min(5).max(240).default(30),
  quickCallMinutes: z.coerce.number().int().min(20).max(120).default(30),
  // ⚠️  NORMALISED TO `string | null` AT THE BOUNDARY, not left as
  //     `string | null | undefined`. `.nullish()` alone let `undefined`
  //     through, and `learningFlow.setAvailability` declares `note: string |
  //     null` — so the route could not pass `parsed.data` straight through
  //     without a type error. Rule 8 puts that reconciliation here, in the
  //     schema, rather than making every caller remember `?? null`.
  //     Omitted, null and empty all mean the same thing: no note.
  note: z.string().trim().max(240).nullish().transform((value) => value ?? null),
});

export const availabilityQueueSchema = z.object({
  mentorId: z.string().uuid(),
  expiryHours: z.coerce.number().int().min(1).max(72).default(24),
});
export const availabilityQueueCancelSchema = z.object({ id: z.string().uuid() });

export const saveScratchpadSchema = z.object({
  body: z.string().max(12000),
  expectedVersion: z.coerce.number().int().min(0),
});

export const assignActionItemSchema = z.object({
  learnerId: z.string().uuid().nullish(),
  title: z.string().trim().min(3).max(220),
  note: z.string().trim().max(1200).nullish(),
  dueAt: z.string().datetime({ offset: true }).nullish(),
});
export const completeActionItemSchema = z.object({
  itemId: z.string().uuid(),
  completed: z.boolean(),
});

// ── 214: the FAQ a creator writes for people who have not joined ──────
//
// Rule 8 lives here, not in the form. The lengths match the CHECK
// constraints in 214 exactly - a boundary that is more permissive than
// the database turns a clear refusal into a constraint-name 500.
export const faqEntryWriteSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("add"),
    question: z.string().trim().min(FAQ_QUESTION_MIN).max(FAQ_QUESTION_MAX),
    answer: z.string().trim().min(FAQ_ANSWER_MIN).max(FAQ_ANSWER_MAX),
    sortOrder: z.coerce.number().int().min(0).max(999).default(100),
  }),
  z.object({
    action: z.literal("update"),
    entryId: z.string().uuid(),
    // Absent means unchanged, which is what lets a pure reorder survive
    // the payment lock. .optional() and not .nullish(): null would be
    // indistinguishable from "clear it", and there is no clearing here.
    question: z.string().trim().min(FAQ_QUESTION_MIN).max(FAQ_QUESTION_MAX).optional(),
    answer: z.string().trim().min(FAQ_ANSWER_MIN).max(FAQ_ANSWER_MAX).optional(),
    sortOrder: z.coerce.number().int().min(0).max(999).optional(),
  }),
  z.object({ action: z.literal("remove"), entryId: z.string().uuid() }),
]);

export const moderateFaqEntrySchema = z.object({
  entryId: z.string().uuid(),
  decision: z.enum(["publish", "hide"]),
  reason: z.string().trim().min(3).max(300).optional(),
});
/**
 * 284. The published contact details (/contact). A blank or null value
 * clears that line. The patterns are 284's column CHECKs, shared through
 * src/lib/legal/contact.ts so the console, this schema and Postgres refuse
 * the same values.
 */
const contactText = (max: number) =>
  z.union([z.string().trim().max(max), z.null()]).optional().transform((v) => (v ? v : null));
export const adminSetContactSettingsSchema = z.object({
  supportEmail: contactText(254).transform((v) => (v ? v.toLowerCase() : null))
    .refine((v) => v === null || (v.length >= 6 && CONTACT_EMAIL_RE.test(v)), "Use a single address such as help@example.in."),
  supportPhone: contactText(24).transform((v) => (v ? v.replace(/\s+/g, " ") : null))
    .refine((v) => v === null || CONTACT_PHONE_RE.test(v), "Use digits, spaces or hyphens, optionally starting with +."),
  postalAddress: contactText(400)
    .refine((v) => v === null || v.length >= 10, "A postal address is at least 10 characters."),
  reason: z.string().trim().min(3).max(500),
});
// ── 285: the payment provider, chosen by name in the admin console ────
const paymentProviderId = z.enum(["razorpay", "cashfree", "payu", "instamojo", "easebuzz"]);

/** gateway: null follows PAYMENTS_GATEWAY again. Keys are never part of this — they stay in env vars. */
export const adminSetActivePaymentGatewaySchema = z.object({
  gateway: paymentProviderId.nullable(),
  reason: z.string().trim().min(3).max(500),
});

/** Run a zero-money self-check against one provider. */
export const adminRunPaymentGatewayCheckSchema = z.object({
  gateway: paymentProviderId,
});

// ── 283: how a released payout reaches the partner ─────────────────────
const payoutReason = z.string().trim().min(5, "Say why, in a few words.").max(500);

export const adminSetPayoutMethodSchema = z.object({
  method: z.enum(["route", "manual", "automatic"]),
  reason: payoutReason,
});

export const adminSetAutomaticPayoutScheduleSchema = z.object({
  schedule: z.enum(["weekly", "after_class"]),
  /** ISO weekday in Asia/Kolkata: 1 = Monday … 7 = Sunday. */
  weekday: z.number().int().min(1).max(7),
  daysAfterClass: z.number().int().min(0).max(60),
  reason: payoutReason,
});

/**
 * Finance records a payout it paid by hand. The amount is integer paise and
 * must equal what the ledger owes — checked in Postgres, not trusted here.
 */
export const recordManualPayoutSchema = z.object({
  payoutId: z.string().uuid(),
  reference: z.string().transform(normaliseReference)
    .refine(referenceIsValid, "Enter the UTR or UPI reference number of the transfer (6 to 40 letters and digits)."),
  amountPaise: z.number().int().positive(),
  paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use the date it was paid."),
  note: z.string().trim().max(500).optional().transform((v) => (v ? v : null)),
});

/** Rule 9: a UPI ID only — never a bank account number, IFSC or PAN. */
export const setPayoutUpiSchema = z.object({
  vpa: z.string().max(160).transform(normaliseVpa).superRefine((v, ctx) => {
    const refusal = vpaRefusal(v);
    if (refusal) ctx.addIssue({ code: z.ZodIssueCode.custom, message: refusal.replace(/^VALIDATION_FAILED: /, "") });
  }),
});

export const adminSetGstThresholdSchema = z.object({
  // Shape only. The permitted range is a tax value, so it lives in
  // admin_set_gst_threshold (283) and nowhere in code.
  thresholdPaise: z.number().int().positive(),
  reason: payoutReason,
});
