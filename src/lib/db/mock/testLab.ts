/**
 * ═══════════════════════════════════════════════════════════════════════
 *  LOWER-ENVIRONMENT TEST LAB — mock-only, dev-only
 * ═══════════════════════════════════════════════════════════════════════
 *  `enableLowerEnvTestLab` (034) declared a flag and `devPersonaSchema`
 *  (validation.ts) declared a shape, and neither was ever connected to a
 *  page — an external review's finding, and correct: the six seeded
 *  personas in `/api/dev/mock-signin` are useful but fixed, and there was
 *  no way to create a NEW identity in an arbitrary state on demand.
 *
 *  This is that factory. It attaches new personas to the ALREADY-BUILT
 *  fixture sessions in `ids.ts` (`S_PAID_UPCOMING`, `S_FULL`) rather than
 *  synthesising new ones — those fixtures exist precisely to represent
 *  these states correctly, and reusing them means a waitlisted persona is
 *  waitlisted on a session that is genuinely full, not a fabricated one.
 *
 *  ⚠️  DIRECT MockStore WRITES, same precedent as `/api/dev/mock-signin`
 *      and `seed-demo.ts`: this is dev-only scaffolding, never reachable
 *      when MOCK_DB is false, and MOCK_DB is hard-refused in production
 *      (client.ts). No real-driver equivalent exists or should — a
 *      persona factory has no meaning against a real Supabase project
 *      with real people in it.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { randomUUID } from "crypto";
import { mockStore, type MockStore, type Row } from "./store";
import { S_FULL } from "./ids";
import { DataError } from "../types";

const TEST_LAB_SESSION_ID = "testlab000000000000000000000001";

export type LearnerState = "none" | "enrolled_paid" | "unpaid" | "waitlisted" | "refunded" | "expired";
export type MentorState = "none" | "pending" | "verified" | "verified_kyc";

export type CreatePersonaInput = {
  username: string;
  fullName: string;
  role: "learner" | "mentor" | "dual";
  learnerState: LearnerState;
  mentorState: MentorState;
};

function nowIso(): string {
  return new Date().toISOString();
}

function ensureTestLabSession(store: MockStore): string {
  const now = Date.now();
  const existing = store.rows("sessions").find((row) => row.id === TEST_LAB_SESSION_ID);
  if (existing) {
    // The Test Lab is an interactive local fixture, so it must be runnable
    // immediately. Keep its production-like room/payment rules, but move the
    // synthetic class into today's live window whenever a persona is created.
    existing.scheduled_at = new Date(now - 5 * 60_000).toISOString();
    existing.status = "live";
    existing.updated_at = nowIso();
    store.persist("sessions");
    return TEST_LAB_SESSION_ID;
  }
  store.rows("sessions").push({
    id: TEST_LAB_SESSION_ID, campaign_id: null, mentor_id: "00000000-0000-0000-0000-000000000002",
    title: "Test Lab — payment state fixture", vertical_key: "bpsc",
    description: "Synthetic local fixture. No real payment or payout is connected.",
    price_paise: 99900, mode: "video", language: "en",
    scheduled_at: new Date(now - 5 * 60_000).toISOString(), duration_minutes: 60,
    timezone: "Asia/Kolkata", floor_learners: 1, capacity: 20, status: "confirmed",
    meeting_link: null, completed_at: null, cancelled_reason: null,
    created_at: nowIso(), updated_at: nowIso(), series_id: null, series_index: null,
    engagement_kind: null, advisory_request_id: null, experience_type: null, visibility: "public",
  } satisfies Row);
  store.persist("sessions");
  return TEST_LAB_SESSION_ID;
}

/** Learner-side attachment. Returns where it makes sense to land afterwards. */
function attachLearnerState(store: MockStore, userId: string, state: LearnerState): string | null {
  if (state === "none") return null;
  const sessionId = ensureTestLabSession(store);

  if (state === "waitlisted") {
    const position = store.rows("session_waitlist")
      .filter((w) => w.session_id === S_FULL && w.status === "waiting").length + 1;
    store.rows("session_waitlist").push({
      id: randomUUID(), session_id: S_FULL, user_id: userId, status: "waiting",
      position, offered_at: null, offer_expires_at: null, created_at: nowIso(), updated_at: nowIso(),
    } satisfies Row);
    store.persist("session_waitlist");
    return `/sessions/${S_FULL}`;
  }

  // These rows deliberately mirror the production state machine, but remain
  // inside the mock store. No gateway webhook or payment ledger is bypassed.
  const isPaid = state === "enrolled_paid";
  const isUnpaid = state === "unpaid";
  const isExpired = state === "expired";
  const isRefunded = state === "refunded";
  const now = Date.now();
  const reservedUntil = isUnpaid ? new Date(now + 60 * 60_000).toISOString()
    : isExpired ? new Date(now - 60 * 60_000).toISOString() : null;
  store.rows("session_participants").push({
    session_id: sessionId, user_id: userId,
    seat_status: isPaid ? "confirmed" : isExpired || isRefunded ? "released" : "reserved",
    reserved_until: reservedUntil, attended: false, joined_at: null, enrolled_at: nowIso(),
  } satisfies Row);
  store.persist("session_participants");

  const session = store.rows("sessions").find((s) => s.id === sessionId);
  const pricePaise = Number(session?.price_paise ?? 50000);
  const orderId = randomUUID();
  store.rows("payment_orders").push({
    id: orderId, session_id: sessionId, campaign_id: null,
    learner_id: userId, mentor_id: session?.mentor_id ?? null, payer_user_id: userId,
    gateway_order_id: `testlab_${orderId.slice(0, 8)}`, gateway: "mock",
    amount_paise: pricePaise, platform_fee_paise: 0, mentor_amount_paise: pricePaise,
    status: state === "refunded" ? "refunded" : isPaid ? "paid_held" : isExpired ? "cancelled" : "created",
    refunded_paise: state === "refunded" ? pricePaise : 0,
    paid_at: isPaid || state === "refunded" ? nowIso() : null,
    released_at: isExpired || isRefunded ? nowIso() : null, created_at: nowIso(), updated_at: nowIso(),
  } satisfies Row);
  store.persist("payment_orders");

  if (state === "refunded") {
    store.rows("refunds").push({
      id: randomUUID(), order_id: orderId, gateway_refund_id: `testlab_rfnd_${orderId.slice(0, 8)}`,
      amount_paise: pricePaise, reason: "Test Lab persona — synthetic refund", status: "processed",
      requested_by: userId, created_at: nowIso(), processed_at: nowIso(),
      reason_code: "policy_withdrawal", payee_user_id: userId,
    } satisfies Row);
    store.persist("refunds");
    return "/orders";
  }

  return `/sessions/${sessionId}`;
}

