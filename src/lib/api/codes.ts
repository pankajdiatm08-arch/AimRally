/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE CANONICAL ERROR CODE TABLE
 * ═══════════════════════════════════════════════════════════════════════
 *  One list, imported by both the API envelope (which maps a code to an
 *  HTTP status) and the repositories (which recognise a code raised by a
 *  Postgres RPC).
 *
 *  It lives in its own module because it used to be duplicated: response.ts
 *  had one list and db/repositories/support.ts had another, and they
 *  drifted. Every code added to one and not the other silently became a
 *  500 INTERNAL_ERROR — the failure looked like a server fault rather than
 *  the specific, actionable rejection it actually was.
 *
 *  Adding a code here is the ONLY step required.
 * ═══════════════════════════════════════════════════════════════════════
 */

export const CODE_STATUS: Record<string, number> = {
  // ── Auth and identity ───────────────────────────────────────────────
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  ROLE_NOT_HELD: 403,
  CANNOT_SELF_GRANT: 409,
  CANNOT_REVOKE_SELF: 409,
  ROLE_ALREADY_REQUESTED: 409,

  // ── Platform ────────────────────────────────────────────────────────
  FEATURE_DISABLED: 403,
  REASON_REQUIRED: 422,
  UNKNOWN_FLAG: 404,
  UNKNOWN_VERTICAL: 404,
  INVALID_SCOPE: 400,
  VERTICAL_DORMANT: 422,
  VALIDATION_FAILED: 422,
  NOT_FOUND: 404,
  CONFLICT: 409,
  VERSION_CONFLICT: 409,
  // A high-risk operation is valid, but the required platform-side finance
  // configuration has not been approved or completed yet.
  CONFIGURATION_REQUIRED: 409,
  INTERNAL_ERROR: 500,
  ANALYTICS_PII_REFUSED: 422,
  UNSAFE_INTEGRATION_ENDPOINT: 422,

  // Admin-managed taxonomy (290). These are state conflicts: the request is
  // well-formed, but the category/track has to be changed first.
  CATEGORY_INACTIVE: 409,
  CATEGORY_IN_USE: 409,
  TRACK_EXISTS: 409,

  // ── Campaigns and invites ───────────────────────────────────────────
  INVITE_EXPIRED: 410,
  INVITE_LIMIT_REACHED: 429,
  ALREADY_JOINED: 409,
  /** A control handoff cannot proceed until a paid successor exists. */
  NO_ELIGIBLE_OWNER: 409,
  CAMPAIGN_CLOSED: 409,

  // ── Who teaches a pool (migration 265) ──────────────────────────────
  // 403: the caller is in the pool as a learner — a seat in the class — so
  // teaching it is not theirs to do, whatever they are verified in.
  OWN_POOL: 403,
  // 410, matching WINDOW_CLOSED: the pool's deadline existed and has passed.
  // No retry and no different input reopens it.
  POOL_DEADLINE_PASSED: 410,
  // 409: the request is well formed, and the pool's rule is that its creator
  // chooses — the next step is an offer, not a retry.
  CREATOR_CHOOSES_PARTNER: 409,
  // 422: the named person exists and cannot teach this pool's track. Says
  // nothing about why: a partner's record is not the creator's business.
  PARTNER_NOT_ELIGIBLE: 422,
  // 403, matching SESSION_FIELD_PROTECTED: the change may be allowed through
  // the pool's own actions, never by writing the row.
  CAMPAIGN_FIELD_PROTECTED: 403,

  // ── Career / onboarding advisory (migration 052) ──────────────────
  SENSITIVE_CONTEXT: 422,
  PRICE_ABOVE_BUDGET: 422,
  SAFETY_ACKNOWLEDGEMENT_REQUIRED: 422,
  CAPACITY_REACHED: 409,

  // ── Verification ────────────────────────────────────────────────────
  /**
   * The partner is verified, but not in a field where career and workplace
   * advisory applies. 409, not 403: nothing is wrong with the caller's
   * permissions — the request conflicts with what this partner does.
   */
  ADVISORY_NOT_OFFERED: 409,
  /**
   * Assigning someone to run a cohort who does not work at the institution.
   * Its own code because the generic validation message ("Request could not
   * be completed") leaves an owner with no idea what to do next, and what
   * they need to do — add them to the institution first — is one step.
   */
  NOT_INSTITUTION_STAFF: 422,
  /**
   * 156. A cohort join code that is expired, exhausted, switched off, or
   * never existed. ONE code for all four on purpose — distinguishing them
   * would let somebody discover another institution's codes by elimination.
   * The administrator sees the real reason in the join log.
   */
  JOIN_CODE_INVALID: 404,
  /**
   * 156. A join method whose proof does not exist yet — `email_domain`
   * needs domain-ownership verification, the roster methods need an import
   * surface. 501, not 400: the request is well-formed and will be valid
   * once the sub-feature lands, which is a different thing from wrong.
   */
  NOT_IMPLEMENTED: 501,
  /**
   * 157. A class cannot be shown to an institution's students because it is
   * sold under refund terms that institution does not accept. 409: nothing
   * is wrong with the request, the two just cannot be combined.
   */
  REFUND_POLICY_MISMATCH: 409,
  /**
   * 159. Store credit was offered for a refund that must be paid in money —
   * a class that did not happen. 409: the request is well-formed, the
   * combination is not permitted. Only the learner asking for credit lifts
   * it, and that is recorded as `rail_chosen_by = 'learner'`.
   */
  CASH_REQUIRED: 409,
  /** 159. Spending more store credit than the balance holds. */
  INSUFFICIENT_CREDIT: 409,
  /**
   * 159. Something tried to change or delete a credit ledger entry. 500 is
   * right: the ledger is append-only by trigger, so reaching this means a
   * caller attempted an operation no code path should ever attempt — a bug,
   * not a user error.
   */
  LEDGER_APPEND_ONLY: 500,
  VERIFICATION_PENDING: 403,
  VERIFICATION_REQUIRED: 403,
  ACKNOWLEDGEMENT_REQUIRED: 422,
  TITLE_IMMUTABLE: 409,
  ALREADY_REVIEWED: 409,
  SELF_REVIEW: 403,

  // ── Mentor profile links ────────────────────────────────────────────
  MALFORMED_URL: 422,
  INSECURE_URL: 422,
  SHORTENER_NOT_ALLOWED: 422,
  OFFPLATFORM_CONTACT_NOT_ALLOWED: 422,
  PLATFORM_NOT_ALLOWED: 422,
  INVALID_PROFILE_PATH: 422,
  LINK_LIMIT_REACHED: 409,

  // ── Phone verification ──────────────────────────────────────────────
  PHONE_ALREADY_USED: 409,
  /** A mentor application needs the caller's own verified profile number. */
  PHONE_VERIFICATION_REQUIRED: 403,
  OTP_RATE_LIMITED: 429,
  OTP_NOT_FOUND: 404,
  OTP_EXPIRED: 410,
  OTP_INCORRECT: 422,
  OTP_TOO_MANY_ATTEMPTS: 429,
  SMS_SEND_FAILED: 502,
  /**
   * The number typed into phone sign-in has no account. A distinct code
   * because the client must offer sign-up rather than "try again" — a person
   * retyping a number that was never wrong would never get in.
   */
  ACCOUNT_NOT_FOUND: 404,

  // ── Sessions, attendance, ratings ───────────────────────────────────
  SESSION_CLOSED: 409,
  SESSION_FULL: 409,
  /**
   * 267. The place kept for this learner (a checkout hold, or a pool
   * member's window) ran out and the class filled without it. 409, like
   * SESSION_FULL: the request was fine, the place is gone. Nothing was
   * charged — the refusal comes before any order or gateway step.
   */
  SEAT_HOLD_LAPSED: 409,
  SESSION_NOT_STARTED: 409,
  SESSION_NOT_COMPLETED: 409,
  ATTENDANCE_REQUIRED: 403,
  FLOOR_NOT_REACHED: 409,
  FREE_SESSION_LIMIT_REACHED: 409,

  // ── Scheduling, waitlist, safety (Sprint 4) ─────────────────────────
  INVALID_SCHEDULE: 422,
  RESCHEDULE_LIMIT_REACHED: 409,
  SESSION_ALREADY_COMPLETED: 409,
  SESSION_CANCELLED: 409,
  SESSION_NO_SHOW: 409,
  INVALID_TRANSITION: 409,
  NOT_A_PARTICIPANT: 403,
  OFFER_EXPIRED: 410,
  INVALID_REPORT: 422,
  BLOCKED: 403,

  // ── Payments ────────────────────────────────────────────────────────
  KYC_REQUIRED: 403,
  PAYMENT_REQUIRED: 402,
  AMOUNT_MISMATCH: 409,
  /**
   * 267. A refund on the live gateway needs the order's captured payment
   * id, and this order has none recorded. Refused BEFORE the refund intent
   * is written or a seat is given up, so nothing has changed. 409: the
   * request is well formed; the order's state is what stops it, and finance
   * resolves it rather than a retry.
   */
  PAYMENT_REFERENCE_MISSING: 409,

  /**
   * The checkout refused to open because the aggregator binding could not be
   * PROVEN (182/183). 503, not 500: nothing is wrong with the request and a
   * retry is the right response — our side could not get ready.
   *
   * This exists because a silent binding failure is what let money be
   * captured against an order no webhook could find. Failing closed here
   * turns that into a refusal the learner can retry.
   */
  GATEWAY_BINDING_FAILED: 503,

  /**
   * The environment is not configured to take real money, so the checkout
   * refused to open at all.
   *
   * ⚠️  THIS EXISTS BECAUSE THE PRODUCT COULD CHARGE SOMEBODY AND NEVER
   *     RECORD IT. `assertPaymentsOn` checked `enablePayments` and nothing
   *     else. With `PAYMENTS_DRY_RUN=false`, live gateway keys, and
   *     `RAZORPAY_WEBHOOK_SECRET` absent, a real order was created and a
   *     real card was charged — and then `verifyWebhook` correctly refused
   *     the capture it could not verify. Failing closed at the webhook is
   *     right; doing it AFTER the money moved makes it useless. The learner
   *     was charged, held no seat, and appeared in no paid record.
   *
   *     `paymentsReadiness()` already computed exactly this condition and
   *     was wired only to the admin console, under a header asserting it
   *     was "a visibility gap, not a safety one". It was a safety one.
   *
   * 503, matching `GATEWAY_BINDING_FAILED`: the request is fine, our side
   * is not ready, and a retry after configuration is the correct response.
   */
  PAYMENTS_NOT_CONFIGURED: 503,

  /**
   * 285. The admin console's provider switch refused a provider: its
   * adapter is not built, it has not passed a check in the last 7 days, or
   * its keys / webhook secret / mode variable are missing. 409: the request
   * is understood and the provider's state is what stands in the way.
   */
  GATEWAY_NOT_IMPLEMENTED: 409,
  GATEWAY_NOT_VERIFIED: 409,
  GATEWAY_NOT_READY: 409,
  /** 285. A provider (Cashfree) needs the payer's mobile number on the order. */
  PHONE_REQUIRED_FOR_PAYMENT: 422,

  /**
   * Another order already owns that aggregator order id. 409: a genuine
   * conflict over a unique resource, not a retryable outage — retrying would
   * collide with the same winner.
   */
  GATEWAY_BINDING_CONFLICT: 409,

  // ── Disputes, chargebacks, recovery (Sprint 5) ──────────────────────
  // 403 rather than 409: the caller is not permitted to make this
  // decision, which is a different thing from the decision being
  // impossible right now.
  SEPARATION_OF_DUTIES: 403,
  NOT_A_PAYER: 403,
  DISPUTE_OPEN: 409,
  PAYOUTS_HELD: 409,
  // 410 Gone: the window existed and has closed. A 422 would invite a
  // retry with different input, and there is no input that reopens it.
  WINDOW_CLOSED: 410,

  // ── Delivery before money (migration 255) ───────────────────────────
  // 409 for all four marking refusals: the request is well formed and the
  // class is in a state that forbids it. TOO_EARLY clears by itself once the
  // class starts; NO_DELIVERY_EVIDENCE once its partner has taught in the
  // room; CLASS_DID_NOT_RUN never does.
  TOO_EARLY: 409,
  NO_DELIVERY_EVIDENCE: 409,
  CLASS_DID_NOT_RUN: 409,
  // 422: a direct write supplied a delivery time other than "now", or tried
  // to move a recorded one. No retry with the same input can succeed.
  DELIVERY_TIME_INVALID: 422,
  // 409: a release attempted before the class's scheduled end. It becomes
  // possible on its own once the class is over.
  CLASS_NOT_OVER: 409,
  // 409: the tranche's milestone was marked delivered before the teaching it
  // covers began (a pre-255 row). Held until a person looks; no retry clears it.
  DELIVERY_UNPROVEN: 409,

  // ── A class's state is changed only by its own actions (migration 256) ─
  // 403: the change itself may be allowed — through reschedule, cancel,
  // open the room, complete — but not by writing the row directly.
  SESSION_FIELD_PROTECTED: 403,

  // ── Per-part delivery (migration 258) ───────────────────────────────
  // 422: a milestone named a part of a different class. No retry with the
  // same ids can succeed. (Not CHAPTER_NOT_IN_SESSION, whose copy is about a
  // price quote.)
  PART_NOT_IN_CLASS: 422,
  // 409: the class has begun (or the milestone is delivered), so which part
  // a milestone covers is settled.
  PART_LINK_LOCKED: 409,

  // ── Authoring payment stages (migration 266) ────────────────────────
  // 409, all three: the request is well-formed and the class's STATE forbids
  // it — it has begun, a stage is delivered or disputed, or a learner has
  // paid for the stages as they stand. No retry with the same input clears it.
  PAYMENT_STAGES_LOCKED_BEGUN: 409,
  PAYMENT_STAGES_LOCKED_DELIVERED: 409,
  PAYMENT_STAGES_LOCKED_PAID: 409,
  // 422: a thirteenth stage. Well-formed and out of range.
  PAYMENT_STAGE_LIMIT: 422,
  // 403, matching SESSION_FIELD_PROTECTED: the change may be allowed through
  // the payment-stage controls, but not by writing the row directly.
  PAYMENT_STAGE_FIELD_PROTECTED: 403,

  // ── Refund policy tiers (Sprint 6) ──────────────────────────────────
  // 422, not 403: the caller is allowed to configure policies, they just
  // proposed one the law does not permit.
  NON_DELIVERY_REFUND_IS_MANDATORY: 422,
  TIER_NOT_ALLOWED: 403,
  // 409: the resource is in a state that forbids the change, permanently.
  POLICY_FROZEN: 409,

  // ── Admin scopes (Sprint 6) ─────────────────────────────────────────
  // Distinct from FORBIDDEN on purpose. FORBIDDEN means "you are not an
  // admin"; SCOPE_REQUIRED means "you are, but not for this" — and the UI
  // should say which, because the second one has an obvious next step:
  // ask a platform admin.
  SCOPE_REQUIRED: 403,
  CANNOT_SCOPE_SELF: 409,

  // ── Payer, seats, recovery, follows (Sprint 6 B2/B4/B6) ─────────────
  // 409: the seat exists and is paid for. Retrying cannot help; the
  // caller has to pick a different beneficiary.
  SEAT_ALREADY_PAID: 409,
  CANNOT_RECOVER_SELF: 409,

  // ── Credentials and topics (Sprint 7) ───────────────────────────────
  // 403, not 404: the mentor exists and the domain exists — they are
  // simply not verified in it, and that has an obvious next step.
  NOT_VERIFIED_IN_DOMAIN: 403,
  // 403 for the same reason: the account and the track both exist, and the
  // mentor has a next step (existing classes still run; a human can lift
  // this). Migration 129.
  PUBLISHING_RESTRICTED: 403,
  TOPIC_NOT_ALLOWED: 422,

  // ── Phase D (migration 028) ─────────────────────────────────────────
  // 409, not 422: the request was well-formed and the answer is that this
  // certificate already exists and cannot be rewritten. A correction is a
  // revocation plus a new one, which is a different call.
  CERTIFICATE_IMMUTABLE: 409,
  QUESTION_CONTENT_NOT_ALLOWED: 422,
  DUPLICATE_QUESTION: 409,
  OPEN_QUESTION_LIMIT: 409,
  QUESTION_CAP_REACHED: 409,
  PREJOIN_QUESTIONS_CLOSED: 409,
  ALREADY_A_PARTICIPANT: 409,
  SELF_VOTE_NOT_ALLOWED: 409,
  QUESTION_HIDDEN: 409,

  // ── Creator-authored FAQ (migration 214) ──────────────────────────
  // 409: fifteen already exist. Nothing about the request is malformed and
  // no different wording helps — the creator removes one or lives with it.
  FAQ_LIMIT_REACHED: 409,
  // 409, matching POLICY_FROZEN: somebody paid having read this answer, so
  // it is settled. The message has to say that ADDING is still open, or a
  // creator reads it as "the FAQ is closed".
  FAQ_LOCKED_AFTER_PAYMENT: 409,
  // 422: well-formed, and refused because the platform answers this one.
  // A creator writing "no refunds" one card above our own guarantee of a
  // full refund for a class that did not happen is worse than no FAQ.
  FAQ_USE_SYSTEM_ENTRY: 422,

  // ── Learning circles (migration 066) ───────────────────────────────
  ADULT_CONFIRMATION_REQUIRED: 422,
  CIRCLE_PROFILE_REQUIRED: 409,
  CANDIDATE_NOT_AVAILABLE: 409,
  CIRCLE_OPT_IN_REQUIRED: 409,
  VERTICAL_DISABLED: 422,

  // ── Live delivery (migration 029) ───────────────────────────────────
  // 422: the ids were well-formed and one of them is not in this session.
  // The whole quote is refused rather than silently costed for fewer
  // chapters than the learner asked for.
  CHAPTER_NOT_IN_SESSION: 422,
  ROOM_NOT_OPEN: 409,
  ROOM_OPENING: 409,
  // A gated external classroom may be configured but not yet in its
  // learner-release window, or its ordinary live-room overrun window may
  // have finished. Both are state answers, not internal errors.
  EXTERNAL_DELIVERY_NOT_RELEASED: 409,
  EXTERNAL_DELIVERY_EXPIRED: 410,

  // ── Result release (migration 122) ──────────────────────────────────
  // 409: releasing is deliberately irreversible, so a second attempt is a
  // state conflict rather than a permission problem or a bad request.
  ALREADY_RELEASED: 409,

  // ── Assessment share links (migration 121) ──────────────────────────
  // 410, not 404: the link WAS valid and is not any more. A candidate who was
  // sent it deserves to know it lapsed rather than being told it never existed.
  LINK_EXPIRED: 410,
  // 409: the link is fine, its total cap is used up. The creator can raise the
  // cap or issue another, so this is a state of the link, not a bad request.
  LINK_EXHAUSTED: 409,

  // ── Exam integrity (migration 120) ──────────────────────────────────
  // 409, not 403: the attempt's own clock has run out. Nothing about the
  // caller is wrong, and a fresh attempt (if attempts remain) is the answer.
  ATTEMPT_EXPIRED: 409,
  // 422: well-formed, and refused because that question is not on THIS
  // candidate's paper — answering it would score them against something they
  // were never shown.
  QUESTION_NOT_IN_ATTEMPT: 422,

  // ── Milestone selection and part-way pricing (migration 119) ────────
  // 409, not 403: the door is shut right now and may open again. A mentor
  // opens a join window and the same request succeeds — that is a state of
  // the class, not a permission the caller lacks.
  JOIN_WINDOW_CLOSED: 409,
  // 409: a fact about this class (it has no milestones), and the caller's
  // correct response is to fall back to the whole-session price rather than
  // to fix anything about the request.
  NO_CHAPTERS: 409,
  NOTHING_REMAINING: 409,

  // ⚠️  FOUR DISTINCT CHAT REFUSALS, not one. A learner whose message
  //     vanishes assumes the product is broken and says so out loud in the
  //     same room — so each state has to be nameable in the UI:
  //       CHAT_DISABLED         the mentor turned chat off entirely
  //       CHAT_READ_ONLY        backlog visible, nothing new accepted
  //       CHAT_REPLIES_DISABLED you may post, not reply
  //       CHAT_COOLDOWN         slow mode; try again in a moment
  //     403 for the three permission states, 429 for the rate one.
  CHAT_DISABLED: 403,
  CHAT_READ_ONLY: 403,
  CHAT_REPLIES_DISABLED: 403,
  CHAT_COOLDOWN: 429,

  // ── Phase G (migration 030) ─────────────────────────────────────────
  // 409: the review exists and has already been answered. A mentor gets one
  // reply, after which it locks — a thread under a review becomes an
  // argument in public that the person with more at stake always wins.
  REVIEW_ALREADY_ANSWERED: 409,

  // 409 rather than 429: this is not a rate limit that clears by waiting a
  // moment. The mentor has as much work in flight as their record supports,
  // and the fix is to finish something or earn a higher cap.
  TOO_MANY_ACTIVE_SESSIONS: 409,
  SCHEDULE_CONFLICT: 409,

  // 409: withdrawal is only for a session where nothing has been delivered.
  // Once a milestone lands, value has changed hands and it becomes a
  // cancellation with a computed refund — a different call.
  MILESTONES_ALREADY_DELIVERED: 409,

  // ── Phase H (migration 031) ─────────────────────────────────────────
  // 422: the shares were well-formed and do not add up. Rejected whole
  // rather than normalised, because silently rescaling somebody's cut is
  // worse than refusing it.
  SHARES_MUST_TOTAL_10000: 422,

  // ── Co-teaching lifecycle (migration 036) ───────────────────────────
  // 409, not 422: the request was perfectly well-formed. The session is in
  // a state where we do not know who the money belongs to, and the fix is
  // somebody else's action — the co-mentor answers, or the lead withdraws
  // the invitation. Both are one click and the message names them.
  CO_MENTOR_PENDING: 409,

  // ── Tranche release fix (migration 040) ─────────────────────────────
  // 409: the request is well-formed, and the reason is a fact about state —
  // this specific milestone already has a payout row. Re-releasing it would
  // pay it twice.
  TRANCHE_ALREADY_RELEASED: 409,

  // ── Rate limiting (Sprint 7 Phase E) ────────────────────────────────
  RATE_LIMITED: 429,
  EMAIL_IN_FLIGHT: 409,

  // ── Late join windows (migration 043) ───────────────────────────────
  // 409, matching ROLE_ALREADY_REQUESTED and ALREADY_REVIEWED: both are
  // facts about state, well-formed requests that lose to something that
  // already happened, not input the caller could fix by retrying.
  JOIN_REQUEST_ALREADY_PENDING: 409,
  JOIN_REQUEST_ALREADY_DECIDED: 409,

  // ── Recording uploads (migration 048) ─────────────────────────────
  INVALID_STORAGE_PATH: 422,
  INVALID_UPLOAD_TYPE: 422,
  UPLOAD_NOT_READY: 409,
  UPLOAD_METADATA_MISMATCH: 409,

  // Recording download commerce and retention (294/301).
  // A rights affirmation is required input; the rest are configuration or
  // publication-state conflicts rather than unexpected server failures.
  RIGHTS_CONFIRMATION_REQUIRED: 422,
  RECORDING_UNAVAILABLE: 409,
  DOWNLOAD_COMMERCE_NOT_CONFIGURED: 409,
  RETENTION_NOT_CONFIGURED: 409,

  // ── Assessments (migration 078) ───────────────────────────────────
  ASSESSMENT_QUESTION_REQUIRED: 422,
  ATTEMPT_LIMIT_REACHED: 409,

  // ── Assessment-backed skill credentials (migration 141) ─────────────
  // Both are raised by 141 and neither was mapped, so both returned a
  // silent 500 — the exact failure this module's header exists to prevent.
  // Caught by codes.test.ts and contract.test.ts, not by review.
  //
  // 409, matching ATTEMPT_EXPIRED: nothing about the caller is wrong and the
  // request was well formed. This attempt is not a pass, and no different
  // input makes it one — the answer is another attempt, if any remain.
  ASSESSMENT_NOT_PASSED: 409,
  // 422, matching ASSESSMENT_QUESTION_REQUIRED: the refusal is about how the
  // TEMPLATE is configured — it is attached to no session — not about the
  // caller's standing. A session-backed credential cannot be minted from an
  // assessment that belongs to no session.
  SESSION_ASSESSMENT_REQUIRED: 422,

  // ── V17 FIX: raised by v10-v16 migrations/mock RPCs and never mapped —
  //     each of these silently became a 500 instead of its real meaning.
  // 403, matching NOT_VERIFIED_IN_DOMAIN: the account exists, it simply
  // is not a verified partner for this action.
  MENTOR_NOT_VERIFIED: 403,
  // 422: a well-formed request missing a required acknowledgement/answer.
  CONSENT_REQUIRED: 422,
  RECORDING_CONSENT_REQUIRED: 422,
  INSTITUTION_REQUIRED: 422,
  AREA_OF_STUDY_REQUIRED: 422,
  GOAL_REQUIRED: 422,
  // Raised with a `:questionKey` suffix; substring matching still applies.
  ONBOARDING_ANSWER_REQUIRED: 422,
  DOMAIN_REQUIRED: 422,
  // 422: the content scanner (local-opportunity availability notes)
  // refused the text, same class as QUESTION_CONTENT_NOT_ALLOWED.
  CONTACT_DETAILS_NOT_ALLOWED: 422,
  // 409: an admin-configured settings row this feature depends on does not
  // exist yet — an operator/setup gap, not something the caller can fix by
  // retrying with different input.
  CONFIGURATION_MISSING: 409,
  // 409, matching CIRCLE_OPT_IN_REQUIRED: a fact about the learner's own
  // preference state, not a caller mistake.
  LEARNER_NOT_OPEN_TO_INVITES: 409,
  // 422, matching CHAPTER_NOT_IN_SESSION: the ids were well-formed and the
  // strict same-field relevance guardrail refused the pairing.
  DOMAIN_MISMATCH: 422,
  // 422, matching SHARES_MUST_TOTAL_10000: well-formed and out of range.
  FEE_OUT_OF_RANGE: 422,

  // ── LeadOps (migration 215) ─────────────────────────────────────────
  /**
   * This person asked not to be contacted again. 409, not 403: nothing is
   * wrong with the caller's permission — the request conflicts with a
   * decision the SUBJECT made, and no scope in the product lifts it.
   *
   * It has its own code rather than reusing FORBIDDEN because the console
   * must say whose decision it was. "You do not have permission to do
   * that" invites the reader to go and ask for permission.
   */
  LEAD_SUPPRESSED: 409,
  /**
   * The source exists and is configured, and nobody has approved it to
   * run. 409: a state of the source, cleared by an operator flipping
   * `lead_sources.enabled`, not by the caller retrying with better input.
   */
  SOURCE_DISABLED: 409,
  /**
   * A signed webhook whose signature did not verify, or a Telegram secret
   * token that did not match. 401: the request is unauthenticated, not
   * merely unauthorised — and deliberately says nothing about which of
   * the two failed.
   */
  WEBHOOK_SIGNATURE_INVALID: 401,
};

export type ApiCode = keyof typeof CODE_STATUS;

/** Every code, longest first, so `OTP_NOT_FOUND` wins over `NOT_FOUND`. */
export const KNOWN_CODES: string[] = Object.keys(CODE_STATUS).sort(
  (a, b) => b.length - a.length
);

/**
 * Postgres wraps a raised code in a longer message, so matching is by
 * substring. Longest-first ordering above is what stops a short code
 * shadowing a more specific one that contains it.
 */
export function codeFromMessage(raw: string): string | null {
  return KNOWN_CODES.find((c) => raw.includes(c)) ?? null;
}
