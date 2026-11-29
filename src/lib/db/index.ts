/**
 * ═══════════════════════════════════════════════════════════════════════
 *  DATA STORE — the only data API the application is allowed to use
 * ═══════════════════════════════════════════════════════════════════════
 *  Route handlers, services and server components call `store()`. They
 *  never import the Supabase SDK, never see a query builder, and never see
 *  a snake_case column name. Everything vendor-shaped stops inside
 *  src/lib/db (client.ts + mock/ + repositories/).
 *
 *  Which driver is underneath is one environment variable:
 *
 *      DB_DRIVER=mock       offline, CSV-backed, zero setup
 *      DB_DRIVER=supabase   real Postgres with RLS
 *
 *  ⚠️  The mock CANNOT enforce Row Level Security — RLS lives in Postgres.
 *      It is fine for building UI and flows; any test that asserts an
 *      access-control rule must run against a real Postgres, which is what
 *      the e2e suite in tests/ does.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { db, dbAdmin, DB_DRIVER, DB_CONFIGURED, MOCK_DB, PGLITE_DB, LOCAL_DB } from "./client";
import { advisoryRepo } from "./repositories/advisory";
import { aiRepo } from "./repositories/ai";
import { analyticsRepo } from "./repositories/analytics";
import { auditRepo } from "./repositories/audit";
import { callsRepo } from "./repositories/calls";
import { campaignsRepo } from "./repositories/campaigns";
import { cohortsRepo } from "./repositories/cohorts";
import { cohortSpacesRepo } from "./repositories/cohortSpaces";
import { communityRepo } from "./repositories/community";
import { configRepo } from "./repositories/config";
import { disputesRepo } from "./repositories/disputes";
import { faqRepo } from "./repositories/faq";
import { financeRepo } from "./repositories/finance";
import { identityRepo } from "./repositories/identity";
import { integrationsRepo } from "./repositories/integrations";
import { joinWindowsRepo } from "./repositories/joinWindows";
import { learnersRepo } from "./repositories/learners";
import { leadOpsRepo } from "./repositories/leadops";
import { learnerCredentialsRepo } from "./repositories/learnerCredentials";
import { learningCirclesRepo } from "./repositories/learningCircles";
import { learningFlowRepo } from "./repositories/learningFlow";
import { partnerLocalDiscoveryRepo } from "./repositories/partnerLocalDiscovery";
import { materialsRepo } from "./repositories/materials";
import { mentorsRepo } from "./repositories/mentors";
import { notesRepo } from "./repositories/notes";
import { notificationsRepo } from "./repositories/notifications";
import { otpRepo } from "./repositories/otp";
import { offlineConsultingRepo } from "./repositories/offlineConsulting";
import { recommendationsRepo } from "./repositories/recommendations";
import { personalizationRepo } from "./repositories/personalization";
import { assessmentsRepo } from "./repositories/assessments";
import { paymentsRepo } from "./repositories/payments";
import { payoutMethodsRepo } from "./repositories/payoutMethods";
import { partnerOnboardingRepo } from "./repositories/partnerOnboarding";
import { paymentGatewayRepo } from "./repositories/paymentGateway";
import { refundPoliciesRepo } from "./repositories/refundPolicies";
import { safetyRepo } from "./repositories/safety";
import { schedulingRepo } from "./repositories/scheduling";
import { discoveryRepo } from "./repositories/discovery";
import { assessmentLinksRepo } from "./repositories/assessmentLinks";
import { liveDeliveryRepo } from "./repositories/liveDelivery";
import { sessionsRepo } from "./repositories/sessions";
import { skillCredentialsRepo } from "./repositories/skillCredentials";
import { supportCenterRepo } from "./repositories/supportCenter";
import { mediaRepo } from "./repositories/media";
import { externalDiscoveryRepo } from "./repositories/externalDiscovery";
import { externalDeliveryRepo } from "./repositories/externalDelivery";
import { recordingDownloadsRepo } from "./repositories/recordingDownloads";
import { topicsRepo } from "./repositories/topics";
import { waitlistRepo } from "./repositories/waitlist";
import type { Client } from "./repositories/support";
import { verificationRepo } from "./repositories/verification";
import { v13Repo } from "./repositories/v13";
import { v16Repo } from "./repositories/v16";
import { promoteRepo } from "./repositories/promote";
import { promoteConnectionsRepo } from "./repositories/promoteConnections";
import { demandSignalsRepo } from "./repositories/demandSignals";
import { secretsRepo } from "./repositories/secrets";

export type DataStore = {
  readonly driver: "mock" | "pglite" | "supabase";
  readonly identity: ReturnType<typeof identityRepo>;
  /** Dated in-person consulting invitations with transparent itemised costs. */
  readonly offlineConsulting: ReturnType<typeof offlineConsultingRepo>;
  /** Explainable cross-entity discovery and attendance-backed endorsements. */
  readonly recommendations: ReturnType<typeof recommendationsRepo>;
  /** 227 — the learner's own switch for personalized ranking, and the classic ranker beside it. */
  readonly personalization: ReturnType<typeof personalizationRepo>;
  /** Daily/weekly/manual knowledge checks and learner-controlled result sharing. */
  readonly assessments: ReturnType<typeof assessmentsRepo>;
  /** Private career/onboarding guidance requests (052). */
  readonly advisory: ReturnType<typeof advisoryRepo>;
  /**
   * 241 — the AI layer's answer cache, daily budget and usage. The `ai_*`
   * calls work only through `serviceStore()`; `admin*` checks the platform
   * scope in Postgres. Reached by `src/lib/ai`, never by a page directly.
   */
  readonly ai: ReturnType<typeof aiRepo>;
  /** First-party, privacy-bounded product event ledger (054). */
  readonly analytics: ReturnType<typeof analyticsRepo>;
  /** Durable, signed institution/LMS connector outbox (055). */
  readonly integrations: ReturnType<typeof integrationsRepo>;
  readonly config: ReturnType<typeof configRepo>;
  readonly audit: ReturnType<typeof auditRepo>;
  readonly notifications: ReturnType<typeof notificationsRepo>;
  readonly campaigns: ReturnType<typeof campaignsRepo>;
  /** 229 — in-app voice calls between a learner and their partner. RPC-only. */
  readonly calls: ReturnType<typeof callsRepo>;
  /**
   * 214 — the FAQ a creator writes OUTWARD, for people who have not joined.
   * Distinct from `discovery.questions` (learners asking inward) and from
   * the pool waiting room (members only).
   */
  readonly faq: ReturnType<typeof faqRepo>;
  readonly mentors: ReturnType<typeof mentorsRepo>;
  readonly verification: ReturnType<typeof verificationRepo>;
  readonly media: ReturnType<typeof mediaRepo>;
  /** 197 — resolver 2: evidence-backed public entities outside LearnRelay. */
  readonly externalDiscovery: ReturnType<typeof externalDiscoveryRepo>;
  readonly otp: ReturnType<typeof otpRepo>;
  readonly sessions: ReturnType<typeof sessionsRepo>;
  /** Private, mentor-owned Zoom/Google Meet classroom handoff. URL release is RPC-only. */
  readonly externalDelivery: ReturnType<typeof externalDeliveryRepo>;
  readonly recordingDownloads: ReturnType<typeof recordingDownloadsRepo>;
  /** Passed-assessment + attendance + evidence credentials, distinct from attendance certificates. */
  readonly skillCredentials: ReturnType<typeof skillCredentialsRepo>;
  readonly scheduling: ReturnType<typeof schedulingRepo>;
  readonly waitlist: ReturnType<typeof waitlistRepo>;
  /** Late join windows and the requests filed against them (043). */
  readonly joinWindows: ReturnType<typeof joinWindowsRepo>;
  readonly safety: ReturnType<typeof safetyRepo>;
  readonly payments: ReturnType<typeof paymentsRepo>;
  /** 283 — how a released payout reaches the partner, UPI IDs, payments by hand, the GST tracker. RPC-only. */
  readonly payoutMethods: ReturnType<typeof payoutMethodsRepo>;
  /** 306. How a new tutor joins, per-track proof, and reviewer checks (badges). */
  readonly partnerOnboarding: ReturnType<typeof partnerOnboardingRepo>;
  readonly disputes: ReturnType<typeof disputesRepo>;
  /** Chargebacks, recovery, payout retries, tax and reconciliation. */
  readonly finance: ReturnType<typeof financeRepo>;
  /** Refund tiers. The non-delivery floor is NOT reachable through it. */
  readonly refundPolicies: ReturnType<typeof refundPoliciesRepo>;
  /** Seats and payers, account recovery, follows, progress. */
  readonly learners: ReturnType<typeof learnersRepo>;
  /**
   * 215/217 — lead intelligence for the `/sales` console, which lives
   * outside the product: no role, no admin scope, no feature flag.
   *
   * ⚠️  ONLY REACHABLE THROUGH `serviceStore()`. The tables carry RLS
   *     with no policy and the functions are revoked from
   *     `authenticated`, so a request-scoped store reads nothing here
   *     by design. Authorisation is the sales credential, checked in
   *     the route before this is used.
   */
  readonly leadops: ReturnType<typeof leadOpsRepo>;
  /** Learner-owned credential wallet, public proof and course endorsements. */
  readonly learnerCredentials: ReturnType<typeof learnerCredentialsRepo>;
  /** Privacy-first adult learner discovery by coarse city and shared criteria. */
  readonly learningCircles: ReturnType<typeof learningCirclesRepo>;
  /** V22 explicit intent, opt-in availability, scratchpad and action-plan continuity. */
  readonly learningFlow: ReturnType<typeof learningFlowRepo>;
  /** Optional coarse-city aggregate demand radar for verified Learning Partners. */
  readonly partnerLocalDiscovery: ReturnType<typeof partnerLocalDiscoveryRepo>;
  /** Verified credentials per domain, and free-text topics. */
  readonly topics: ReturnType<typeof topicsRepo>;
  /**
   * Phase D. Questions, certificates, referrals and search — every one
   * read through a security-definer projection, never a table read.
   */
  readonly discovery: ReturnType<typeof discoveryRepo>;
  /**
   * The session as it happens: chapters, the room, chat, the pulse, the
   * recording. Chat bodies, pulse counts and recording access all come
   * from security-definer projections, never table reads.
   */
  readonly liveDelivery: ReturnType<typeof liveDeliveryRepo>;
  /**
   * Assessment share links (121) — the mock-test case, where a creator hands
   * out a link instead of naming every candidate. `preview` is deliberately
   * reachable without a session and returns metadata only, never a question.
   */
  readonly assessmentLinks: ReturnType<typeof assessmentLinksRepo>;
  /**
   * Reviews and moderation, commitment limits, mentor withdrawal, volume
   * tiers, co-teaching, topic moderation and series. Every rule in here is
   * enforced in Postgres — this section only carries arguments to it.
   */
  readonly community: ReturnType<typeof communityRepo>;
  /** F35 session materials, and which declared milestones have no file. */
  readonly materials: ReturnType<typeof materialsRepo>;
  /** Contact conversations, admin inbox and FAQ catalogue. */
  readonly support: ReturnType<typeof supportCenterRepo>;
  /**
   * Institutions and cohorts. Holds no money and cannot enrol anybody into
   * a paid session — see the header of `repositories/cohorts.ts` for why
   * that is structural rather than merely unimplemented.
   */
  readonly cohorts: ReturnType<typeof cohortsRepo>;
  /** Private discussions, resources and versioned notes for a cohort. */
  readonly cohortSpaces: ReturnType<typeof cohortSpacesRepo>;
  /** V13 workshops, webinars, research, immersive media and quiet personalization. */
  readonly v13: ReturnType<typeof v13Repo>;
  /** V16 install/onboarding, personalized role homes, bidirectional matching and seasonal spotlights. */
  readonly v16: ReturnType<typeof v16Repo>;
  /** Learner/mentor-published notes: upvote, downvote, comment, share (113). */
  readonly notes: ReturnType<typeof notesRepo>;
  /** 228 — Promote: public places an organiser may share a pool. RPC-only. */
  readonly promote: ReturnType<typeof promoteRepo>;
  /**
   * 237 — an organiser's own channel connected with their own credential.
   * Half of it is server-only: see the header of `promoteConnections.ts`.
   */
  readonly promoteConnections: ReturnType<typeof promoteConnectionsRepo>;
  /** 235 — posts by potential learners elsewhere, matched to a pool, and their vocabulary. RPC-only. */
  readonly demandSignals: ReturnType<typeof demandSignalsRepo>;
  /**
   * 237 — Supabase Vault, for `src/lib/secrets`. Meaningful only through
   * `serviceStore()`; every function refuses a session's JWT.
   */
  readonly secrets: ReturnType<typeof secretsRepo>;
  /** 285 — the payment provider chosen by name in the admin console, and its checks. */
  readonly paymentGateway: ReturnType<typeof paymentGatewayRepo>;
};