/** Mentor-side attachment. Returns where it makes sense to land afterwards. */
function attachMentorState(store: MockStore, userId: string, state: MentorState): string | null {
  if (state === "none") return null;
  const verified = state === "verified" || state === "verified_kyc";
  store.rows("mentor_profiles").push({
    user_id: userId,
    verified_title: verified ? "BPSC 2024 Mains Qualifier (Test Lab)" : null,
    display_title: null, domain: "bpsc", bio: "Synthetic Test Lab persona.", demo_path: null,
    service_status: "active",
    payout_account_ref: state === "verified_kyc" ? `TESTLAB-${userId.slice(0, 8)}` : null,
    kyc_status: state === "verified_kyc" ? "verified" : "unverified",
    rating_avg: null, rating_count: 0, sessions_completed: 0, learners_taught: 0,
    abandonment_flags: 0, created_at: nowIso(), updated_at: nowIso(),
  } satisfies Row);
  store.persist("mentor_profiles");

  if (state === "pending") {
    store.rows("verification_submissions").push({
      id: randomUUID(), user_id: userId, claimed_title: "BPSC 2024 Mains Qualifier",
      exam: "BPSC", stage: "mains", vertical_key: "bpsc", service_status: "not_serving",
      status: "pending", reviewer_id: null, reviewer_note: null,
      conduct_acknowledged_by: null, conduct_acknowledged_at: null, reviewed_at: null,
      created_at: nowIso(), updated_at: nowIso(),
    } satisfies Row);
    store.persist("verification_submissions");
    return "/mentor/verify";
  }
  return verified ? "/mentor" : null;
}

