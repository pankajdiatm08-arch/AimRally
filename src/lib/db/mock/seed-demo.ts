/**
 * ═══════════════════════════════════════════════════════════════════════
 *  DEMO DATASET — every state the product can be in
 * ═══════════════════════════════════════════════════════════════════════
 *  The point of this file: you should be able to open any screen, or hit
 *  any endpoint, and find a realistic row already there — including the
 *  awkward ones. A dataset that only contains happy paths is how "what
 *  does a refunded order look like?" becomes a production question.
 *
 *  Covered deliberately:
 *    · sessions: upcoming free, upcoming paid, completed, cancelled,
 *      mentor no-show, full (with a waitlist behind it)
 *    · payments: created, failed, cancelled, paid_held (escrow),
 *      released (with payout), fully refunded, partially refunded
 *    · invoices and credit notes, with a gapless series
 *    · payouts: paid and pending; a payout account with KYC verified and
 *      one still pending
 *    · campaigns: gathering, open to mentors, mentor accepted, expired
 *    · verification: approved, pending, rejected
 *    · safety: an open report, an upheld report, and a block
 *
 *  Money is integer paise throughout. ₹999 is 99900.
 *
 *  Dates are relative to load time so "upcoming" stays upcoming however
 *  long the file sits on disk — a fixed future date silently becomes a
 *  past one and the demo quietly stops making sense.
 * ═══════════════════════════════════════════════════════════════════════
 */
import type { Row } from "./store";
import {
  ADMIN_ID, ADMIN_STAFF_DOMAIN, C_ACCEPTED, C_EXPIRED, C_GATHERING, C_OPEN,
  CB_AFTER_RELEASE, CB_BEFORE_RELEASE, D_GATHERING, D_OPEN, D_UPHELD,
  DELIVERABLE_1, DELIVERABLE_2, DELIVERABLE_3,
  CH_1, CH_2, CH_3, CH_4, CHAPTER_REQUEST, NEW_USER_ID, RECORDING_ID,
  S_CHAPTERED, S_CHAPTERED_2, SERIES_CHAPTERED, S_LIVE, S_RECORDED,
  S_SSC_RUNNING, S_BANKPO_FUTURE, S_SDET_TWO_SEATS, S_FDE_SEAT_FULL,
  S_SSC_MILESTONES, S_LEARNER_LED, C_LEARNER_LED, SERIES_SSC,
  M_SSC_1, M_SSC_2, M_SSC_3, M_SSC_4, M_SSC_5,
  CH_SSC_1, CH_SSC_2, CH_SSC_3, CH_SSC_4, CH_SSC_5,
  LIVE_DELIVERABLE_1, LIVE_DELIVERABLE_2, LIVE_DELIVERABLE_3,
  DUAL_ROLE_ID, INVOICE_HELD, INVOICE_PARTIAL, INVOICE_REFUNDED, LEARNER2_ID,
  LEARNER3_ID, LEARNER_ID, MENTOR2_ID, MENTOR3_ID, O_CANCELLED, O_CREATED, O_FAILED,
  O_ATTEMPTED, O_PAID_HELD, O_PARTIAL, O_REFUNDED, O_RELEASED,
  PAYOUT_FAILED, PAYOUT_PAID, PAYOUT_PENDING, POLICY_VERSION,
  RECON_CLEAN, RECON_DIRTY, RECOVERY_OPEN, REFUND_FULL,
  REFUND_PARTIAL, REPORT_OPEN, REPORT_UPHELD, S_CANCELLED, S_COMPLETED,
  S_FREE_UPCOMING, S_FULL, S_NO_SHOW, S_PAID_UPCOMING, V_APPROVED, V_PENDING,
  V_REJECTED,
  // Durgapur Institute of Technology — the college side of the demo.
  COLLEGE_OWNER_ID, COORDINATOR_ID, MENTOR4_ID, LEARNER4_ID,
  INSTITUTION_DURGAPUR, COHORT_DURGAPUR_FDE, COHORT_DURGAPUR_CUET,
} from "./ids";

const DAY = 86_400_000;
const now = Date.now();
const iso = (offsetMs: number) => new Date(now + offsetMs).toISOString();

const T0 = "2026-01-01T00:00:00.000Z";

/** Financial year label, Indian convention: April to March. */
const FY = (() => {
  const d = new Date(now);
  const y = d.getUTCFullYear();
  return d.getUTCMonth() >= 3
    ? `${y}-${String(y + 1).slice(2)}`
    : `${y - 1}-${String(y).slice(2)}`;
})();

// ── Extra people beyond the three core identities ─────────────────────
export const DEMO_PROFILES: Row[] = [
  { id: LEARNER2_ID, username: "priya", full_name: "Priya Sharma", email: "priya@mock.local", phone: "+919000000004", phone_verified: true, preferred_language: "hi", timezone: "Asia/Kolkata", active_role: "learner", is_internal: false, created_at: T0, updated_at: T0 },
  { id: MENTOR2_ID, username: "vikram", full_name: "Vikram Rao", email: "vikram@mock.local", phone: "+919000000005", phone_verified: true, preferred_language: "en", timezone: "Asia/Kolkata", active_role: "learner", is_internal: false, created_at: T0, updated_at: T0 },
  { id: LEARNER3_ID, username: "sunil", full_name: "Sunil Verma", email: "sunil@mock.local", phone: "+919000000006", phone_verified: false, preferred_language: "en", timezone: "Europe/London", active_role: "learner", is_internal: false, created_at: T0, updated_at: T0 },
  // ⚠️  Meera registered SECONDS AGO and has nothing. No interests, no
  //     sessions, no orders, no verified phone. She exists so somebody
  //     finally looks at the product the way a real first user does —
  //     `created_at` is relative, not T0, because "joined just now" is the
  //     whole point of her.
  { id: NEW_USER_ID, username: "meera", full_name: "Meera Nair", email: "meera@mock.local", phone: null, phone_verified: false, preferred_language: "en", timezone: "Asia/Kolkata", active_role: null, is_internal: false, created_at: iso(-2 * 60_000), updated_at: iso(-2 * 60_000) },
  // ⚠️  Sanjay exists so CO-TEACHING CAN BE WALKED. Anita was the only
  //     verified mentor, so `add_co_mentor` refused every invitation the UI
  //     could make and F45 looked broken when it was not.
  { id: MENTOR3_ID, username: "sanjay", full_name: "Sanjay Iyer", email: "sanjay@mock.local", phone: "+919000000008", phone_verified: true, preferred_language: "en", timezone: "Asia/Kolkata", active_role: "mentor", is_internal: false, created_at: T0, updated_at: T0 },
];

export const DEMO_MEMBERSHIPS: Row[] = [
  { user_id: LEARNER2_ID, role: "learner", status: "active", onboarded_at: T0, granted_by: null, status_reason: null, created_at: T0, updated_at: T0 },
  { user_id: LEARNER3_ID, role: "learner", status: "active", onboarded_at: T0, granted_by: null, status_reason: null, created_at: T0, updated_at: T0 },
  { user_id: MENTOR2_ID, role: "learner", status: "active", onboarded_at: T0, granted_by: null, status_reason: null, created_at: T0, updated_at: T0 },
  // Pending, not active: Vikram has applied and is still in the queue.
  { user_id: MENTOR2_ID, role: "mentor", status: "pending", onboarded_at: null, granted_by: null, status_reason: null, created_at: T0, updated_at: T0 },
  // Active but un-onboarded: Meera can sign in and browse, and has not
  // finished setting anything up. `onboarded_at` null is what an
  // activation prompt keys off.
  { user_id: NEW_USER_ID, role: "learner", status: "active", onboarded_at: null, granted_by: null, status_reason: null, created_at: iso(-2 * 60_000), updated_at: iso(-2 * 60_000) },
  { user_id: MENTOR3_ID, role: "mentor", status: "active", onboarded_at: T0, granted_by: null, status_reason: null, created_at: T0, updated_at: T0 },
];

export const DEMO_LEARNER_PROFILES: Row[] = [
  { user_id: LEARNER2_ID, education_stage: "class_12", background: null, goal: "CUET 2027", created_at: T0, updated_at: T0 },
  { user_id: LEARNER3_ID, education_stage: "working", background: null, goal: null, created_at: T0, updated_at: T0 },
  { user_id: MENTOR2_ID, education_stage: "graduate", background: null, goal: null, created_at: T0, updated_at: T0 },
  // No goal, no background, no stage picked yet. Deliberately sparse.
  { user_id: NEW_USER_ID, education_stage: null, background: null, goal: null, created_at: iso(-2 * 60_000), updated_at: iso(-2 * 60_000) },
];

export const DEMO_INTERESTS: Row[] = [
  { id: 10, user_id: LEARNER2_ID, vertical_key: "cuet", sub_vertical: null, priority: 0, created_at: T0 },
  { id: 11, user_id: LEARNER3_ID, vertical_key: "bpsc", sub_vertical: null, priority: 0, created_at: T0 },
];

export const DEMO_MENTOR_PROFILES: Row[] = [
  // Unverified: no verified_title, so no public profile and no accepting.
  { user_id: MENTOR2_ID, verified_title: null, display_title: null, domain: "cuet", bio: null, demo_path: null, service_status: "serving", payout_account_ref: null, kyc_status: "not_started", rating_avg: null, rating_count: 0, sessions_completed: 0, learners_taught: 0, abandonment_flags: 0, late_reschedule_count: 0, created_at: T0, updated_at: T0 },
  // Verified in BPSC, the same track as Anita — which is what makes a
  // co-teaching invitation between them legal.
  { user_id: MENTOR3_ID, verified_title: "BPSC 2023 Mains Qualifier", display_title: "BPSC 2023 Mains Qualifier", domain: "bpsc", bio: "Interview panel prep and optional-subject strategy.", demo_path: null, service_status: "not_serving", payout_account_ref: "acc_mock_sanjay", kyc_status: "verified", rating_avg: null, rating_count: 0, sessions_completed: 0, learners_taught: 0, abandonment_flags: 0, late_reschedule_count: 0, created_at: T0, updated_at: T0 },
];

// ── Sessions, one per lifecycle state ─────────────────────────────────
const session = (o: Partial<Row> & { id: string; title: string }): Row => ({
  campaign_id: null, mentor_id: DUAL_ROLE_ID, vertical_key: "bpsc",
  description: null, price_paise: 0, mode: "video", language: "en",
  duration_minutes: 60, timezone: "Asia/Kolkata", floor_learners: 2,
  capacity: 10, status: "scheduled", meeting_link: null, completed_at: null,
  // 148. Explicit, because Postgres fills a column default and the mock does
  // not: a row with no value here fails the shopfront's
  // `.eq("visibility","public")` and vanishes from discovery.
  visibility: "public",
  cancelled_reason: null, mentor_joined_at: null, reschedule_count: 0,
  cancelled_at: null, cancelled_by: null, no_show_contest: null,
  no_show_contested_at: null, created_at: T0, updated_at: T0, ...o,
});

