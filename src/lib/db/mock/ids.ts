/**
 * Deterministic identifiers for the offline dataset.
 *
 * Fixed rather than generated so a demo, a screenshot and a test all refer
 * to the same rows — and so a bug report can quote an id that means
 * something to whoever reads it.
 *
 * Separate from store.ts to keep the seed data importable without a cycle.
 */

// ── People ────────────────────────────────────────────────────────────
export const LEARNER_ID    = "00000000-0000-0000-0000-000000000001"; // Ravi, learner only
export const DUAL_ROLE_ID  = "00000000-0000-0000-0000-000000000002"; // Anita, learner + verified mentor
export const ADMIN_ID      = "00000000-0000-0000-0000-000000000003"; // Staff admin
export const LEARNER2_ID   = "00000000-0000-0000-0000-000000000004"; // Priya, second learner
export const MENTOR2_ID    = "00000000-0000-0000-0000-000000000005"; // Vikram, verification pending
export const LEARNER3_ID   = "00000000-0000-0000-0000-000000000006"; // Sunil, waitlist + block cases

/**
 * Meera — registered seconds ago and NOTHING ELSE.
 *
 * ⚠️  THE PERSONA THAT WAS MISSING FOR EIGHT SPRINTS. Every other identity
 *     here is richly populated, which is precisely why nobody noticed how
 *     the product renders for somebody who has just arrived: no roles, no
 *     interests, no sessions, no orders. She has a profile row and one
 *     pending learner membership, and that is all.
 *
 *     Sign in as `newbie` to see what a real first user sees.
 */
export const NEW_USER_ID   = "00000000-0000-0000-0000-000000000007"; // Meera, mid-registration

/**
 * Sanjay — a SECOND verified BPSC mentor, with cleared KYC.
 *
 * ⚠️  ADDED BECAUSE CO-TEACHING WAS UNDEMONSTRABLE WITHOUT HIM. F45 needs two
 *     mentors verified in the SAME track, and Anita was the only verified
 *     mentor in the dataset — Vikram is deliberately the pending,
 *     serving-government case and reusing him would have destroyed that.
 *
 *     So `add_co_mentor` correctly refused every invitation anybody could
 *     make through the UI: the feature was complete, and the demo data made
 *     it look broken. KYC is cleared because a split release refuses
 *     `KYC_REQUIRED` per mentor, so without it the payout half is unreachable
 *     too.
 */
export const MENTOR3_ID    = "00000000-0000-0000-0000-000000000008"; // Sanjay, second verified BPSC mentor

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  DURGAPUR INSTITUTE OF TECHNOLOGY — the institution side of the demo
 * ═══════════════════════════════════════════════════════════════════════
 *  Patna Prep Centre covers the small coaching centre: one owner, one
 *  batch, unverified. It cannot show any of the following, all of which are
 *  built and were undemonstrable:
 *
 *    · a VERIFIED institution (Patna is deliberately unverified)
 *    · a college with MORE THAN ONE batch, which is the only way to see
 *      that a coordinator runs their own and not everybody's (154)
 *    · staff who are not the owner
 *
 *  ⚠️  AND IT FIXES THE HOLE THAT LET A REAL BUG THROUGH. Every seeded
 *      partner was an exam qualifier, so career advisory — a workplace
 *      product — could not be demonstrated by anybody who could actually
 *      deliver it. It was only ever seen offered by people who could not,
 *      which is very likely why nobody noticed it was being offered to
 *      exam coaches at all. Neha is verified in `fde` (Full-stack
 *      development, category `tech`), so the feature now has a partner who
 *      legitimately takes it.
 */
export const COLLEGE_OWNER_ID  = "00000000-0000-0000-0000-000000000009"; // Ritwik, Durgapur registrar — institution OWNER
export const COORDINATOR_ID    = "00000000-0000-0000-0000-00000000000a"; // Farida, batch coordinator — institution STAFF, one batch only
export const MENTOR4_ID        = "00000000-0000-0000-0000-00000000000b"; // Neha, verified FDE (tech) — the first non-exam partner
export const LEARNER4_ID       = "00000000-0000-0000-0000-00000000000c"; // Arjun, final-year student on the placement batch