/**
 * Create a brand-new persona and attach it to the requested states,
 * reusing the existing fixture sessions rather than fabricating new ones.
 * Returns the new user id and the most useful page to land on.
 */
export function createTestPersona(
  input: CreatePersonaInput,
  store: MockStore = mockStore
): { userId: string; redirectTo: string } {
  const normalizedUsername = input.username.trim().toLowerCase();
  if (store.rows("profiles").some(
    (profile) => String(profile.username ?? "").trim().toLowerCase() === normalizedUsername
  )) {
    throw new DataError("CONFLICT", "That username already exists in the Test Lab.");
  }

  const wantsMentor = input.role === "mentor" || input.role === "dual";
  if (wantsMentor && input.mentorState === "none") {
    throw new DataError("VALIDATION_FAILED", "Choose a mentor state for a mentor persona.");
  }
  if (!wantsMentor && input.mentorState !== "none") {
    throw new DataError("VALIDATION_FAILED", "A learner-only persona cannot have a mentor state.");
  }

  const userId = randomUUID();
  const mentorVerified = input.mentorState === "verified" || input.mentorState === "verified_kyc";
  // A pending mentor has not earned an active mentor membership yet. Give
  // that person the ordinary learner foundation so active_role always names
  // a role they actually hold while they complete /mentor/verify.
  const wantsLearner = input.role === "learner" || input.role === "dual" ||
    (input.role === "mentor" && !mentorVerified);

  store.rows("profiles").push({
    id: userId, username: normalizedUsername, full_name: input.fullName.trim(),
    test_lab_state: input.learnerState,
    email: `${normalizedUsername}@testlab.mock.local`, phone: null, phone_verified: false,
    preferred_language: "en", timezone: "Asia/Kolkata",
    active_role: wantsMentor && mentorVerified ? "mentor" : "learner",
    is_internal: false, created_at: nowIso(), updated_at: nowIso(),
  } satisfies Row);
  store.persist("profiles");

  const memberships = store.rows("role_memberships");
  if (wantsLearner) {
    memberships.push({
      user_id: userId, role: "learner", status: "active", onboarded_at: nowIso(),
      granted_by: null, status_reason: "Test Lab persona", created_at: nowIso(), updated_at: nowIso(),
    } satisfies Row);
    store.rows("learner_profiles").push({
      user_id: userId, education_stage: "graduate", background: null, goal: null,
      created_at: nowIso(), updated_at: nowIso(),
    } satisfies Row);
    store.persist("learner_profiles");
  }
  if (wantsMentor) {
    const verified = input.mentorState === "verified" || input.mentorState === "verified_kyc";
    memberships.push({
      user_id: userId, role: "mentor", status: verified ? "active" : "pending",
      onboarded_at: verified ? nowIso() : null, granted_by: verified ? userId : null,
      status_reason: "Test Lab persona", created_at: nowIso(), updated_at: nowIso(),
    } satisfies Row);
  }
  store.persist("role_memberships");

  let redirectTo: string | null = null;
  if (wantsLearner) redirectTo = attachLearnerState(store, userId, input.learnerState) ?? redirectTo;
  if (wantsMentor) redirectTo = attachMentorState(store, userId, input.mentorState) ?? redirectTo;

  return { userId, redirectTo: redirectTo ?? "/discover" };
}


export type TestPersonaSummary = {
  userId: string;
  username: string;
  fullName: string;
  roles: string[];
  activeRole: string;
  learnerState: LearnerState;
  mentorState: MentorState;
  scenario: string;
  redirectTo: string;
};