/** The original set: one session per lifecycle state, all BPSC/CUET. */
const FIRST_WAVE: Row[] = [
  session({ id: S_FREE_UPCOMING, title: "BPSC Mains answer structure — free walkthrough", description: "How to structure a 15-marker under time pressure.", scheduled_at: iso(3 * DAY), status: "confirmed" }),
  session({ id: S_PAID_UPCOMING, title: "BPSC Mains intensive", description: "Paid cohort with written feedback.", price_paise: 99900, scheduled_at: iso(7 * DAY), floor_learners: 3, capacity: 8 }),
  session({ id: S_COMPLETED, title: "CUET strategy — completed cohort", vertical_key: "cuet", scheduled_at: iso(-10 * DAY), status: "completed", completed_at: iso(-10 * DAY + 3600_000), mentor_joined_at: iso(-10 * DAY) }),
  session({ id: S_CANCELLED, title: "Cancelled: BHU entrance clinic", vertical_key: "bhu_entrance", scheduled_at: iso(5 * DAY), status: "cancelled", cancelled_at: iso(-1 * DAY), cancelled_by: DUAL_ROLE_ID, cancelled_reason: "Family emergency" }),
  session({ id: S_NO_SHOW, title: "Mentor no-show example", scheduled_at: iso(-2 * DAY), status: "mentor_no_show" }),
  session({ id: S_FULL, title: "Full session with a waitlist", scheduled_at: iso(4 * DAY), status: "confirmed", capacity: 2, floor_learners: 1 }),

  // ⚠️  HAPPENING RIGHT NOW. Started 20 minutes ago, room open, mentor
  //     present. Nothing in eight sprints had ever been rendered against a
  //     genuinely live session — every "live" screen was reasoned about
  //     rather than looked at.
  session({ id: S_LIVE, title: "BPSC Mains — live answer-writing clinic", description: "Three milestones, written feedback in the room.", price_paise: 149900, scheduled_at: iso(-20 * 60_000), duration_minutes: 90, status: "live", mentor_joined_at: iso(-22 * 60_000), floor_learners: 2, capacity: 6 }),

  // Completed and recorded, so playback has something to play.
  session({ id: S_RECORDED, title: "CUET quantitative — recorded session", vertical_key: "cuet", scheduled_at: iso(-5 * DAY), duration_minutes: 60, status: "completed", completed_at: iso(-5 * DAY + 3600_000), mentor_joined_at: iso(-5 * DAY), price_paise: 49900 }),

  // Chaptered and individually priced. The first chapter is free, which is
  // the single best conversion tool a mentor has.
  //
  // ⚠️  PART OF A SERIES, because 119 only allows milestones on a class that
  //     runs more than once — a breakdown of one standalone class is noise.
  //     The demo data has to obey the product's own rule; a fixture that
  //     could not be created through the UI is a fixture that lies.
  session({ id: S_CHAPTERED, title: "BPSC GS foundation — 4 chapters", description: "Take the whole thing or just the chapters you need.", scheduled_at: iso(6 * DAY), duration_minutes: 240, price_paise: 129900, status: "scheduled", floor_learners: 2, capacity: 12, series_id: SERIES_CHAPTERED, series_index: 1 }),
  session({ id: S_CHAPTERED_2, title: "BPSC GS foundation — part 2", description: "The second sitting of the same foundation course.", scheduled_at: iso(13 * DAY), duration_minutes: 240, price_paise: 129900, status: "scheduled", floor_learners: 2, capacity: 12, series_id: SERIES_CHAPTERED, series_index: 2 }),
];

/** The series that makes the chaptered class eligible for milestones (119). */
export const DEMO_SESSION_SERIES: Row[] = [
  {
    id: SERIES_CHAPTERED, mentor_id: DUAL_ROLE_ID, title: "BPSC GS foundation",
    vertical_key: "bpsc", cadence: "weekly", occurrences: 2, price_paise: 129900,
    created_at: T0,
  },
  // The SSC series, so its five parts are a legal fixture under 119's rule
  // that milestones need a class which runs more than once.
  {
    id: SERIES_SSC, mentor_id: DUAL_ROLE_ID, title: "SSC foundation",
    vertical_key: "ssc", cadence: "weekly", occurrences: 5, price_paise: 189900,
    created_at: T0,
  },
];

// ── Chapters, individually priced (029) ───────────────────────────────
export const DEMO_CHAPTERS: Row[] = [
  { id: CH_1, session_id: S_CHAPTERED, title: "Polity — the basics", description: "Constitutional framework, no prior reading needed.", sort_order: 1, price_paise: 0, duration_minutes: 60, created_at: T0 },
  { id: CH_2, session_id: S_CHAPTERED, title: "Bihar-specific geography", description: "The part most candidates skip and lose marks on.", sort_order: 2, price_paise: 49900, duration_minutes: 60, created_at: T0 },
  { id: CH_3, session_id: S_CHAPTERED, title: "Modern history — 1857 onward", description: null, sort_order: 3, price_paise: 49900, duration_minutes: 60, created_at: T0 },
  { id: CH_4, session_id: S_CHAPTERED, title: "Answer writing under time pressure", description: null, sort_order: 4, price_paise: 39900, duration_minutes: 60, created_at: T0 },

  /**
   * ⚠️  THE SAME FIVE PARTS AS PRICED CHAPTERS, AND THIS IS NOT DUPLICATION.
   *
   *     `session_deliverables` and `session_chapters` are different things
   *     and I conflated them when first building this fixture:
   *
   *       deliverables → declared milestones. Drive payout tranches and
   *                      `compute_refund`'s pro-rata branch.
   *       chapters     → individually PRICED parts a learner may buy.
   *                      Drive `quote_remaining_chapters` (119).
   *
   *     The fixture had only deliverables, so its comment claiming a
   *     "mid-join quote has something to prorate" was false — checkout
   *     charged the whole ₹1,899 because there were no priced parts to
   *     leave out. Caught by walking the flow: 189900 of 189900 on a class
   *     with three of five parts already delivered.
   *
   *     Prices sum to 189900, matching the session, so buying every part
   *     costs exactly what buying the class costs.
   */
  { id: CH_SSC_1, session_id: S_SSC_MILESTONES, title: "Part 1 — number system and simplification", description: "Starts from the basics; no prior prep assumed.", sort_order: 1, price_paise: 29900, duration_minutes: 60, created_at: T0 },
  { id: CH_SSC_2, session_id: S_SSC_MILESTONES, title: "Part 2 — percentages, profit and loss", description: null, sort_order: 2, price_paise: 39900, duration_minutes: 60, created_at: T0 },
  { id: CH_SSC_3, session_id: S_SSC_MILESTONES, title: "Part 3 — time, speed and work", description: null, sort_order: 3, price_paise: 39900, duration_minutes: 60, created_at: T0 },
  { id: CH_SSC_4, session_id: S_SSC_MILESTONES, title: "Part 4 — algebra and mensuration", description: null, sort_order: 4, price_paise: 39900, duration_minutes: 60, created_at: T0 },
  { id: CH_SSC_5, session_id: S_SSC_MILESTONES, title: "Part 5 — full-length timed mock", description: "Sat under exam timing, then reviewed.", sort_order: 5, price_paise: 40300, duration_minutes: 60, created_at: T0 },
];

/**
 * Sunil has asked for chapters 2 and 3 and been quoted ₹998 — a live quote
 * with no order behind it yet. The exact state the chapter-request screen
 * exists to render, and the state a "pay ₹998" button reads its amount
 * from rather than recomputing.
 */
export const DEMO_CHAPTER_REQUESTS: Row[] = [
  { id: CHAPTER_REQUEST, session_id: S_CHAPTERED, learner_id: LEARNER3_ID, amount_paise: 99800, status: "quoted", order_id: null, expires_at: iso(2 * DAY), created_at: iso(-1 * 3600_000) },
];

export const DEMO_CHAPTER_REQUEST_ITEMS: Row[] = [
  { request_id: CHAPTER_REQUEST, chapter_id: CH_2 },
  { request_id: CHAPTER_REQUEST, chapter_id: CH_3 },
];

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE SECOND WAVE — TRACKS BEYOND BPSC, AND A LEARNER-LED CLASS
 * ═══════════════════════════════════════════════════════════════════════
 *  Everything above is Anita teaching BPSC or CUET. Three gaps followed
 *  from that, and each one hid a whole category of screen:
 *
 *    · Non-exam tracks were never rendered with real rows. SSC and Bank PO
 *      are exams; SDET and FDE are placement tracks, which is a different
 *      learner with a different vocabulary.
 *    · No class had ever been STARTED BY A LEARNER, which is the product's
 *      stated moat. A group forms, then recruits a partner — and that
 *      shape existed only as prose.
 *    · No series had real PROGRESS. Five parts with three delivered is
 *      what a progress bar, a mid-join quote and a pro-rata refund all
 *      need in order to compute something honest rather than 0% or 100%.
 * ═══════════════════════════════════════════════════════════════════════
 */
const SECOND_WAVE: Row[] = [
  // Running right now, on a non-BPSC track. 40 minutes in of 90.
  session({
    id: S_SSC_RUNNING, title: "SSC CGL Tier-2 — quant speed drills",
    description: "Timed sectional drills with instant review.",
    vertical_key: "ssc", price_paise: 79900, duration_minutes: 90,
    scheduled_at: iso(-40 * 60_000), status: "live",
    mentor_joined_at: iso(-42 * 60_000), floor_learners: 2, capacity: 12,
  }),
  // Comfortably future, so reschedule/cancel/reconfirm all have a target.
  session({
    id: S_BANKPO_FUTURE, title: "Bank PO — reasoning puzzles from scratch",
    description: "Seating arrangements and syllogisms, built up slowly.",
    vertical_key: "bank_po", price_paise: 49900,
    scheduled_at: iso(11 * DAY), status: "scheduled", floor_learners: 3, capacity: 15,
  }),
  // Capacity 2 with one seat gone: the "last seat" state, which is where
  // the enrolment race in 108 actually matters.
  session({
    id: S_SDET_TWO_SEATS, title: "SDET — Selenium waits and flaky-test triage",
    description: "Why your suite is flaky and what to do about it.",
    vertical_key: "sdet", price_paise: 149900, duration_minutes: 120,
    scheduled_at: iso(5 * DAY), status: "confirmed", floor_learners: 1, capacity: 2,
  }),
  // Genuinely full, with a waitlist behind it — on a track where the
  // waitlist screen had never been seen.
  session({
    id: S_FDE_SEAT_FULL, title: "Full-stack — system design for a first job",
    description: "One realistic design, end to end, with trade-offs named.",
    vertical_key: "fde", price_paise: 199900, duration_minutes: 120,
    scheduled_at: iso(8 * DAY), status: "confirmed", floor_learners: 2, capacity: 3,
  }),
  // Five priced parts, still in the future, so nothing in it has been
  // delivered (255) and buying the parts you want is an ordinary purchase.
  session({
    id: S_SSC_MILESTONES, title: "SSC foundation — 5 parts, take what you need",
    description: "Each part stands alone and is priced on its own.",
    vertical_key: "ssc", price_paise: 189900, duration_minutes: 300,
    scheduled_at: iso(2 * DAY), status: "confirmed", floor_learners: 2, capacity: 12,
    series_id: SERIES_SSC, series_index: 1,
  }),
  // ⚠️  THE MOAT, AS DATA. Priya gathered the group; Sanjay accepted it
  //     afterwards. `campaign_id` is what makes this a learner-led class
  //     rather than one a partner posted and hoped for.
  session({
    id: S_LEARNER_LED, title: "Bank PO — group we formed ourselves",
    description: "Four of us wanted this and found a partner for it.",
    vertical_key: "bank_po", price_paise: 59900, campaign_id: C_LEARNER_LED,
    mentor_id: MENTOR3_ID, scheduled_at: iso(9 * DAY), status: "confirmed",
    floor_learners: 3, capacity: 10,
  }),
];