/**
 * ⚠️  FIVE ORDINARY-USER PERSONAS, ADDED FOR MANUAL AND JOURNEY TESTING.
 *
 *     The seven original personas are named for the STATE they carry
 *     ("Vikram — verification pending"), which is right for a test fixture
 *     and wrong for a walkthrough: every one of them is an edge case. These
 *     five are deliberately unremarkable, and between them they hold each of
 *     the five role shapes the product actually has.
 *
 *     Their rows live in `mock-data/` and are written by
 *     `scripts/seed-extra-personas.mjs`, which is idempotent — the dataset is
 *     also what the pglite loader restores, so a duplicate row here becomes a
 *     primary-key violation there.
 *
 *     Phones are VERIFIED so `/login/phone` accepts them: with
 *     `OTP_DRY_RUN=true` the code is printed to the dev console, and that is
 *     the only sign-in path that works offline. There is no local password
 *     login — `signInWithPassword` reaches Supabase's GoTrue, which does not
 *     exist on `mock` or `pglite`.
 */
export const RAHUL_ID  = "00000000-0000-0000-0000-00000000000d"; // learner only
export const GITA_ID   = "00000000-0000-0000-0000-00000000000e"; // verified partner (CTET)
export const RAJ_ID    = "00000000-0000-0000-0000-00000000000f"; // learner AND verified partner (SSC)
export const ISHANI_ID = "00000000-0000-0000-0000-000000000010"; // owner, Kolkata Coaching Centre
export const ALEX_ID   = "00000000-0000-0000-0000-000000000011"; // verified partner in tech — career advisory
export const INSTITUTION_KOLKATA = "aaaa0037-aaaa-4aaa-8aaa-000000000003";

/**
 * ⚠️  ELEVEN DIVERSE PERSONAS, FOR SEARCH AND DISCOVER (owner, 11 Oct 2026).
 *
 *     "add more different personas for diverse search and discover
 *     experience … career coach, personality developer, gym trainer and
 *     students seeking those also along with core studies related personas."
 *
 *     Three partners teach in tracks that SHIP DORMANT — `career_coaching` and
 *     `personality_development` (270) and `gym` (003) — and three learners
 *     seek exactly those, so switching a track on in admin is the whole demo:
 *     off, their classes are absent everywhere; on, the seekers find them by
 *     the words they would type. The other five are core-studies learners
 *     whose differences (Hindi medium, Class 12, a tight budget, a Dubai
 *     timezone, a career switch into testing) are what Search and Discover
 *     must get right.
 *
 *     Rows: `scripts/seed-diverse-personas.mjs` (idempotent, keyed). Phones
 *     +91 90000 00018 … 00028, verified, so `/login/phone` accepts them.
 */
export const KIRAN_ID  = "00000000-0000-0000-0000-000000000012"; // verified career coach — career_coaching (dormant)
export const SNEHA_ID  = "00000000-0000-0000-0000-000000000013"; // verified personality development trainer (dormant)
export const VIKAS_ID  = "00000000-0000-0000-0000-000000000014"; // verified gym / fitness trainer — gym (dormant)
export const ROHAN_ID  = "00000000-0000-0000-0000-000000000015"; // final-year student seeking career coaching; started a pool
export const POOJA_ID  = "00000000-0000-0000-0000-000000000016"; // seeking personality development / interview confidence
export const AMAN_ID   = "00000000-0000-0000-0000-000000000017"; // seeking gym / fitness training
export const KAVYA_ID  = "00000000-0000-0000-0000-000000000018"; // Hindi-medium BPSC aspirant, Patna (preferred_language 'hi')
export const NISHA_ID  = "00000000-0000-0000-0000-000000000019"; // Class 12, CUET and BHU entrance
export const IMRAN_ID  = "00000000-0000-0000-0000-00000000001a"; // SSC aspirant on a tight budget, free classes first
export const DEVIKA_ID = "00000000-0000-0000-0000-00000000001b"; // Bank PO aspirant working in Dubai (Asia/Dubai)
export const FARHAN_ID = "00000000-0000-0000-0000-00000000001c"; // wants SDET / test automation (tech learner)

/** One upcoming class per diverse partner, each in that partner's dormant track. */
export const S_CAREER_COACHING  = "11111111-1111-4111-8111-000000000020"; // Kiran
export const S_PERSONALITY_DEV  = "11111111-1111-4111-8111-000000000021"; // Sneha
export const S_FITNESS_TRAINING = "11111111-1111-4111-8111-000000000022"; // Vikas
/** Rohan's learner-led pool — the group forms first, then recruits a career coach. */
export const C_CAREER_POOL      = "22222222-2222-4222-8222-000000000020";

export const INSTITUTION_DURGAPUR = "aaaa0037-aaaa-4aaa-8aaa-000000000002";
export const COHORT_DURGAPUR_FDE  = "bbbb0037-bbbb-4bbb-8bbb-000000000002";
export const COHORT_DURGAPUR_CUET = "bbbb0037-bbbb-4bbb-8bbb-000000000003";

export const ADMIN_STAFF_DOMAIN = "mock-staff.local";