/**
 * List persisted synthetic personas created for the Test Lab or a packaged
 * review dataset. Real seeded identities use @mock.local and remain in the
 * ordinary mock-sign-in panel; this list is deliberately limited to the
 * two synthetic domains so no real-driver concept leaks into the UI.
 */
export function listTestPersonas(store: MockStore = mockStore): TestPersonaSummary[] {
  const synthetic = store.rows("profiles").filter((profile) => {
    const email = String(profile.email ?? "").toLowerCase();
    return email.endsWith("@testlab.mock.local") || email.endsWith("@review.mock.local");
  });

  return synthetic.map((profile) => {
    const userId = String(profile.id);
    const memberships = store.rows("role_memberships").filter((row) => row.user_id === userId);
    const roles = memberships.filter((row) => row.status === "active").map((row) => String(row.role));
    const mentorMembership = memberships.find((row) => row.role === "mentor");
    const mentor = store.rows("mentor_profiles").find((row) => row.user_id === userId);
    const order = store.rows("payment_orders").find((row) => row.learner_id === userId);
    const waitlist = store.rows("session_waitlist").find((row) => row.user_id === userId && row.status === "waiting");
    const participant = store.rows("session_participants").find((row) => row.user_id === userId);
    const question = store.rows("session_questions").find((row) => row.asked_by === userId);
    const circle = store.rows("learning_circle_profiles").find((row) => row.user_id === userId && row.enabled === true);
    const advisory = store.rows("advisory_requests").find((row) => row.learner_id === userId);

    const explicitState = String(profile.test_lab_state ?? "");
    // Older persisted Test Lab rows predate `profiles.test_lab_state`. Derive
    // their visible state from the same seat/order state machine instead of
    // showing every participant with an order as paid. This is display-only
    // fixture metadata; it does not grant room access or change payment rows.
    const learnerState: LearnerState = ["unpaid", "expired"].includes(explicitState)
      ? explicitState as LearnerState
      : waitlist ? "waitlisted"
      : order?.status === "refunded" ? "refunded"
      : participant?.seat_status === "reserved" || ["created", "pending"].includes(String(order?.status ?? ""))
        ? "unpaid"
      : participant?.seat_status === "released" && ["cancelled", "expired"].includes(String(order?.status ?? ""))
        ? "expired"
      : participant?.seat_status === "confirmed" && ["paid", "paid_held", "captured"].includes(String(order?.status ?? ""))
        ? "enrolled_paid"
      : "none";
    const mentorState: MentorState = mentor?.verified_title
      ? mentor.kyc_status === "verified" ? "verified_kyc" : "verified"
      : mentorMembership?.status === "pending" ? "pending"
      : "none";

    const reason = memberships.map((row) => String(row.status_reason ?? ""))
      .find((value) => value.startsWith("Review scenario:"));
    const scenario = reason?.slice("Review scenario:".length).trim()
      || (explicitState === "unpaid" ? "Synthetic unpaid seat — payment still required"
        : explicitState === "expired" ? "Synthetic expired hold — seat released"
        : circle ? "Learning-circle matching"
        : question ? "Pre-join Q&A"
        : advisory ? "Career advisory"
        : "Test Lab persona");

    const redirectTo = question ? `/sessions/${String(question.session_id)}`
      : circle ? "/circles"
      : advisory ? "/advisory"
      : mentorMembership?.status === "pending" ? "/mentor/verify"
      : roles.includes("mentor") && String(profile.active_role) === "mentor" ? "/mentor"
      : learnerState === "refunded" ? "/orders"
      : "/discover";

    return {
      userId,
      username: String(profile.username ?? ""),
      fullName: String(profile.full_name ?? "Synthetic learner"),
      roles,
      activeRole: String(profile.active_role ?? roles[0] ?? "learner"),
      learnerState,
      mentorState,
      scenario,
      redirectTo,
    };
  }).sort((a, b) => a.username.localeCompare(b.username));
}