/**
 * Both waves. Declared here rather than spreading SECOND_WAVE into the
 * first array — that read fine but referenced a `const` declared further
 * down the file, which is a TDZ error rather than a style preference.
 */
export const DEMO_SESSIONS: Row[] = [...FIRST_WAVE, ...SECOND_WAVE];

export const DEMO_PARTICIPANTS: Row[] = [
  // ── Second wave ────────────────────────────────────────────────────
  // Live now: two in the room, one absent.
  { session_id: S_SSC_RUNNING, user_id: LEARNER_ID, seat_status: "confirmed", attended: true, joined_at: iso(-38 * 60_000), enrolled_at: T0, response: "accepted", refund_required: false },
  { session_id: S_SSC_RUNNING, user_id: LEARNER2_ID, seat_status: "confirmed", attended: true, joined_at: iso(-35 * 60_000), enrolled_at: T0, response: "accepted", refund_required: false },
  { session_id: S_SSC_RUNNING, user_id: LEARNER3_ID, seat_status: "confirmed", attended: false, joined_at: null, enrolled_at: T0, response: "accepted", refund_required: false },
  // One of two seats taken — the last-seat case.
  { session_id: S_SDET_TWO_SEATS, user_id: LEARNER_ID, seat_status: "confirmed", attended: false, joined_at: null, enrolled_at: T0, response: "accepted", refund_required: false },
  // Full: all three seats gone, so enrolling must fall through to the
  // waitlist rather than succeed.
  { session_id: S_FDE_SEAT_FULL, user_id: LEARNER_ID, seat_status: "confirmed", attended: false, joined_at: null, enrolled_at: T0, response: "accepted", refund_required: false },
  { session_id: S_FDE_SEAT_FULL, user_id: LEARNER2_ID, seat_status: "confirmed", attended: false, joined_at: null, enrolled_at: T0, response: "accepted", refund_required: false },
  { session_id: S_FDE_SEAT_FULL, user_id: LEARNER3_ID, seat_status: "confirmed", attended: false, joined_at: null, enrolled_at: T0, response: "accepted", refund_required: false },
  { session_id: S_SSC_MILESTONES, user_id: LEARNER_ID, seat_status: "confirmed", attended: false, joined_at: null, enrolled_at: T0, response: "accepted", refund_required: false },
  { session_id: S_SSC_MILESTONES, user_id: LEARNER2_ID, seat_status: "confirmed", attended: false, joined_at: null, enrolled_at: T0, response: "accepted", refund_required: false },
  // The learner-led class: the people who formed the group are in it.
  { session_id: S_LEARNER_LED, user_id: LEARNER2_ID, seat_status: "confirmed", attended: false, joined_at: null, enrolled_at: T0, response: "accepted", refund_required: false },
  { session_id: S_LEARNER_LED, user_id: LEARNER_ID, seat_status: "confirmed", attended: false, joined_at: null, enrolled_at: T0, response: "accepted", refund_required: false },
  { session_id: S_LEARNER_LED, user_id: LEARNER3_ID, seat_status: "confirmed", attended: false, joined_at: null, enrolled_at: T0, response: "accepted", refund_required: false },

  // ── First wave ─────────────────────────────────────────────────────
  { session_id: S_FREE_UPCOMING, user_id: LEARNER_ID, seat_status: "confirmed", attended: false, joined_at: null, enrolled_at: T0, response: "accepted", refund_required: false },
  { session_id: S_FREE_UPCOMING, user_id: LEARNER2_ID, seat_status: "confirmed", attended: false, joined_at: null, enrolled_at: T0, response: "pending", refund_required: false },
  // Paid: seat reserved until the aggregator confirms capture.
  { session_id: S_PAID_UPCOMING, user_id: LEARNER_ID, seat_status: "confirmed", attended: false, joined_at: null, enrolled_at: T0, response: "accepted", refund_required: false },
  { session_id: S_PAID_UPCOMING, user_id: LEARNER2_ID, seat_status: "reserved", attended: false, joined_at: null, enrolled_at: T0, response: "pending", refund_required: false },
  { session_id: S_COMPLETED, user_id: LEARNER_ID, seat_status: "confirmed", attended: true, joined_at: iso(-10 * DAY), enrolled_at: T0, response: "accepted", refund_required: false },
  { session_id: S_COMPLETED, user_id: LEARNER2_ID, seat_status: "confirmed", attended: true, joined_at: iso(-10 * DAY), enrolled_at: T0, response: "accepted", refund_required: false },
  // Enrolled but absent — cannot review, which is the point of F32.
  { session_id: S_COMPLETED, user_id: LEARNER3_ID, seat_status: "confirmed", attended: false, joined_at: null, enrolled_at: T0, response: "accepted", refund_required: false },
  { session_id: S_NO_SHOW, user_id: LEARNER_ID, seat_status: "confirmed", attended: true, joined_at: iso(-2 * DAY), enrolled_at: T0, response: "accepted", refund_required: false },
  { session_id: S_FULL, user_id: LEARNER_ID, seat_status: "confirmed", attended: false, joined_at: null, enrolled_at: T0, response: "accepted", refund_required: false },
  { session_id: S_FULL, user_id: LEARNER2_ID, seat_status: "confirmed", attended: false, joined_at: null, enrolled_at: T0, response: "accepted", refund_required: false },

  // The live session: three in the room, one enrolled and absent. Note
  // `attended` is still FALSE for everyone — it is written by
  // close_live_room from time actually present, never by enrolling.
  { session_id: S_LIVE, user_id: LEARNER_ID, seat_status: "confirmed", attended: false, joined_at: iso(-18 * 60_000), enrolled_at: T0, response: "accepted", refund_required: false },
  { session_id: S_LIVE, user_id: LEARNER2_ID, seat_status: "confirmed", attended: false, joined_at: iso(-17 * 60_000), enrolled_at: T0, response: "accepted", refund_required: false },
  { session_id: S_LIVE, user_id: LEARNER3_ID, seat_status: "confirmed", attended: false, joined_at: iso(-3 * 60_000), enrolled_at: T0, response: "accepted", refund_required: false },

  // Recorded session: two attended and may play it back, one enrolled but
  // absent and may NOT — the rule the playback projection enforces.
  { session_id: S_RECORDED, user_id: LEARNER_ID, seat_status: "confirmed", attended: true, joined_at: iso(-5 * DAY), enrolled_at: T0, response: "accepted", refund_required: false },
  { session_id: S_RECORDED, user_id: LEARNER2_ID, seat_status: "confirmed", attended: true, joined_at: iso(-5 * DAY), enrolled_at: T0, response: "accepted", refund_required: false },
  { session_id: S_RECORDED, user_id: LEARNER3_ID, seat_status: "confirmed", attended: false, joined_at: null, enrolled_at: T0, response: "accepted", refund_required: false },

  { session_id: S_CHAPTERED, user_id: LEARNER_ID, seat_status: "confirmed", attended: false, joined_at: null, enrolled_at: T0, response: "accepted", refund_required: false },
];

// ── The live room, mid-session (029) ──────────────────────────────────
export const DEMO_LIVE_ROOMS: Row[] = [
  { session_id: S_LIVE, provider: "mock", room_ref: `local:${S_LIVE}`, opened_at: iso(-22 * 60_000), closed_at: null, created_at: iso(-22 * 60_000) },
  { session_id: S_RECORDED, provider: "mock", room_ref: `local:${S_RECORDED}`, opened_at: iso(-5 * DAY), closed_at: iso(-5 * DAY + 3600_000), created_at: iso(-5 * DAY) },
];

/**
 * Time present, which is what earns attendance and therefore the
 * recording and the certificate.
 *
 * Sunil is at 180 seconds of a 90-minute session — deliberately below the
 * 50% threshold, so closing the room marks Ravi and Priya present and
 * leaves him absent. That asymmetry is the whole point of the fixture.
 */
export const DEMO_LIVE_ATTENDANCE: Row[] = [
  { session_id: S_LIVE, user_id: DUAL_ROLE_ID, first_joined_at: iso(-22 * 60_000), last_seen_at: iso(-10_000), seconds_present: 1320 },
  { session_id: S_LIVE, user_id: LEARNER_ID, first_joined_at: iso(-18 * 60_000), last_seen_at: iso(-15_000), seconds_present: 1080 },
  { session_id: S_LIVE, user_id: LEARNER2_ID, first_joined_at: iso(-17 * 60_000), last_seen_at: iso(-20_000), seconds_present: 1020 },
  { session_id: S_LIVE, user_id: LEARNER3_ID, first_joined_at: iso(-3 * 60_000), last_seen_at: iso(-30_000), seconds_present: 180 },
  { session_id: S_RECORDED, user_id: LEARNER_ID, first_joined_at: iso(-5 * DAY), last_seen_at: iso(-5 * DAY + 3500_000), seconds_present: 3500 },
  { session_id: S_RECORDED, user_id: LEARNER2_ID, first_joined_at: iso(-5 * DAY), last_seen_at: iso(-5 * DAY + 3400_000), seconds_present: 3400 },
];

/** Read-only replies on the live one, so the switch is visible in the UI. */
export const DEMO_CHAT_SETTINGS: Row[] = [
  { session_id: S_LIVE, enabled: true, posting_enabled: true, replies_enabled: false, cooldown_seconds: 10, updated_by: DUAL_ROLE_ID, updated_at: iso(-15 * 60_000) },
  { session_id: S_RECORDED, enabled: true, posting_enabled: false, replies_enabled: true, cooldown_seconds: 0, updated_by: DUAL_ROLE_ID, updated_at: iso(-5 * DAY) },
];