// ── Sessions, one per lifecycle state ─────────────────────────────────
export const S_FREE_UPCOMING = "11111111-1111-4111-8111-000000000001";
export const S_PAID_UPCOMING = "11111111-1111-4111-8111-000000000002";
export const S_COMPLETED     = "11111111-1111-4111-8111-000000000003";
export const S_CANCELLED     = "11111111-1111-4111-8111-000000000004";
export const S_NO_SHOW       = "11111111-1111-4111-8111-000000000005";
export const S_FULL          = "11111111-1111-4111-8111-000000000006";
/**
 * Happening RIGHT NOW — the state nothing in the product had ever been
 * seen in. Room open, learners present, chat running, pulse signals
 * arriving, two of three milestones delivered.
 */
export const S_LIVE          = "11111111-1111-4111-8111-000000000007";
/** Completed WITH a recording, so playback has something to play. */
export const S_RECORDED      = "11111111-1111-4111-8111-000000000008";
/** Chaptered and individually priced — the join-one-chapter case. */
export const S_CHAPTERED     = "11111111-1111-4111-8111-000000000009";
/**
 * The second sitting of the chaptered course. Milestones are only allowed on
 * a class that runs more than once (119), so the chaptered fixture needs a
 * sibling to be a legal fixture at all.
 */
export const S_CHAPTERED_2   = "11111111-1111-4111-8111-000000000010";
export const SERIES_CHAPTERED = "55555555-5555-4555-8555-000000000001";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE SECOND WAVE (11–17) — TRACKS BEYOND BPSC, AND THE MOAT
 * ═══════════════════════════════════════════════════════════════════════
 *  Everything above is a BPSC/CUET exam class taught by Anita. That made
 *  three whole categories of screen unreachable with real data:
 *
 *    · a non-exam track — SSC, Bank PO, SDET, FDE. Every "choose a field"
 *      screen only ever had exam options in front of it.
 *    · a class a LEARNER started. The product's stated moat is that a
 *      group forms first and recruits a partner second, and no fixture
 *      ever showed that shape end to end.
 *    · a series with real progress — 5 parts, 3 delivered — so a progress
 *      bar, a mid-join quote and a pro-rata refund all have something
 *      honest to compute from.
 * ═══════════════════════════════════════════════════════════════════════
 */
export const S_SSC_RUNNING    = "11111111-1111-4111-8111-000000000011";
export const S_BANKPO_FUTURE  = "11111111-1111-4111-8111-000000000012";
export const S_SDET_TWO_SEATS = "11111111-1111-4111-8111-000000000013";
export const S_FDE_SEAT_FULL  = "11111111-1111-4111-8111-000000000014";
export const S_SSC_MILESTONES = "11111111-1111-4111-8111-000000000015";
/** Born from a learner-run campaign — the moat, as data. */
export const S_LEARNER_LED    = "11111111-1111-4111-8111-000000000016";

/** The campaign that produced S_LEARNER_LED. Priya gathered the group. */
export const C_LEARNER_LED    = "22222222-2222-4222-8222-000000000011";

/** Five parts on S_SSC_MILESTONES; none delivered — the class has not started (255). */
export const M_SSC_1 = "cccc0002-cccc-4ccc-8ccc-000000000001";
export const M_SSC_2 = "cccc0002-cccc-4ccc-8ccc-000000000002";
export const M_SSC_3 = "cccc0002-cccc-4ccc-8ccc-000000000003";
export const M_SSC_4 = "cccc0002-cccc-4ccc-8ccc-000000000004";
export const M_SSC_5 = "cccc0002-cccc-4ccc-8ccc-000000000005";
export const SERIES_SSC = "55555555-5555-4555-8555-000000000002";

/**
 * The same five parts as PRICED chapters — a different table and therefore
 * different ids. Reusing the deliverable ids would work by accident and
 * read as a join that isn't one.
 */
export const CH_SSC_1 = "cccc0003-cccc-4ccc-8ccc-000000000001";
export const CH_SSC_2 = "cccc0003-cccc-4ccc-8ccc-000000000002";
export const CH_SSC_3 = "cccc0003-cccc-4ccc-8ccc-000000000003";
export const CH_SSC_4 = "cccc0003-cccc-4ccc-8ccc-000000000004";
export const CH_SSC_5 = "cccc0003-cccc-4ccc-8ccc-000000000005";

// ── Chapters on S_CHAPTERED ─────────────────────────────────────────────
export const CH_1 = "cccc0001-cccc-4ccc-8ccc-000000000001";
export const CH_2 = "cccc0001-cccc-4ccc-8ccc-000000000002";
export const CH_3 = "cccc0001-cccc-4ccc-8ccc-000000000003";
export const CH_4 = "cccc0001-cccc-4ccc-8ccc-000000000004";