function build(client: () => Promise<Client>): DataStore {
  return {
    driver: DB_DRIVER,
    identity: identityRepo(client),
    offlineConsulting: offlineConsultingRepo(client),
    recommendations: recommendationsRepo(client),
    personalization: personalizationRepo(client),
    assessments: assessmentsRepo(client),
    advisory: advisoryRepo(client),
    ai: aiRepo(client),
    analytics: analyticsRepo(client),
    integrations: integrationsRepo(client),
    config: configRepo(client),
    audit: auditRepo(client),
    notifications: notificationsRepo(client),
    campaigns: campaignsRepo(client),
    calls: callsRepo(client),
    faq: faqRepo(client),
    mentors: mentorsRepo(client),
    verification: verificationRepo(client),
    media: mediaRepo(client),
    externalDiscovery: externalDiscoveryRepo(client),
    otp: otpRepo(client),
    sessions: sessionsRepo(client),
    externalDelivery: externalDeliveryRepo(client),
    recordingDownloads: recordingDownloadsRepo(client),
    skillCredentials: skillCredentialsRepo(client),
    scheduling: schedulingRepo(client),
    waitlist: waitlistRepo(client),
    joinWindows: joinWindowsRepo(client),
    safety: safetyRepo(client),
    payments: paymentsRepo(client),
    payoutMethods: payoutMethodsRepo(client),
    partnerOnboarding: partnerOnboardingRepo(client),
    disputes: disputesRepo(client),
    finance: financeRepo(client),
    refundPolicies: refundPoliciesRepo(client),
    learners: learnersRepo(client),
    leadops: leadOpsRepo(client),
    learnerCredentials: learnerCredentialsRepo(client),
    learningCircles: learningCirclesRepo(client),
    learningFlow: learningFlowRepo(client),
    partnerLocalDiscovery: partnerLocalDiscoveryRepo(client),
    topics: topicsRepo(client),
    discovery: discoveryRepo(client),
    liveDelivery: liveDeliveryRepo(client),
    assessmentLinks: assessmentLinksRepo(client),
    community: communityRepo(client),
    materials: materialsRepo(client),
    support: supportCenterRepo(client),
    cohorts: cohortsRepo(client),
    cohortSpaces: cohortSpacesRepo(client),
    v13: v13Repo(client),
    v16: v16Repo(client),
    notes: notesRepo(client),
    promote: promoteRepo(client),
    promoteConnections: promoteConnectionsRepo(client),
    demandSignals: demandSignalsRepo(client),
    secrets: secretsRepo(client),
    paymentGateway: paymentGatewayRepo(client),
  };
}

/**
 * Request-scoped store. Every read and write is subject to RLS, so this is
 * what almost all code should use.
 *
 * Cheap to call: the repositories resolve the underlying client lazily, per
 * query, which is what keeps the request's cookies in scope.
 */
export function store(): DataStore {
  return build(() => db());
}

/**
 * Privileged store that BYPASSES Row Level Security.
 *
 * Only for trusted server-side work where there is genuinely no user
 * session to scope to — notification delivery, scheduled sweeps, and the
 * server-validated live-provider participant mapping. Never use it before
 * the request-scoped store has authenticated and authorised user input.
 */
export function serviceStore(): DataStore {
  return build(async () => dbAdmin() as unknown as Client);
}

export { DB_DRIVER, DB_CONFIGURED, MOCK_DB, PGLITE_DB, LOCAL_DB };
export * from "./types";