/** Including one hidden message, so moderation has something to render. */
export const DEMO_CHAT_MESSAGES: Row[] = [
  { id: "eeee0001-eeee-4eee-8eee-000000000001", session_id: S_LIVE, author_id: DUAL_ROLE_ID, body: "We are starting with the 15-marker structure. Shout if the pace is off.", reply_to: null, hidden_at: null, hidden_by: null, hidden_reason: null, created_at: iso(-19 * 60_000) },
  { id: "eeee0001-eeee-4eee-8eee-000000000002", session_id: S_LIVE, author_id: LEARNER_ID, body: "Could you show the intro-body-conclusion split again?", reply_to: null, hidden_at: null, hidden_by: null, hidden_reason: null, created_at: iso(-14 * 60_000) },
  { id: "eeee0001-eeee-4eee-8eee-000000000003", session_id: S_LIVE, author_id: DUAL_ROLE_ID, body: "Yes — 2 lines intro, 8 body, 2 conclusion for a 15-marker.", reply_to: "eeee0001-eeee-4eee-8eee-000000000002", hidden_at: null, hidden_by: null, hidden_reason: null, created_at: iso(-13 * 60_000) },
  // Hidden: the body must NOT reach an ordinary reader, and the gap must
  // still be visible — a message that silently vanishes gets asked about
  // again in the same room.
  { id: "eeee0001-eeee-4eee-8eee-000000000004", session_id: S_LIVE, author_id: LEARNER3_ID, body: "Join my telegram for free BPSC pdfs t.me/spamlink", reply_to: null, hidden_at: iso(-8 * 60_000), hidden_by: DUAL_ROLE_ID, hidden_reason: "Off-platform solicitation", created_at: iso(-9 * 60_000) },
  { id: "eeee0001-eeee-4eee-8eee-000000000005", session_id: S_LIVE, author_id: LEARNER2_ID, body: "Bihar geography ke liye kaun si book best hai?", reply_to: null, hidden_at: null, hidden_by: null, hidden_reason: null, created_at: iso(-4 * 60_000) },
];

/**
 * The pulse as it stands right now: two following, one lost.
 *
 * One row per person, replaced on each new signal — so this IS the current
 * state of the room, not a tally of everything ever tapped.
 */
export const DEMO_LIVE_PULSE: Row[] = [
  { session_id: S_LIVE, user_id: LEARNER_ID, signal: "following", updated_at: iso(-2 * 60_000) },
  { session_id: S_LIVE, user_id: LEARNER2_ID, signal: "too_fast", updated_at: iso(-1 * 60_000) },
  { session_id: S_LIVE, user_id: LEARNER3_ID, signal: "lost", updated_at: iso(-40_000) },
];

export const DEMO_RECORDINGS: Row[] = [
  // Paths are bucket-relative. LocalStorage already scopes every object to
  // the `session-materials` bucket, so persisting that bucket name here
  // would produce `session-materials/session-materials/...` signed URLs.
  { id: RECORDING_ID, session_id: S_RECORDED, storage_path: `${S_RECORDED}/recording.mp4`, duration_seconds: 18, available_until: iso(25 * DAY), created_at: iso(-5 * DAY), uploaded_by: DUAL_ROLE_ID, removal_requested_at: null, removal_reason: null, visible: true, captions_path: `${S_RECORDED}/captions-en.vtt` },
];

/** Two real WebVTT fixtures make subtitle switching walkable in mock mode. */
export const DEMO_RECORDING_CAPTION_TRACKS: Row[] = [
  {
    id: "ffff0002-ffff-4fff-8fff-000000000001",
    recording_id: RECORDING_ID,
    language_code: "en",
    label: "English",
    storage_path: `${S_RECORDED}/captions-en.vtt`,
    is_default: true,
    uploaded_by: DUAL_ROLE_ID,
    created_at: iso(-5 * DAY),
  },
  {
    id: "ffff0002-ffff-4fff-8fff-000000000002",
    recording_id: RECORDING_ID,
    language_code: "hi",
    label: "Hindi",
    storage_path: `${S_RECORDED}/captions-hi.vtt`,
    is_default: false,
    uploaded_by: DUAL_ROLE_ID,
    created_at: iso(-5 * DAY),
  },
];

/**
 * Milestones on the live session — two delivered, one outstanding.
 *
 * The outstanding one stays visible: that visibility is what makes a
 * dispute answerable later, even though it is unflattering mid-session.
 */
export const DEMO_LIVE_DELIVERABLES: Row[] = [
  // Delivered 15 minutes ago. Its dispute window is open, so tranche 1 is
  // held rather than released — the state the tranche timeline renders.
  { id: LIVE_DELIVERABLE_1, session_id: S_LIVE, label: "Answer structure walkthrough", sort_order: 1, tranche: 1, completed_at: iso(-15 * 60_000), completed_by: DUAL_ROLE_ID, created_at: T0 },
  // Delivered 4 minutes ago.
  { id: LIVE_DELIVERABLE_2, session_id: S_LIVE, label: "Two marked practice answers", sort_order: 2, tranche: 2, completed_at: iso(-4 * 60_000), completed_by: DUAL_ROLE_ID, created_at: T0 },
  // OUTSTANDING, and shown as such. Unflattering mid-session, and exactly
  // what makes a dispute answerable afterwards.
  { id: LIVE_DELIVERABLE_3, session_id: S_LIVE, label: "Written feedback within 48 hours", sort_order: 3, tranche: 3, completed_at: null, completed_by: null, created_at: T0 },
];

export const DEMO_RATINGS: Row[] = [
  { id: "99999999-9999-4999-8999-000000000001", session_id: S_COMPLETED, rater_id: LEARNER_ID, mentor_id: DUAL_ROLE_ID, stars: 5, review: "Cleared up exactly what I was getting wrong on answer structure.", created_at: iso(-9 * DAY), updated_at: iso(-9 * DAY) },
  { id: "99999999-9999-4999-8999-000000000002", session_id: S_COMPLETED, rater_id: LEARNER2_ID, mentor_id: DUAL_ROLE_ID, stars: 4, review: "Useful, would have liked more time on the second half.", created_at: iso(-9 * DAY), updated_at: iso(-9 * DAY) },
];

export const DEMO_WAITLIST: Row[] = [
  { id: "aaaaaaaa-aaaa-4aaa-8aaa-000000000001", session_id: S_FULL, user_id: LEARNER3_ID, status: "waiting", position: 1, offered_at: null, offer_expires_at: null, created_at: T0, updated_at: T0 },
  { id: "aaaaaaaa-aaaa-4aaa-8aaa-000000000002", session_id: S_FULL, user_id: MENTOR2_ID, status: "waiting", position: 2, offered_at: null, offer_expires_at: null, created_at: T0, updated_at: T0 },
];

export const DEMO_SCHEDULE_CHANGES: Row[] = [
  { id: "bbbbbbbb-bbbb-4bbb-8bbb-000000000001", session_id: S_CANCELLED, changed_by: DUAL_ROLE_ID, kind: "cancel", old_starts_at: iso(5 * DAY), new_starts_at: null, reason: "Family emergency", notice_hours: 144, late: false, created_at: iso(-1 * DAY) },
];

// ── Campaigns, one per lifecycle state ────────────────────────────────
const campaign = (o: Partial<Row> & { id: string; title: string }): Row => ({
  originator_id: LEARNER_ID, vertical_key: "bpsc", description: null,
  per_learner_paise: 100000, viability_paise: 300000, floor_learners: 3,
  status: "gathering_learners", mentor_id: null, mentor_outline: null,
  origin: "learner", created_at: T0, updated_at: T0, ...o,
});

export const DEMO_CAMPAIGNS: Row[] = [
  campaign({ id: C_GATHERING, title: "Forward Deployment Engineer interview prep", description: "Nobody is teaching this and four of us want it.", expires_at: iso(20 * DAY) }),
  campaign({ id: C_OPEN, title: "BPSC interview panel practice", status: "open_to_mentors", floor_learners: 2, viability_paise: 200000, expires_at: iso(14 * DAY) }),
  campaign({ id: C_ACCEPTED, title: "CUET crash revision", vertical_key: "cuet", status: "mentor_accepted", mentor_id: DUAL_ROLE_ID, mentor_outline: "1. Diagnostics 2. Weak-area drills 3. Full mock", floor_learners: 2, viability_paise: 200000, expires_at: iso(10 * DAY) }),
  // Expired with nothing charged — the promise the mechanic makes.
  campaign({ id: C_EXPIRED, title: "Expired: GATE study group", status: "expired", expires_at: iso(-3 * DAY) }),

  /**
   * ⚠️  THE MOAT, COMPLETED. The four campaigns above stop before the end:
   *     one is gathering, one is open, one has a partner who accepted, one
   *     expired. NONE of them had a SESSION behind it, so the shape the
   *     whole product is built around — a group forms, recruits a partner,
   *     and the class actually happens — existed nowhere in the data.
   *
   *     This one is finished: Priya gathered three people, Sanjay accepted,
   *     and S_LEARNER_LED is the class that came out of it, carrying this
   *     campaign_id back to its origin.
   */
  campaign({
    id: C_LEARNER_LED, title: "Bank PO — group we formed ourselves",
    description: "Four of us wanted this and went looking for a partner.",
    vertical_key: "bank_po", status: "mentor_accepted", mentor_id: MENTOR3_ID,
    created_by: LEARNER2_ID,
    mentor_outline: "1. Diagnostic set 2. Puzzle patterns 3. Timed sectional 4. Review",
    floor_learners: 3, viability_paise: 179700, expires_at: iso(9 * DAY),
  }),
];

export const DEMO_CAMPAIGN_MEMBERS: Row[] = [
  { campaign_id: C_GATHERING, user_id: LEARNER_ID, invited_by: null, invite_depth: 0, joined_at: T0 },
  { campaign_id: C_GATHERING, user_id: LEARNER2_ID, invited_by: LEARNER_ID, invite_depth: 1, joined_at: T0 },
  { campaign_id: C_OPEN, user_id: LEARNER_ID, invited_by: null, invite_depth: 0, joined_at: T0 },
  { campaign_id: C_OPEN, user_id: LEARNER3_ID, invited_by: LEARNER_ID, invite_depth: 1, joined_at: T0 },
  { campaign_id: C_ACCEPTED, user_id: LEARNER_ID, invited_by: null, invite_depth: 0, joined_at: T0 },
  { campaign_id: C_ACCEPTED, user_id: LEARNER2_ID, invited_by: LEARNER_ID, invite_depth: 1, joined_at: T0 },
  { campaign_id: C_EXPIRED, user_id: LEARNER_ID, invited_by: null, invite_depth: 0, joined_at: T0 },
  // Priya started it; the other two came in through her invite, which is
  // the invite-depth chain the moat actually depends on.
  { campaign_id: C_LEARNER_LED, user_id: LEARNER2_ID, invited_by: null, invite_depth: 0, joined_at: T0 },
  { campaign_id: C_LEARNER_LED, user_id: LEARNER_ID, invited_by: LEARNER2_ID, invite_depth: 1, joined_at: T0 },
  { campaign_id: C_LEARNER_LED, user_id: LEARNER3_ID, invited_by: LEARNER_ID, invite_depth: 2, joined_at: T0 },
];