/** Sunil has quoted chapters 2 and 3 and not yet paid. */
export const CHAPTER_REQUEST = "dddd0001-dddd-4ddd-8ddd-000000000001";

/** Milestones on the LIVE session — two delivered, one outstanding. */
export const LIVE_DELIVERABLE_1 = "13131313-1313-4131-8131-000000000011";
export const LIVE_DELIVERABLE_2 = "13131313-1313-4131-8131-000000000012";
export const LIVE_DELIVERABLE_3 = "13131313-1313-4131-8131-000000000013";

export const RECORDING_ID = "ffff0001-ffff-4fff-8fff-000000000001";

// ── Campaigns, one per lifecycle state ────────────────────────────────
export const C_GATHERING = "22222222-2222-4222-8222-000000000001";
export const C_OPEN      = "22222222-2222-4222-8222-000000000002";
export const C_ACCEPTED  = "22222222-2222-4222-8222-000000000003";
export const C_EXPIRED   = "22222222-2222-4222-8222-000000000004";

// ── Payment orders, one per money state ───────────────────────────────
export const O_PAID_HELD  = "33333333-3333-4333-8333-000000000001";
export const O_RELEASED   = "33333333-3333-4333-8333-000000000002";
export const O_REFUNDED   = "33333333-3333-4333-8333-000000000003";
export const O_PARTIAL    = "33333333-3333-4333-8333-000000000004";
export const O_FAILED     = "33333333-3333-4333-8333-000000000005";
export const O_CANCELLED  = "33333333-3333-4333-8333-000000000006";
export const O_CREATED    = "33333333-3333-4333-8333-000000000007";
// Gateway order issued, learner paid, webhook never arrived. The exact
// shape reconciliation's `missed_webhook` exists to catch.
export const O_ATTEMPTED  = "33333333-3333-4333-8333-000000000008";

// ── Verification submissions ──────────────────────────────────────────
export const V_APPROVED = "44444444-4444-4444-8444-000000000001";
export const V_PENDING  = "44444444-4444-4444-8444-000000000002";
export const V_REJECTED = "44444444-4444-4444-8444-000000000003";

// ── Misc fixtures ─────────────────────────────────────────────────────
export const INVOICE_HELD     = "55555555-5555-4555-8555-000000000001";
export const INVOICE_REFUNDED = "55555555-5555-4555-8555-000000000002";
export const INVOICE_PARTIAL  = "55555555-5555-4555-8555-000000000003";
export const REFUND_FULL      = "66666666-6666-4666-8666-000000000001";
export const REFUND_PARTIAL   = "66666666-6666-4666-8666-000000000002";
export const REPORT_OPEN      = "77777777-7777-4777-8777-000000000001";
export const REPORT_UPHELD    = "77777777-7777-4777-8777-000000000002";
export const POLICY_VERSION   = "88888888-8888-4888-8888-000000000001";

// ── Disputes (migration 020) ──────────────────────────────────────────
export const D_OPEN       = "99999999-9999-4999-8999-000000000001"; // majority reached, tranche held
export const D_GATHERING  = "99999999-9999-4999-8999-000000000002"; // one complaint, not yet a majority
export const D_UPHELD     = "99999999-9999-4999-8999-000000000003"; // resolved for the mentor

// ── Chargebacks and recovery ──────────────────────────────────────────
export const CB_BEFORE_RELEASE = "aaaaaaa1-aaaa-4aaa-8aaa-000000000001";
export const CB_AFTER_RELEASE  = "aaaaaaa1-aaaa-4aaa-8aaa-000000000002";
export const RECOVERY_OPEN     = "bbbbbbb1-bbbb-4bbb-8bbb-000000000001";

// ── Payouts, including the one that failed ────────────────────────────
export const PAYOUT_PAID    = "eeeeeeee-eeee-4eee-8eee-000000000001";
export const PAYOUT_PENDING = "eeeeeeee-eeee-4eee-8eee-000000000002";
export const PAYOUT_FAILED  = "eeeeeeee-eeee-4eee-8eee-000000000003";

// ── Reconciliation ────────────────────────────────────────────────────
export const RECON_CLEAN = "ccccccc1-cccc-4ccc-8ccc-000000000001";
export const RECON_DIRTY = "ccccccc1-cccc-4ccc-8ccc-000000000002";

// ── Milestones on the completed session ───────────────────────────────
export const DELIVERABLE_1 = "13131313-1313-4131-8131-000000000001";
export const DELIVERABLE_2 = "13131313-1313-4131-8131-000000000002";
export const DELIVERABLE_3 = "13131313-1313-4131-8131-000000000003";