export const DEMO_INVITES: Row[] = [
  { id: "cccccccc-cccc-4ccc-8ccc-000000000001", campaign_id: C_GATHERING, token: "demoinvitegathering0000000000001", inviter_id: LEARNER_ID, invitee_id: null, invitee_contact: null, status: "sent", depth: 1, expires_at: iso(14 * DAY), created_at: T0, updated_at: T0 },
  { id: "cccccccc-cccc-4ccc-8ccc-000000000002", campaign_id: C_GATHERING, token: "demoinviteaccepted00000000000002", inviter_id: LEARNER_ID, invitee_id: LEARNER2_ID, invitee_contact: null, status: "accepted", depth: 1, expires_at: iso(14 * DAY), created_at: T0, updated_at: T0 },
  { id: "cccccccc-cccc-4ccc-8ccc-000000000003", campaign_id: C_GATHERING, token: "demoinvitedeclined00000000000003", inviter_id: LEARNER_ID, invitee_id: LEARNER3_ID, invitee_contact: null, status: "declined", depth: 1, expires_at: iso(14 * DAY), created_at: T0, updated_at: T0 },
  { id: "cccccccc-cccc-4ccc-8ccc-000000000004", campaign_id: C_OPEN, token: "demoinviteexpired000000000000004", inviter_id: LEARNER_ID, invitee_id: null, invitee_contact: "friend@example.com", status: "expired", depth: 1, expires_at: iso(-2 * DAY), created_at: iso(-20 * DAY), updated_at: iso(-2 * DAY) },
];

// ── Verification, one per outcome ─────────────────────────────────────
export const DEMO_VERIFICATIONS: Row[] = [
  { id: V_APPROVED, user_id: DUAL_ROLE_ID, claimed_title: "BPSC 2024 Mains Qualifier", exam: "BPSC", stage: "Mains", vertical_key: "bpsc", service_status: "selected_not_joined", status: "approved", reviewer_id: ADMIN_ID, reviewer_note: "Result verified against the published list.", conduct_acknowledged_by: null, conduct_acknowledged_at: null, reviewed_at: iso(-30 * DAY), created_at: iso(-32 * DAY), updated_at: iso(-30 * DAY) },
  // Serving government: cannot be approved without an explicit ack.
  { id: V_PENDING, user_id: MENTOR2_ID, claimed_title: "CUET 2025 99.2 percentile", exam: "CUET", stage: "Final", vertical_key: "cuet", service_status: "serving", status: "pending", reviewer_id: null, reviewer_note: null, conduct_acknowledged_by: null, conduct_acknowledged_at: null, reviewed_at: null, created_at: iso(-2 * DAY), updated_at: iso(-2 * DAY) },
  { id: V_REJECTED, user_id: LEARNER3_ID, claimed_title: "BPSC 2023 Topper", exam: "BPSC", stage: "Mains", vertical_key: "bpsc", service_status: "private", status: "rejected", reviewer_id: ADMIN_ID, reviewer_note: "Result document unreadable, and 'Topper' is not supported by the evidence.", conduct_acknowledged_by: null, conduct_acknowledged_at: null, reviewed_at: iso(-5 * DAY), created_at: iso(-7 * DAY), updated_at: iso(-5 * DAY) },
];

export const DEMO_VERIFICATION_DOCS: Row[] = [
  { id: 1, submission_id: V_APPROVED, kind: "result", storage_path: `${DUAL_ROLE_ID}/demo-approved/result.pdf`, sha256: "a".repeat(64), uploaded_at: iso(-32 * DAY) },
  { id: 2, submission_id: V_APPROVED, kind: "government_id", storage_path: `${DUAL_ROLE_ID}/demo-approved/government_id.pdf`, sha256: "b".repeat(64), uploaded_at: iso(-32 * DAY) },
  { id: 3, submission_id: V_PENDING, kind: "result", storage_path: `${MENTOR2_ID}/demo-pending/result.pdf`, sha256: "c".repeat(64), uploaded_at: iso(-2 * DAY) },
  { id: 4, submission_id: V_PENDING, kind: "government_id", storage_path: `${MENTOR2_ID}/demo-pending/government_id.pdf`, sha256: "d".repeat(64), uploaded_at: iso(-2 * DAY) },
];

export const DEMO_PROFILE_LINKS: Row[] = [
  { id: "dddddddd-dddd-4ddd-8ddd-000000000001", user_id: DUAL_ROLE_ID, platform: "linkedin", url: "https://www.linkedin.com/in/anita-qualifier", hostname: "www.linkedin.com", status: "approved", reviewer_id: ADMIN_ID, reviewer_note: null, reviewed_at: iso(-20 * DAY), created_at: iso(-21 * DAY), updated_at: iso(-20 * DAY) },
  { id: "dddddddd-dddd-4ddd-8ddd-000000000002", user_id: DUAL_ROLE_ID, platform: "youtube", url: "https://youtube.com/@anitaqualifier", hostname: "youtube.com", status: "pending_review", reviewer_id: null, reviewer_note: null, reviewed_at: null, created_at: iso(-1 * DAY), updated_at: iso(-1 * DAY) },
];

// ═══════════════════════════════════════════════════════════════════════
//  PAYMENTS — one order per money state.
//
//  Every split satisfies platform_fee + mentor_amount = amount, which the
//  database also enforces. Fee is 0 while the platform is free to operate,
//  except one order that carries a 10% fee so the split arithmetic is
//  visible rather than theoretical.
// ═══════════════════════════════════════════════════════════════════════
const order = (o: Partial<Row> & { id: string; status: string }): Row => ({
  session_id: S_PAID_UPCOMING, campaign_id: null, learner_id: LEARNER_ID,
  mentor_id: DUAL_ROLE_ID, gateway_order_id: null, gateway: "mock",
  amount_paise: 99900, platform_fee_paise: 0, mentor_amount_paise: 99900,
  refunded_paise: 0, paid_at: null, released_at: null,
  created_at: T0, updated_at: T0, ...o,
});

export const DEMO_PAYMENT_ORDERS: Row[] = [
  // Escrow: the AGGREGATOR is holding this, not us.
  order({ id: O_PAID_HELD, status: "paid_held", gateway_order_id: "mock_order_held_0001", paid_at: iso(-1 * DAY) }),
  // Released after delivery, with a 10% platform fee so the split shows.
  order({ id: O_RELEASED, status: "released", session_id: S_COMPLETED, learner_id: LEARNER2_ID, gateway_order_id: "mock_order_rel_0002", amount_paise: 50000, platform_fee_paise: 5000, mentor_amount_paise: 45000, paid_at: iso(-11 * DAY), released_at: iso(-9 * DAY) }),
  // Fully refunded — cancelled session, money returned.
  order({ id: O_REFUNDED, status: "refunded", session_id: S_CANCELLED, gateway_order_id: "mock_order_ref_0003", amount_paise: 75000, mentor_amount_paise: 75000, refunded_paise: 75000, paid_at: iso(-6 * DAY) }),
  // Partially refunded — one milestone delivered, the rest returned.
  order({ id: O_PARTIAL, status: "partially_refunded", session_id: S_COMPLETED, learner_id: LEARNER3_ID, gateway_order_id: "mock_order_part_0004", amount_paise: 60000, mentor_amount_paise: 60000, refunded_paise: 20000, paid_at: iso(-11 * DAY) }),
  order({ id: O_FAILED, status: "failed", learner_id: LEARNER2_ID, gateway_order_id: "mock_order_fail_0005" }),
  order({ id: O_CANCELLED, status: "cancelled", learner_id: LEARNER3_ID, gateway_order_id: "mock_order_canc_0006" }),
  // Created but never attempted — a learner who opened checkout and left.
  // No gateway order id, because one is only issued at the attempt.
  order({ id: O_CREATED, status: "created", learner_id: MENTOR2_ID }),
  // Attempted: the gateway HAS an order and the learner paid, but the
  // webhook never reached us. Reconciliation is the only thing that finds
  // this, and without a fixture in this state the missed_webhook branch
  // has nothing to fire on.
  order({ id: O_ATTEMPTED, status: "attempted", learner_id: LEARNER3_ID, gateway_order_id: "mock_order_attempt_0007" }),
];

export const DEMO_PAYMENT_EVENTS: Row[] = [
  { id: 1, external_event_id: "evt_mock_captured_0001", order_id: O_PAID_HELD, gateway: "mock", event_type: "payment.captured", amount_paise: 99900, signature_valid: true, payload: { demo: true }, processed_at: iso(-1 * DAY), error: null, created_at: iso(-1 * DAY) },
  // The SAME event id again — proof the dedupe path has been exercised.
  { id: 2, external_event_id: "evt_mock_captured_0002", order_id: O_RELEASED, gateway: "mock", event_type: "payment.captured", amount_paise: 50000, signature_valid: true, payload: { demo: true }, processed_at: iso(-11 * DAY), error: null, created_at: iso(-11 * DAY) },
  { id: 3, external_event_id: "evt_mock_failed_0003", order_id: O_FAILED, gateway: "mock", event_type: "payment.failed", amount_paise: 99900, signature_valid: true, payload: { demo: true, reason: "card_declined" }, processed_at: iso(-4 * DAY), error: null, created_at: iso(-4 * DAY) },
  { id: 4, external_event_id: "evt_mock_refund_0004", order_id: O_REFUNDED, gateway: "mock", event_type: "refund.processed", amount_paise: 75000, signature_valid: true, payload: { demo: true }, processed_at: iso(-5 * DAY), error: null, created_at: iso(-5 * DAY) },
  // Rejected for a bad signature — recorded, never acted on.
  { id: 5, external_event_id: "evt_mock_badsig_0005", order_id: null, gateway: "mock", event_type: "payment.captured", amount_paise: 99900, signature_valid: false, payload: { demo: true }, processed_at: iso(-3 * DAY), error: "signature invalid", created_at: iso(-3 * DAY) },
];

export const DEMO_REFUNDS: Row[] = [
  { id: REFUND_FULL, order_id: O_REFUNDED, gateway_refund_id: "mock_rfnd_0001", amount_paise: 75000, reason: "Session cancelled by the mentor", status: "processed", requested_by: LEARNER_ID, created_at: iso(-5 * DAY), processed_at: iso(-5 * DAY) },
  { id: REFUND_PARTIAL, order_id: O_PARTIAL, gateway_refund_id: "mock_rfnd_0002", amount_paise: 20000, reason: "Third milestone not delivered", status: "processed", requested_by: LEARNER3_ID, created_at: iso(-8 * DAY), processed_at: iso(-8 * DAY) },
];

export const DEMO_PAYOUTS: Row[] = [
  // amount_paise is GROSS. net is what the aggregator actually sends.
  // order_id is what "already paid out" is counted against — per ORDER,
  // never per session, because a pooled session has one order per learner.
  { id: PAYOUT_PAID, mentor_id: DUAL_ROLE_ID, session_id: S_COMPLETED, order_id: O_RELEASED, gateway_payout_id: "mock_pout_0001", amount_paise: 45000, tranche: 1, status: "paid", failure_reason: null, created_at: iso(-9 * DAY), paid_at: iso(-8 * DAY), attempts: 1, max_attempts: 3, last_attempt_at: iso(-8 * DAY), next_retry_at: null, tds_paise: 0, net_paise: 45000, payout_method: "route" },
  { id: PAYOUT_PENDING, mentor_id: DUAL_ROLE_ID, session_id: S_COMPLETED, order_id: O_PARTIAL, gateway_payout_id: null, amount_paise: 40000, tranche: 2, status: "pending", failure_reason: null, created_at: iso(-1 * DAY), paid_at: null, attempts: 0, max_attempts: 3, last_attempt_at: null, next_retry_at: null, tds_paise: 0, net_paise: 40000, payout_method: "route" },
  // Failed twice and scheduled for a third attempt. THE AMOUNT IS STILL
  // ATTRIBUTABLE TO THE MENTOR — a failed payout is not a lost payout.
  { id: PAYOUT_FAILED, mentor_id: MENTOR2_ID, session_id: S_COMPLETED, order_id: O_CREATED, gateway_payout_id: null, amount_paise: 25000, tranche: 1, status: "failed", failure_reason: "Beneficiary account closed at the bank", created_at: iso(-4 * DAY), paid_at: null, attempts: 2, max_attempts: 3, last_attempt_at: iso(-6 * 3600_000), next_retry_at: iso(1 * 3600_000), tds_paise: 0, net_paise: 25000, payout_method: "route" },
];

export const DEMO_PAYOUT_ACCOUNTS: Row[] = [
  // An OPAQUE gateway reference. Never an account number, never a PAN.
  // Anita's payouts are HELD: there is an open recovery case against her
  // from the chargeback that arrived after release.
  { user_id: DUAL_ROLE_ID, gateway_account_ref: "acc_mock_anita_linked", gateway: "mock", kyc_status: "verified", kyc_note: null, created_at: T0, updated_at: T0, payouts_held: true, hold_reason: "open recovery case" },
  { user_id: MENTOR2_ID, gateway_account_ref: "acc_mock_vikram_linked", gateway: "mock", kyc_status: "pending", kyc_note: "Awaiting gateway verification", created_at: T0, updated_at: T0, payouts_held: false, hold_reason: null },
  // Cleared and unheld. A split release checks KYC PER MENTOR, so without
  // this Sanjay's share would refuse `KYC_REQUIRED` and the co-teaching
  // payout would be unreachable even once the invitation is accepted.
  { user_id: MENTOR3_ID, gateway_account_ref: "acc_mock_sanjay_linked", gateway: "mock", kyc_status: "verified", kyc_note: null, created_at: T0, updated_at: T0, payouts_held: false, hold_reason: null },
];

export const DEMO_INVOICE_SERIES: Row[] = [{ financial_year: FY, last_number: 3 }];

/**
 * Tax-INCLUSIVE decomposition, exactly as `issue_invoice` does it: the
 * taxable value is the floor, and the remainder is the tax, so the two
 * always add back to the amount actually charged.
 *
 * Computed here rather than written as three magic numbers per row, so a
 * change to the placeholder rate cannot leave the fixtures disagreeing
 * with the function that produced them.
 */
const GST_BPS = 1800;  // mirrors the placeholder in tax_rates; see 021
const taxed = (amountPaise: number, bps = GST_BPS) => {
  const taxable = Math.floor((amountPaise * 10000) / (10000 + bps));
  return { taxable_value_paise: taxable, tax_rate_bps: bps, tax_amount_paise: amountPaise - taxable };
};

export const DEMO_INVOICES: Row[] = [
  { id: INVOICE_HELD, order_id: O_PAID_HELD, financial_year: FY, number: 1, invoice_number: `MP/${FY}/000001`, learner_id: LEARNER_ID, amount_paise: 99900, platform_fee_paise: 0, issued_at: iso(-1 * DAY), ...taxed(99900), sac_code: "999293", gstin: null },
  { id: INVOICE_REFUNDED, order_id: O_REFUNDED, financial_year: FY, number: 2, invoice_number: `MP/${FY}/000002`, learner_id: LEARNER_ID, amount_paise: 75000, platform_fee_paise: 0, issued_at: iso(-6 * DAY), ...taxed(75000), sac_code: "999293", gstin: null },
  { id: INVOICE_PARTIAL, order_id: O_PARTIAL, financial_year: FY, number: 3, invoice_number: `MP/${FY}/000003`, learner_id: LEARNER3_ID, amount_paise: 60000, platform_fee_paise: 0, issued_at: iso(-11 * DAY), ...taxed(60000), sac_code: "999293", gstin: null },
];

export const DEMO_CREDIT_NOTES: Row[] = [
  { id: "ffffffff-ffff-4fff-8fff-000000000001", invoice_id: INVOICE_REFUNDED, refund_id: REFUND_FULL, financial_year: FY, number: 1, note_number: `MP/CN/${FY}/000001`, amount_paise: 75000, reason: "Session cancelled by the mentor", issued_at: iso(-5 * DAY), ...taxed(75000) },
  // Partial refund: the tax reversal is PROPORTIONAL to the ₹200 returned,
  // not the whole ₹600 invoice.
  { id: "ffffffff-ffff-4fff-8fff-000000000002", invoice_id: INVOICE_PARTIAL, refund_id: REFUND_PARTIAL, financial_year: FY, number: 2, note_number: `MP/CN/${FY}/000002`, amount_paise: 20000, reason: "Third milestone not delivered", issued_at: iso(-8 * DAY), ...taxed(20000) },
];

// ── Safety and consent ────────────────────────────────────────────────
export const DEMO_SAFETY_REPORTS: Row[] = [
  { id: REPORT_OPEN, reporter_id: LEARNER_ID, reported_id: MENTOR2_ID, session_id: null, category: "misrepresentation", detail: "Their claimed title does not match what the result document shows.", status: "open", resolved_by: null, resolution: null, resolved_at: null, created_at: iso(-1 * DAY), updated_at: iso(-1 * DAY) },
  { id: REPORT_UPHELD, reporter_id: LEARNER2_ID, reported_id: LEARNER3_ID, session_id: S_COMPLETED, category: "off_platform_payment", detail: "Asked me to pay by UPI directly instead of through the platform.", status: "upheld", resolved_by: ADMIN_ID, resolution: "Confirmed from the chat log. Warned.", resolved_at: iso(-3 * DAY), created_at: iso(-4 * DAY), updated_at: iso(-3 * DAY) },
];

export const DEMO_BLOCKS: Row[] = [
  { blocker_id: LEARNER3_ID, blocked_id: MENTOR2_ID, reason: "Uncomfortable in a previous session", created_at: iso(-2 * DAY) },
];

export const DEMO_POLICY_VERSIONS: Row[] = [
  { id: POLICY_VERSION, kind: "privacy", version: "2026-08-01", summary: "We collect your name, email, phone and learning interests to run sessions. Mentors additionally upload identity and credential documents, which are stored privately, read only by a reviewer, and deleted after the retention period. We never store bank account numbers, PAN or passwords. You can export or delete your data at any time.", effective_at: T0, created_at: T0 },
];

export const DEMO_POLICY_ACCEPTANCES: Row[] = [
  { id: "12121212-1212-4121-8121-000000000001", user_id: LEARNER_ID, policy_kind: "privacy", version: "2026-08-01", accepted_at: T0 },
  { id: "12121212-1212-4121-8121-000000000002", user_id: DUAL_ROLE_ID, policy_kind: "privacy", version: "2026-08-01", accepted_at: T0 },
];

export const DEMO_DELIVERABLES: Row[] = [
  // Tranche 1: delivered and long past its dispute window — auto-released.
  { id: DELIVERABLE_1, session_id: S_COMPLETED, label: "30-day revision plan", sort_order: 0, created_at: T0, tranche: 1, completed_at: iso(-9 * DAY), completed_by: DUAL_ROLE_ID },
  // Tranche 2: delivered recently and now disputed. The window is still open.
  { id: DELIVERABLE_2, session_id: S_COMPLETED, label: "Error-log template", sort_order: 1, created_at: T0, tranche: 2, completed_at: iso(-1 * DAY), completed_by: DUAL_ROLE_ID },
  // Declared and never delivered — visible in a dispute, which is the point.
  { id: DELIVERABLE_3, session_id: S_COMPLETED, label: "Annotated model answer", sort_order: 2, created_at: T0, tranche: 3, completed_at: null, completed_by: null },

  /**
   * ⚠️  FIVE PARTS, NONE DELIVERED — BECAUSE THE CLASS HAS NOT STARTED.
   *
   *     This fixture used to mark Parts 1-3 delivered at -6, -4 and -2 days
   *     on a class scheduled at +2 days. An outside reviewer read the page
   *     as it was: "not started yet", every part "still to come", and three
   *     parts "Marked delivered" — teaching that had not happened, on the
   *     table that drives payout tranches and `compute_refund`'s pro-rata
   *     branch. The seed clock shifts uniformly, so it preserved the
   *     contradiction rather than causing it: it was authored here.
   *
   *     Migration 255 now refuses exactly this state in Postgres (a trigger
   *     on session_deliverables) and in the mock (`deliveryGuards.ts`): a
   *     part is delivered only after its class has begun AND its partner
   *     has been in the live room since. A fixture the product cannot
   *     produce is a fixture that lies.
   *
   *     The partial states this was meant to exercise are still here, and
   *     legal: S_COMPLETED is 2 of 3 delivered after it ran, and S_LIVE is
   *     2 of 3 delivered while it runs, with its partner in the room.
   */
  //
  // 258. Each milestone now NAMES its part (CH_SSC_n, matched by order), so
  // Part 3's milestone can be marked only once Part 3 itself has begun —
  // not merely once Part 1 has.
  { id: M_SSC_1, session_id: S_SSC_MILESTONES, label: "Part 1 — number system and simplification", sort_order: 0, created_at: T0, tranche: 1, completed_at: null, completed_by: null, chapter_id: CH_SSC_1 },
  { id: M_SSC_2, session_id: S_SSC_MILESTONES, label: "Part 2 — percentages, profit and loss", sort_order: 1, created_at: T0, tranche: 2, completed_at: null, completed_by: null, chapter_id: CH_SSC_2 },
  { id: M_SSC_3, session_id: S_SSC_MILESTONES, label: "Part 3 — time, speed and work", sort_order: 2, created_at: T0, tranche: 3, completed_at: null, completed_by: null, chapter_id: CH_SSC_3 },
  { id: M_SSC_4, session_id: S_SSC_MILESTONES, label: "Part 4 — algebra and mensuration", sort_order: 3, created_at: T0, tranche: 4, completed_at: null, completed_by: null, chapter_id: CH_SSC_4 },
  { id: M_SSC_5, session_id: S_SSC_MILESTONES, label: "Part 5 — full-length timed mock", sort_order: 4, created_at: T0, tranche: 5, completed_at: null, completed_by: null, chapter_id: CH_SSC_5 },
];

// ═══════════════════════════════════════════════════════════════════════
//  DISPUTES, CHARGEBACKS, RECOVERY (migration 020)
// ═══════════════════════════════════════════════════════════════════════

// Two learners paid for S_COMPLETED (O_RELEASED and O_PARTIAL), so a
// simple majority is one vote. The snapshot is stored on the row rather
// than recounted, which is why paid_learners is explicit here.
export const DEMO_DISPUTES: Row[] = [
  // Open: majority reached, tranche 2 held. Tranche 1 is NOT clawed back —
  // that is the rule this fixture exists to make visible.
  { id: D_OPEN, session_id: S_COMPLETED, tranche: 2, deliverable_id: DELIVERABLE_2, status: "open", paid_learners: 2, votes: 1, opened_at: iso(-12 * 3600_000), resolved_by: null, resolution: null, resolved_at: null, created_at: iso(-12 * 3600_000), updated_at: iso(-12 * 3600_000) },
  // Gathering: one learner has complained about a different session and
  // nobody has joined them. Nothing is held.
  { id: D_GATHERING, session_id: S_PAID_UPCOMING, tranche: 1, deliverable_id: null, status: "gathering", paid_learners: 3, votes: 1, opened_at: null, resolved_by: null, resolution: null, resolved_at: null, created_at: iso(-3 * 3600_000), updated_at: iso(-3 * 3600_000) },
  // Resolved for the mentor: the work was delivered and the tranche paid.
  { id: D_UPHELD, session_id: S_NO_SHOW, tranche: 1, deliverable_id: null, status: "upheld_mentor", paid_learners: 1, votes: 1, opened_at: iso(-6 * DAY), resolved_by: ADMIN_ID, resolution: "Recording and attendance both show the session ran in full.", resolved_at: iso(-5 * DAY), created_at: iso(-6 * DAY), updated_at: iso(-5 * DAY) },
];

export const DEMO_DISPUTE_VOTES: Row[] = [
  { dispute_id: D_OPEN, user_id: LEARNER3_ID, reason: "The error-log template was never shared after the session.", created_at: iso(-12 * 3600_000) },
  { dispute_id: D_GATHERING, user_id: LEARNER2_ID, reason: "Start time moved twice and the material list changed.", created_at: iso(-3 * 3600_000) },
  { dispute_id: D_UPHELD, user_id: LEARNER_ID, reason: "I could not join and I want the fee back for that reason.", created_at: iso(-6 * DAY) },
];

export const DEMO_CHARGEBACKS: Row[] = [
  // The cheap case: nothing had been released, so the seat is freed and
  // no money is chased.
  { id: CB_BEFORE_RELEASE, order_id: O_PAID_HELD, gateway_chargeback_id: "mock_cb_0001", amount_paise: 99900, reason: "Cardholder does not recognise the transaction", status: "representing", after_release: false, evidence: { session_id: S_PAID_UPCOMING, session_status: "scheduled", learner_attended: false, attendance_count: 0, materials_delivered: 0, deliverables_declared: 0, deliverables_completed: 0 }, evidence_submitted_at: iso(-1 * DAY), received_at: iso(-2 * DAY), resolved_at: null, updated_at: iso(-1 * DAY) },
  // The expensive case: the mentor was already paid. This is what opens a
  // recovery case and holds their payouts.
  { id: CB_AFTER_RELEASE, order_id: O_RELEASED, gateway_chargeback_id: "mock_cb_0002", amount_paise: 50000, reason: "Services not rendered as described", status: "received", after_release: true, evidence: { session_id: S_COMPLETED, session_status: "completed", learner_attended: true, attendance_count: 2, materials_delivered: 1, deliverables_declared: 3, deliverables_completed: 2 }, evidence_submitted_at: null, received_at: iso(-6 * 3600_000), resolved_at: null, updated_at: iso(-6 * 3600_000) },
];

export const DEMO_RECOVERY_CASES: Row[] = [
  { id: RECOVERY_OPEN, mentor_id: DUAL_ROLE_ID, chargeback_id: CB_AFTER_RELEASE, amount_paise: 50000, status: "open", exposure_paise: 50000, note: "chargeback after release: Services not rendered as described", resolved_by: null, resolved_at: null, created_at: iso(-6 * 3600_000), updated_at: iso(-6 * 3600_000) },
];

// ═══════════════════════════════════════════════════════════════════════
//  TAX AND RECONCILIATION (migration 021)
// ═══════════════════════════════════════════════════════════════════════

// One deduction, so a mentor statement has something real to render.
// Gross and TDS are recorded separately from the net actually sent.
export const DEMO_TDS_LEDGER: Row[] = [
  { id: "dddddddd-dddd-4ddd-8ddd-000000000001", mentor_id: DUAL_ROLE_ID, payout_id: PAYOUT_PAID, financial_year: FY, gross_paise: 45000, tds_paise: 0, section: "194J", rate_bps: 1000, cumulative_gross_paise: 45000, created_at: iso(-9 * DAY) },
];

export const DEMO_RECON_RUNS: Row[] = [
  { id: RECON_CLEAN, run_date: new Date(now - 2 * DAY).toISOString().slice(0, 10), gateway: "mock", compared: 7, matched: 7, discrepancies: 0, status: "clean", error: null, started_at: iso(-2 * DAY), finished_at: iso(-2 * DAY + 4000) },
  { id: RECON_DIRTY, run_date: new Date(now - 1 * DAY).toISOString().slice(0, 10), gateway: "mock", compared: 7, matched: 4, discrepancies: 3, status: "discrepancies_found", error: null, started_at: iso(-1 * DAY), finished_at: iso(-1 * DAY + 5000) },
];

// One of each discrepancy class the job can raise, so the admin queue is
// never empty on a fresh install and every branch has a fixture.
export const DEMO_RECON_DISCREPANCIES: Row[] = [
  { id: "ccccccc2-cccc-4ccc-8ccc-000000000001", run_id: RECON_DIRTY, order_id: O_CREATED, gateway_order_id: "mock_order_missed_0008", kind: "missed_webhook", our_state: "created", their_state: "captured", our_amount_paise: 99900, their_amount_paise: 99900, status: "open", resolved_by: null, resolution: null, resolved_at: null, escalated_at: null, created_at: iso(-1 * DAY) },
  { id: "ccccccc2-cccc-4ccc-8ccc-000000000002", run_id: RECON_DIRTY, order_id: O_PARTIAL, gateway_order_id: "mock_order_part_0004", kind: "unrecorded_refund", our_state: "partially_refunded", their_state: "refunded", our_amount_paise: 60000, their_amount_paise: 60000, status: "open", resolved_by: null, resolution: null, resolved_at: null, escalated_at: null, created_at: iso(-1 * DAY) },
  // Older than 48 hours and therefore escalated — the state that should be
  // impossible to ignore.
  { id: "ccccccc2-cccc-4ccc-8ccc-000000000003", run_id: RECON_DIRTY, order_id: O_PAID_HELD, gateway_order_id: "mock_order_held_0001", kind: "amount_mismatch", our_state: "paid_held", their_state: "captured", our_amount_paise: 99900, their_amount_paise: 99000, status: "escalated", resolved_by: null, resolution: null, resolved_at: null, escalated_at: iso(-6 * 3600_000), created_at: iso(-3 * DAY) },
];

// ═══════════════════════════════════════════════════════════════════════
//  CREDENTIALS AND TOPICS (migration 026)
// ═══════════════════════════════════════════════════════════════════════

// Anita holds TWO credentials — the case the single-domain model could
// not express, and the whole reason G1 exists. She can publish in both
// bpsc and cuet; nobody else can publish in either.
export const DEMO_CREDENTIALS: Row[] = [
  { id: "0c0c0c0c-0c0c-4c0c-8c0c-000000000001", user_id: DUAL_ROLE_ID, domain: "bpsc",
    verified_title: "BPSC 2024 Mains Qualifier", evidence_class: "document",
    submission_id: V_APPROVED, approved_by: ADMIN_ID,
    approved_at: iso(-30 * DAY), created_at: iso(-30 * DAY) },
  { id: "0c0c0c0c-0c0c-4c0c-8c0c-000000000002", user_id: DUAL_ROLE_ID, domain: "cuet",
    verified_title: "CUET 2023 — 99.2 percentile, English",
    evidence_class: "document", submission_id: null, approved_by: ADMIN_ID,
    approved_at: iso(-12 * DAY), created_at: iso(-12 * DAY) },
  // Sanjay, BPSC — the same track as Anita's credential above, which is the
  // condition `add_co_mentor` enforces.
  { id: "0c0c0c0c-0c0c-4c0c-8c0c-000000000003", user_id: MENTOR3_ID, domain: "bpsc",
    verified_title: "BPSC 2023 Mains Qualifier", evidence_class: "document",
    submission_id: null, approved_by: ADMIN_ID,
    approved_at: iso(-40 * DAY), created_at: iso(-40 * DAY) },
];

export const DEMO_MENTOR_TOPICS: Row[] = [
  { user_id: DUAL_ROLE_ID, topic_slug: "answer-writing", created_at: T0 },
  { user_id: DUAL_ROLE_ID, topic_slug: "essay-structure", created_at: T0 },
  { user_id: DUAL_ROLE_ID, topic_slug: "time-management", created_at: T0 },
];

// A learner's topics are NOT public — what someone is struggling with is
// not a shopfront. Sunil's include one that has no exam track at all,
// which is the point of topics existing.
export const DEMO_LEARNER_TOPICS: Row[] = [
  { user_id: LEARNER_ID, topic_slug: "answer-writing", created_at: T0 },
  { user_id: LEARNER_ID, topic_slug: "current-affairs", created_at: T0 },
  { user_id: LEARNER3_ID, topic_slug: "exam-anxiety", created_at: T0 },
  { user_id: LEARNER2_ID, topic_slug: "interview-preparation", created_at: T0 },
];

export const DEMO_SESSION_TOPICS: Row[] = [
  { session_id: S_COMPLETED, topic_slug: "answer-writing", created_at: T0 },
  { session_id: S_PAID_UPCOMING, topic_slug: "answer-writing", created_at: T0 },
  { session_id: S_PAID_UPCOMING, topic_slug: "time-management", created_at: T0 },
];

// Two topics nobody seeded: created by a learner typing them. Proof that
// the free-text half works without an admin in the loop.
export const DEMO_TOPICS: Row[] = [
  { slug: "exam-anxiety", label: "Exam anxiety", created_by: LEARNER3_ID,
    usage_count: 0, status: "active", merged_into: null, created_at: iso(-5 * DAY) },
  { slug: "pointers-in-c", label: "Pointers in C", created_by: MENTOR2_ID,
    usage_count: 0, status: "active", merged_into: null, created_at: iso(-2 * DAY) },
];

export const DEMO_DELETION_REQUESTS: Row[] = [
  { id: "dddddddd-dddd-4ddd-8ddd-000000000009", user_id: LEARNER3_ID, requested_at: iso(-2 * DAY), completed_at: null, outcome: null },
];

export const DEMO_MATERIALS: Row[] = [
  { id: "14141414-1414-4141-8141-000000000001", session_id: S_COMPLETED, deliverable_id: "13131313-1313-4131-8131-000000000001", title: "30-day revision plan.pdf", storage_path: `${S_COMPLETED}/materials/plan.pdf`, content_type: "application/pdf", size_bytes: 184320, uploaded_by: DUAL_ROLE_ID, created_at: iso(-9 * DAY) },
];

// ── Institutions and cohorts (037) ────────────────────────────────────
//
// One coaching centre, run by the dual-role persona (she is a verified
// mentor, so her BPSC class can be attached to her own cohort). Two
// learners: one who has ACCEPTED and one still INVITED, because the
// invited-vs-active distinction is the rule most likely to regress — a peer
// must not see somebody who has not answered.
//
// Deliberately UNVERIFIED: that is the state a real institution starts in,
// and the demo should show the honest case rather than the flattering one.

const INSTITUTION_DEMO = "aaaa0037-aaaa-4aaa-8aaa-000000000001";
const COHORT_DEMO = "bbbb0037-bbbb-4bbb-8bbb-000000000001";

export const DEMO_INSTITUTIONS: Row[] = [
  {
    id: INSTITUTION_DEMO, name: "Patna Prep Centre", kind: "coaching_centre",
    city: "Patna", state: "Bihar", contact_email: "office@patnaprep.example",
    verified_at: null, verified_by: null,
    created_by: DUAL_ROLE_ID, created_at: iso(-20 * DAY), updated_at: iso(-20 * DAY),
  },
];

export const DEMO_INSTITUTION_ADMINS: Row[] = [
  {
    institution_id: INSTITUTION_DEMO, user_id: DUAL_ROLE_ID, admin_role: "owner",
    granted_by: DUAL_ROLE_ID, created_at: iso(-20 * DAY),
  },
];

export const DEMO_COHORTS: Row[] = [
  {
    id: COHORT_DEMO, institution_id: INSTITUTION_DEMO,
    name: "2026 BPSC evening batch",
    description: "Weekday evenings, mains-focused. Attendance is tracked per class.",
    vertical_key: "bpsc",
    starts_on: "2026-08-01", ends_on: "2026-12-20", status: "active",
    created_by: DUAL_ROLE_ID, created_at: iso(-20 * DAY), updated_at: iso(-20 * DAY),
  },
];

export const DEMO_COHORT_MEMBERS: Row[] = [
  // The mentor is on her own cohort as a mentor, which is what lets her
  // class be attached to it.
  { cohort_id: COHORT_DEMO, user_id: DUAL_ROLE_ID, member_role: "mentor", status: "active", invited_by: DUAL_ROLE_ID, invited_at: iso(-20 * DAY), joined_at: iso(-20 * DAY) },
  { cohort_id: COHORT_DEMO, user_id: LEARNER_ID, member_role: "learner", status: "active", invited_by: DUAL_ROLE_ID, invited_at: iso(-19 * DAY), joined_at: iso(-18 * DAY) },
  // ⚠️  Invited and unanswered. Visible to the administrator and to Priya
  //     herself, and to NOBODY else on the roster.
  { cohort_id: COHORT_DEMO, user_id: LEARNER2_ID, member_role: "learner", status: "invited", invited_by: DUAL_ROLE_ID, invited_at: iso(-2 * DAY), joined_at: null },
];

export const DEMO_COHORT_SESSIONS: Row[] = [
  {
    cohort_id: COHORT_DEMO, session_id: S_PAID_UPCOMING,
    attached_by: DUAL_ROLE_ID, attached_at: iso(-17 * DAY),
  },
];

// ── Durgapur Institute of Technology (a college, not a coaching centre) ──
//
// Patna Prep Centre covers the small case: one owner, one batch,
// unverified. Three things it cannot show, all of them built:
//
//   · a VERIFIED institution, which is what a real college becomes
//   · a college with TWO batches — the only way to see that a coordinator
//     runs their own and not everybody's (154). With one batch, "scoped to
//     your batch" and "runs everything" look identical.
//   · staff who are not the owner
//
// ⚠️  AND IT CLOSES THE GAP THAT HID A REAL BUG. Every seeded partner was
//     an exam qualifier, so career advisory — a workplace product — had
//     nobody in the demo who could deliver it. It was only ever seen
//     offered by people who could not, which is very likely why nobody
//     noticed it was being offered to exam coaches at all. Neha is
//     verified in `fde` (Full-stack development, category `tech`), so the
//     feature finally has a legitimate partner to demonstrate it.

export const DEMO_DURGAPUR_INSTITUTIONS: Row[] = [
  {
    id: INSTITUTION_DURGAPUR, name: "Durgapur Institute of Technology", kind: "college",
    city: "Durgapur", state: "West Bengal", contact_email: "placements@durgapurtech.example",
    // Verified, unlike Patna — the two together cover both states.
    verified_at: iso(-25 * DAY), verified_by: ADMIN_ID,
    created_by: COLLEGE_OWNER_ID, created_at: iso(-40 * DAY), updated_at: iso(-25 * DAY),
  },
];

export const DEMO_DURGAPUR_INSTITUTION_ADMINS: Row[] = [
  {
    institution_id: INSTITUTION_DURGAPUR, user_id: COLLEGE_OWNER_ID, admin_role: "owner",
    granted_by: COLLEGE_OWNER_ID, created_at: iso(-40 * DAY),
  },
  // Staff, NOT owner. She administers one batch and must not reach the
  // other — the whole point of 154, and unobservable with a single cohort.
  {
    institution_id: INSTITUTION_DURGAPUR, user_id: COORDINATOR_ID, admin_role: "staff",
    granted_by: COLLEGE_OWNER_ID, created_at: iso(-30 * DAY),
  },
];

export const DEMO_DURGAPUR_COHORTS: Row[] = [
  {
    id: COHORT_DURGAPUR_FDE, institution_id: INSTITUTION_DURGAPUR,
    name: "2026 placement batch — full-stack",
    description: "Final-year students preparing for campus placements. Mock interviews and portfolio review.",
    vertical_key: "fde",
    starts_on: "2026-07-15", ends_on: "2027-03-31", status: "active",
    created_by: COLLEGE_OWNER_ID, created_at: iso(-38 * DAY), updated_at: iso(-38 * DAY),
  },
  {
    id: COHORT_DURGAPUR_CUET, institution_id: INSTITUTION_DURGAPUR,
    name: "2026 CUET morning batch",
    description: "First-year entrance coaching, weekday mornings.",
    vertical_key: "cuet",
    starts_on: "2026-06-01", ends_on: "2026-11-30", status: "active",
    created_by: COLLEGE_OWNER_ID, created_at: iso(-36 * DAY), updated_at: iso(-36 * DAY),
  },
];

// Farida runs the placement batch ONLY. Open the CUET batch as her and the
// edit controls are absent; the server refuses too. The owner needs no row
// here — an owner administers every cohort of their institution.
export const DEMO_DURGAPUR_COHORT_ADMINS: Row[] = [
  {
    cohort_id: COHORT_DURGAPUR_FDE, user_id: COORDINATOR_ID,
    assigned_by: COLLEGE_OWNER_ID, created_at: iso(-30 * DAY),
  },
];

export const DEMO_DURGAPUR_COHORT_MEMBERS: Row[] = [
  // The FDE partner on the placement batch, which is what would let one of
  // her classes be attached to it.
  { cohort_id: COHORT_DURGAPUR_FDE, user_id: MENTOR4_ID, member_role: "mentor", status: "active", invited_by: COLLEGE_OWNER_ID, invited_at: iso(-30 * DAY), joined_at: iso(-29 * DAY) },
  { cohort_id: COHORT_DURGAPUR_FDE, user_id: LEARNER4_ID, member_role: "learner", status: "active", invited_by: COORDINATOR_ID, invited_at: iso(-28 * DAY), joined_at: iso(-27 * DAY) },
  // An existing learner on a second institution's roster: one person can be
  // on more than one, and neither roster reveals the other.
  { cohort_id: COHORT_DURGAPUR_FDE, user_id: LEARNER3_ID, member_role: "learner", status: "invited", invited_by: COORDINATOR_ID, invited_at: iso(-3 * DAY), joined_at: null },
  { cohort_id: COHORT_DURGAPUR_CUET, user_id: LEARNER4_ID, member_role: "learner", status: "active", invited_by: COLLEGE_OWNER_ID, invited_at: iso(-26 * DAY), joined_at: iso(-26 * DAY) },
];

export const DEMO_DURGAPUR_PROFILES: Row[] = [
  { id: COLLEGE_OWNER_ID, username: "ritwik", full_name: "Ritwik Bose", email: "ritwik@mock.local", phone: "+919000000009", phone_verified: true, preferred_language: "en", timezone: "Asia/Kolkata", active_role: "learner", is_internal: false, created_at: T0, updated_at: T0 },
  { id: COORDINATOR_ID, username: "farida", full_name: "Farida Khatun", email: "farida@mock.local", phone: "+919000000010", phone_verified: true, preferred_language: "en", timezone: "Asia/Kolkata", active_role: "learner", is_internal: false, created_at: T0, updated_at: T0 },
  { id: MENTOR4_ID, username: "neha", full_name: "Neha Sharma", email: "neha@mock.local", phone: "+919000000011", phone_verified: true, preferred_language: "en", timezone: "Asia/Kolkata", active_role: "mentor", is_internal: false, created_at: T0, updated_at: T0 },
  { id: LEARNER4_ID, username: "arjun", full_name: "Arjun Das", email: "arjun@mock.local", phone: "+919000000012", phone_verified: true, preferred_language: "en", timezone: "Asia/Kolkata", active_role: "learner", is_internal: false, created_at: T0, updated_at: T0 },
];

export const DEMO_DURGAPUR_MEMBERSHIPS: Row[] = [
  { user_id: COLLEGE_OWNER_ID, role: "learner", status: "active", onboarded_at: T0, granted_by: null, status_reason: null, created_at: T0, updated_at: T0 },
  { user_id: COORDINATOR_ID, role: "learner", status: "active", onboarded_at: T0, granted_by: null, status_reason: null, created_at: T0, updated_at: T0 },
  { user_id: LEARNER4_ID, role: "learner", status: "active", onboarded_at: T0, granted_by: null, status_reason: null, created_at: T0, updated_at: T0 },
  { user_id: MENTOR4_ID, role: "learner", status: "active", onboarded_at: T0, granted_by: null, status_reason: null, created_at: T0, updated_at: T0 },
  { user_id: MENTOR4_ID, role: "mentor", status: "active", onboarded_at: T0, granted_by: null, status_reason: null, created_at: T0, updated_at: T0 },
];

export const DEMO_DURGAPUR_MENTOR_PROFILES: Row[] = [
  { user_id: MENTOR4_ID, verified_title: "Senior engineer, 6 years full-stack", display_title: "Senior engineer, 6 years full-stack", domain: "fde", bio: "Placement prep, mock interviews and portfolio review for final-year students.", demo_path: null, service_status: "serving", payout_account_ref: "acc_mock_neha", kyc_status: "verified", rating_avg: null, rating_count: 0, sessions_completed: 0, learners_taught: 0, abandonment_flags: 0, late_reschedule_count: 0, created_at: T0, updated_at: T0 },
];

export const DEMO_DURGAPUR_CREDENTIALS: Row[] = [
  // `fde` is category `tech`, which is what makes career advisory
  // applicable to her and not to any exam qualifier in this dataset.
  { id: "0c0c0c0c-0c0c-4c0c-8c0c-000000000004", user_id: MENTOR4_ID, domain: "fde",
    verified_title: "Senior engineer, 6 years full-stack", evidence_class: "document",
    submission_id: null, approved_by: ADMIN_ID,
    approved_at: iso(-35 * DAY), created_at: iso(-35 * DAY) },
];

export { ADMIN_STAFF_DOMAIN };
