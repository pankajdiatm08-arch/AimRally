/**
 * Consistent API envelope. Every route returns one of these two shapes,
 * so the client never has to guess.
 */
import { NextResponse } from "next/server";
import type { ZodError } from "zod";
import { MAX_PROFILE_LINKS } from "@/lib/mentors/links";
import { newCorrelationId, reportError } from "@/lib/observability/errors";
import { CODE_STATUS, codeFromMessage } from "./codes";

export function ok<T>(data: T, status = 200) {
  return NextResponse.json({ ok: true, data }, { status });
}

export function fail(code: string, message: string, status = 400, field?: string) {
  return NextResponse.json(
    { ok: false, error: { code, message, ...(field ? { field } : {}) } },
    { status }
  );
}

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE ONE MESSAGE FOR "THIS IS GATED OFF"
 * ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  THESE STRINGS ARE RENDERED TO USERS, WHICH IS EASY TO FORGET. 79
 *      client components do `setError(json.error?.message)` and put it
 *      straight on screen. So sixty routes answering "Cohorts are switched
 *      off" were sixty pieces of user-facing copy hiding in API code —
 *      announcing a capability we are withholding, in our own release
 *      vocabulary, in exactly the way the portal was just cleaned up to
 *      stop doing.
 *
 *  Names no feature and no switch. If the UI is correct the control was
 *  never offered, so this is a should-never-happen path — and the right
 *  thing for a should-never-happen path to say is very little.
 *
 *  ⚠️  NOT FOR A CHOICE SOMEBODY MADE. `CHAT_DISABLED` and friends explain
 *      a MENTOR's decision about their own class, which the learner is
 *      entitled to know. Those keep their specific wording.
 */
export const UNAVAILABLE_MESSAGE = "This is not available right now.";

/** Every flag-gated refusal, so there is one string to review, not sixty. */
export function failDisabled(status = 403) {
  return fail("FEATURE_DISABLED", UNAVAILABLE_MESSAGE, status);
}

/**
 * Boundary validation failure → 422, reporting the first offending field.
 *
 * A ZodError always carries at least one issue, but the compiler cannot know
 * that under noUncheckedIndexedAccess, so both reads are defended rather
 * than asserted. One helper keeps the envelope identical across routes.
 */
export function failValidation(error: ZodError) {
  const first = error.issues[0];
  const field = first?.path[0];
  return fail(
    "VALIDATION_FAILED",
    first?.message ?? "Invalid request body.",
    422,
    field === undefined ? undefined : String(field)
  );
}

/**
 * Map a Postgres exception raised by our RPCs onto an HTTP status.
 *
 * The code table lives in ./codes and is shared with the repositories.
 * It used to be duplicated in both places, and the copies drifted — any
 * code known to one and not the other silently became a 500, which reads
 * as a server fault rather than the specific rejection it actually was.
 */
export function failFromDbError(err: { message?: string } | null) {
  const raw = (err?.message ?? "").trim();
  const code = codeFromMessage(raw);
  if (code) return fail(code, humanise(code), CODE_STATUS[code]);
  return fail("INTERNAL_ERROR", "Something went wrong.", 500);
}

/**
 * Repositories throw a DataError carrying a stable code. Routes wrap their
 * mutations and hand the caught value here, so one mapping serves every
 * route and both drivers produce identical HTTP responses.
 *
 * Anything unrecognised is a 500 with no detail leaked — the real error goes
 * to the server log, never to the client.
 */
/*
 * ⚠️  THE REFUND REFUSALS A LEARNER NEEDS TO UNDERSTAND (264). The rule
 *     below — curated copy only, never the driver's text — stands: that text
 *     can carry amounts and internals. But 264 refuses a learner's refund for
 *     specific, explainable reasons, and every one of them reached the learner
 *     as "That conflicts with the current state". So each known refusal is
 *     matched by its wording and replaced with a sentence written for a
 *     learner. Nothing from the database is passed through.
 */
const CONFLICT_COPY: ReadonlyArray<readonly [RegExp, string]> = [
  [/no refund is due, and there is no seat to give up/, "This class has already begun or been taught, so no refund is due and there is no seat to give up."],
  [/no refund is due/, "No refund is due for this class under the terms you agreed."],
  [/a learner's refund is set by the policy, not chosen/, "Refunds are worked out from the class's terms, so a different amount cannot be asked for."],
  [/this refund could not be classified/, "We could not work out which refund applies, so nothing was changed. Contact support and we will sort it out."],
  [/has not been cancelled and its partner has not missed it/, "This class has not been cancelled and its partner has not missed it, so it cannot be refunded as a class that did not happen."],
  [/has not finished, so no part of it has gone undelivered/, "This class has not finished yet, so no part of it can be reported as undelivered."],
  [/already been refunded or is on its way/, "What this order is owed has already been refunded, or is on its way."],
  [/is under way, so there is nothing to refund/, "This class is under way, so there is nothing to refund right now."],
  // Checkout's refusals (10 Oct 2026, found on Supabase QA). The checkout PAGE
  // shows a receipt instead, so these reach a learner from a stale tab or a
  // second click — exactly when "conflicts with the current state" reads as a
  // failed payment. Three, because they are three different situations: a
  // seat paid for (not "in full": a parts buyer did not pay the whole price),
  // an order settled by a refund or chargeback (nothing was paid "just now"),
  // and 267's ₹0 case — every part picked is free — where nothing was paid at all.
  [/this seat is already paid for/, "You have already paid for your place in this class, so there is nothing more to pay. Your receipt is in Your payments."],
  [/this order is settled and cannot be paid again/, "Your order for this class has already been settled, so it cannot be paid for again here. Nothing was charged just now. Your payments shows where it stands."],
  [/there is nothing left to pay for/, "The parts you would be paying for are free, so there is nothing to pay. Nothing was charged."],
];

export function curatedConflict(message: unknown): string | null {
  if (typeof message !== "string") return null;
  return CONFLICT_COPY.find(([re]) => re.test(message))?.[1] ?? null;
}

export function failFromError(e: unknown) {
  const code =
    typeof e === "object" && e !== null && "code" in e
      ? String((e as { code: unknown }).code)
      : null;

  if (code === "CONFLICT") {
    const curated = curatedConflict((e as { message?: unknown }).message);
    if (curated) return fail(code, curated, CODE_STATUS[code]);
  }

  if (code && code in CODE_STATUS && code !== "INTERNAL_ERROR") {
    // Always the curated copy, never the DataError's own message: that
    // message is the raw driver text and can carry constraint names and
    // other internals a client has no business seeing. Routes that need a
    // more specific explanation (a rejected profile link, say) call fail()
    // directly with their own wording.
    return fail(code, humanise(code), CODE_STATUS[code]);
  }

  // Every unhandled failure gets an id, and the id goes to BOTH the log and
  // the caller. Without it a support conversation starts with "roughly when,
  // and what did it say?" — which is a question nobody can answer usefully.
  const correlationId = newCorrelationId();
  reportError(e, { correlationId, where: "api" });

  return NextResponse.json(
    {
      ok: false,
      error: {
        code: "INTERNAL_ERROR",
        message: "Something went wrong. Quote this if you get in touch.",
        correlationId,
      },
    },
    { status: 500 }
  );
}

/**
 * Exported for `payments/checkoutReadinessGuard.test.ts`, which asserts that
 * the refusal shown to a learner names no environment variable. That is a
 * property of this copy, so it has to be assertable on this copy.
 */
export function humanise(code: string) {
  switch (code) {
    case "UNAUTHENTICATED": return "Sign in required.";
    /*
     * ⚠️  OMITTING THIS CASE WOULD HAVE UNDONE THE FIX IT BELONGS TO.
     *
     *     `failFromError` always uses this copy and DISCARDS the
     *     DataError's own message — deliberately, because that message can
     *     carry driver text and constraint names. So the careful sentence
     *     `assertPaymentsOn` passes to `new DataError(...)` never reaches
     *     anybody; without a case here the learner is told "Request could
     *     not be completed."
     *
     *     For a payment refusal that is actively harmful: someone who is
     *     not told "nothing has been charged" will assume the charge may
     *     have gone through, and either retry and fear a double charge, or
     *     wait for a seat they do not have. The one fact that has to
     *     survive is that no money moved.
     *
     *     Nothing names an environment variable. `blockedBy` does, and it
     *     goes to the server log only.
     */
    case "PAYMENTS_NOT_CONFIGURED":
      return "Payments are temporarily unavailable. Nothing has been charged — " +
        "please try again shortly.";
    // 285: Cashfree will not open an order without the payer's mobile number.
    case "PHONE_REQUIRED_FOR_PAYMENT":
      return "Add a mobile number to your account to pay. Nothing has been charged.";
    // 285: the admin console's provider switch. The route gives the specific reason.
    case "GATEWAY_NOT_IMPLEMENTED": return "That payment provider is not built yet.";
    case "GATEWAY_NOT_VERIFIED": return "That payment provider has not passed a check in the last 7 days.";
    case "GATEWAY_NOT_READY": return "That payment provider is not configured in this environment.";
    case "FORBIDDEN": return "You do not have permission to do that.";
    case "ROLE_NOT_HELD": return "You do not hold that role.";
    case "CANNOT_SELF_GRANT": return "An admin cannot grant the admin role to themselves.";
    case "CANNOT_REVOKE_SELF": return "You cannot revoke your own role.";
    case "ROLE_ALREADY_REQUESTED": return "You have already requested this role.";
    case "FEATURE_DISABLED": return UNAVAILABLE_MESSAGE;
    /*
     * Without this case the fallback answers "Request could not be
     * completed." — the exact failure this file's own header warns
     * about. The FAQ service throws this code, and both FAQ routes
     * pre-check so the creator normally gets a sentence naming what was
     * found; this is the path where a future caller reaches the service
     * directly. Somebody told only "could not be completed" after typing
     * a phone number will retype it, not remove it.
     *
     * ⚠️  IT IS ALSO THE PATH FOR A POSTGRES REFUSAL. Migration 216 puts
     *     a conservative version of the same rule on a trigger over
     *     `faq_entries`, raising `CONTACT_DETAILS_NOT_ALLOWED: …`, which
     *     `codeFromMessage` picks out of the driver's message. So a POST
     *     sent straight at PostgREST, past every line of TypeScript in
     *     this repository, still comes back as this 422 rather than a
     *     500 with a correlation id.
     */
    case "CONTACT_DETAILS_NOT_ALLOWED":
      return "Remove the phone number, email address or social handle. " +
        "People reading this have not joined yet, so contact has to stay on the platform.";
    case "REASON_REQUIRED": return "A reason is required for this action.";
    case "UNKNOWN_FLAG": return "No such feature flag.";
    case "UNKNOWN_VERTICAL": return "No such vertical.";
    case "VERTICAL_DORMANT": return "That vertical is not currently available.";
    case "PHONE_ALREADY_USED": return "That phone number is already verified on another account.";
    case "PHONE_VERIFICATION_REQUIRED":
      return "Verify your phone number before applying as a Learning Partner.";
    case "RIGHTS_CONFIRMATION_REQUIRED":
      return "Confirm that you have the rights to offer this recording for download.";
    case "RECORDING_UNAVAILABLE":
      return "This recording is no longer available for a download offer.";
    case "DOWNLOAD_COMMERCE_NOT_CONFIGURED":
      return "Set a price and licence before approving or selling this recording download.";
    case "RETENTION_NOT_CONFIGURED":
      return "Set a recording retention period before publishing a recording.";
    case "NOT_FOUND": return "Not found.";
    case "CONFLICT": return "That conflicts with the current state.";
    case "VERSION_CONFLICT": return "Someone saved a newer version first. Reload it before trying again.";
    case "CONFIGURATION_REQUIRED": return "Complete the required finance configuration before trying this action again.";
    case "CATEGORY_INACTIVE":
      return "Activate this learning category before creating or enabling a track in it.";
    case "CATEGORY_IN_USE":
      return "Disable the active tracks in this learning category before turning the category off.";
    case "TRACK_EXISTS":
      return "A learning track already uses that key. Choose a different key.";
    case "INVITE_EXPIRED": return "This invite link has expired.";
    case "INVITE_LIMIT_REACHED": return "You have sent too many invites today. Try again tomorrow.";
    case "ALREADY_JOINED": return "You have already joined this campaign.";
    case "CAMPAIGN_CLOSED": return "This campaign is no longer accepting learners.";
    case "NO_ELIGIBLE_OWNER":
      return "Another learner must pay for a seat before you can hand over this pool.";
    // ── 265. Who teaches a pool. Each says what is still possible. ──────
    case "OWN_POOL":
      return "You are in this pool as a learner, so another partner teaches it. To teach it yourself, leave the pool first.";
    case "POOL_DEADLINE_PASSED":
      return "This pool reached its deadline, so it has closed. Nobody was charged.";
    case "CREATOR_CHOOSES_PARTNER":
      return "The person who started this pool chooses who teaches it. Offer to teach it instead, with your plan.";
    case "PARTNER_NOT_ELIGIBLE":
      return "That person is not eligible to teach this pool's track yet. Check the username, or invite someone else.";
    case "CAMPAIGN_FIELD_PROTECTED":
      return "That change has to go through the pool's own controls. Nothing was changed.";
    case "SENSITIVE_CONTEXT":
      return "Remove confidential, proprietary or credential-like information and reframe the request around skills, public context and your own experience.";
    case "PRICE_ABOVE_BUDGET": return "That price is above the learner’s stated maximum budget.";
    // Says what this partner does, not what our rule is. A learner who
    // reaches this has asked an exam qualifier a workplace question — the
    // useful reply names the mismatch, not the check that caught it.
    // Names what is missing rather than saying "not supported", because the
    // administrator asked for something reasonable that we have not built.
    // Says what will happen instead, rather than what was refused.
    case "CASH_REQUIRED":
      return "This one goes back to the original payment method, not to credit — the class did not go ahead.";
    case "INSUFFICIENT_CREDIT":
      return "That is more credit than your balance holds.";
    // Nobody should ever see this: the ledger is append-only by trigger, so
    // reaching it means code attempted something no path should.
    case "LEDGER_APPEND_ONLY":
      return "Something went wrong recording that. Nothing has changed — please try again.";
    // Names the obstacle and who can move it — the mentor owns the terms.
    case "REFUND_POLICY_MISMATCH":
      return "This class is sold under refund terms the institution does not accept. Ask the partner to publish it under the institution's terms, or attach a different class.";
    case "NOT_IMPLEMENTED":
      return "That way of joining is not available yet. Use an open code or an approval queue for now.";
    // Says nothing about WHY. See the note on the code itself.
    case "JOIN_CODE_INVALID":
      return "That code is not valid. Check it with whoever gave it to you — they may need to issue a new one.";
    case "NOT_INSTITUTION_STAFF":
      return "They do not work at this institution yet. Add them as staff first, then you can put them in charge of a batch.";
    case "ADVISORY_NOT_OFFERED":
      return "This partner does not take career and workplace requests. They teach and coach in their own field — book a class with them instead.";
    case "VERIFICATION_PENDING": return "Your mentor verification is still pending.";
    case "ACKNOWLEDGEMENT_REQUIRED":
      return "A serving-government submission needs an explicit conduct-rule acknowledgement before approval.";
    case "TITLE_IMMUTABLE": return "The verified title cannot be changed once approved.";
    case "ALREADY_REVIEWED": return "This submission has already been reviewed.";
    case "SELF_REVIEW": return "An admin cannot review their own verification submission.";
    // Interpolated from the constant, not spelled out: this string still
    // said "4" after migration 115 raised the cap to 8.
    case "LINK_LIMIT_REACHED": return `You already have the maximum of ${MAX_PROFILE_LINKS} profile links.`;
    // ── Result release (122) ──────────────────────────────────────────
    case "ALREADY_RELEASED":
      return "Results for this run have already been released, and that cannot be undone.";
    // ── Assessment share links (121) ──────────────────────────────────
    case "LINK_EXPIRED":
      return "This test link has expired. Ask whoever shared it for a new one.";
    case "LINK_EXHAUSTED":
      return "This test link has been used by as many people as it allows.";
    // ── Exam integrity (120) ──────────────────────────────────────────
    case "ATTEMPT_EXPIRED":
      return "Your time for this attempt has run out. Answers you saved were kept and graded.";
    case "QUESTION_NOT_IN_ATTEMPT":
      return "That question is not on your paper.";
    case "JOIN_WINDOW_CLOSED":
      return "This class has started and joining is closed right now. The Learning Partner can open it.";
    case "NO_CHAPTERS":
      return "This class is not split into parts, so it is sold as a whole.";
    case "NOTHING_REMAINING":
      return "Every part of this class has finished, so there is nothing left to join.";
    case "VERIFICATION_REQUIRED": return "Get verified first — this applies regardless of price.";
    case "OTP_RATE_LIMITED": return "Too many codes requested for that number. Try again in an hour.";
    case "OTP_NOT_FOUND": return "Request a code first.";
    case "OTP_EXPIRED": return "That code has expired. Request a new one.";
    case "OTP_INCORRECT": return "That code is not correct.";
    case "OTP_TOO_MANY_ATTEMPTS": return "Too many incorrect attempts. Request a new code.";
    case "SMS_SEND_FAILED": return "Could not send the code. Try again shortly.";
    case "SESSION_CLOSED": return "This session is no longer open to join.";
    case "EXTERNAL_DELIVERY_NOT_RELEASED":
      return "Class video unlocks 30 minutes before the scheduled start.";
    case "EXTERNAL_DELIVERY_EXPIRED":
      return "This class video window has ended. Check the class page for the next step.";
    case "SESSION_FULL": return "This session is full.";
    // 267. Says what happened and that no money moved; a "session is full"
    // here would leave a pool member wondering where their kept place went.
    case "SEAT_HOLD_LAPSED":
      return "The time we kept your place ran out, and the class has filled since. Nothing was charged.";
    case "SESSION_NOT_STARTED": return "A session cannot be completed before it has started.";
    case "SESSION_NOT_COMPLETED": return "You can review a session once it has finished.";
    case "ATTENDANCE_REQUIRED": return "Only learners who attended can leave a review.";
    case "FLOOR_NOT_REACHED": return "Not enough learners have joined to run this yet.";
    case "FREE_SESSION_LIMIT_REACHED": return "You already have 3 free sessions running. Complete one first.";
    case "INVALID_SCHEDULE": return "Choose a start time in the future.";
    case "RESCHEDULE_LIMIT_REACHED": return "This session has already been moved twice. Cancel it instead.";
    case "SESSION_ALREADY_COMPLETED": return "A completed session cannot be changed.";
    case "SESSION_CANCELLED": return "This session has been cancelled.";
    case "SESSION_NO_SHOW": return "This session is flagged as a mentor no-show and cannot be completed.";
    case "INVALID_TRANSITION": return "That is not a valid change for a session in this state.";
    case "NOT_A_PARTICIPANT": return "You were not part of that session.";
    case "OFFER_EXPIRED": return "That waitlist offer has expired and passed to the next person.";
    case "INVALID_REPORT": return "That report is not valid.";
    case "BLOCKED": return "You cannot join this mentor's sessions.";
    case "SEPARATION_OF_DUTIES":
      return "You are a party to this session, so you cannot decide its dispute. Ask another admin.";
    case "NOT_A_PAYER": return "Only a learner who paid for this session can dispute it.";
    // "Payment stage" for `session_deliverables` everywhere a person reads it
    // (9 Oct: one name per concept; "milestone" and "tranche" were both it).
    case "DISPUTE_OPEN": return "That payment stage is disputed, so its share is held until the dispute is resolved.";
    case "PAYOUTS_HELD": return "This mentor's payouts are held while a recovery case is open.";
    case "WINDOW_CLOSED": return "The dispute window for this payment stage has passed.";
    // ── 255. Marking a part delivered. Each says what has to happen first,
    //     because the partner reading it can usually make it happen.
    case "TOO_EARLY":
      // Covers both rules: the class (255) or, when the milestone names one,
      // the part (258) has not started.
      return "This has not started yet. A payment stage can be marked delivered only after the teaching it covers has begun and you have taught it.";
    case "NO_DELIVERY_EVIDENCE":
      return "There is no record of you in this class's live room since this began, so it cannot be marked delivered. Open the room and teach it, then mark it.";
    case "CLASS_DID_NOT_RUN":
      return "This class was cancelled or did not run, so nothing in it can be marked delivered.";
    case "DELIVERY_TIME_INVALID":
      return "A delivery is recorded at the moment it is marked. It cannot be backdated, future-dated or moved.";
    // Admin-facing (release console). States that nothing moved.
    case "CLASS_NOT_OVER":
      return "This class has not reached its scheduled end, so nothing has been released to the partner. Try again once it is over.";
    case "DELIVERY_UNPROVEN":
      return "This part was marked delivered before the teaching it covers began, so its payout is held for review. Nothing has been released.";
    // 256. Says which doors are the right ones and that nothing moved.
    case "SESSION_FIELD_PROTECTED":
      return "That change has to go through the class's own controls — reschedule, cancel, open the room or complete. Nothing was changed.";
    // 258.
    case "PART_NOT_IN_CLASS":
      return "That part belongs to a different class. Nothing was changed.";
    case "PART_LINK_LOCKED":
      return "This class has already begun, so the part a payment stage covers can no longer be changed.";
    // 266. Each says what is still possible and that nothing moved.
    case "PAYMENT_STAGES_LOCKED_BEGUN":
      return "This class has begun, so its payment stages are settled. Nothing was changed.";
    case "PAYMENT_STAGES_LOCKED_DELIVERED":
      return "A payment stage of this class has been marked delivered or disputed, so the stages are settled. Nothing was changed.";
    case "PAYMENT_STAGES_LOCKED_PAID":
      return "A learner has paid for this class with these payment stages, so you can add a stage but not rename, move or remove one. To change one, contact support. Nothing was changed.";
    case "PAYMENT_STAGE_LIMIT":
      return "A class can have at most 12 payment stages.";
    case "PAYMENT_STAGE_FIELD_PROTECTED":
      return "Payment stages change only through the class's own payment-stage controls. Nothing was changed.";
    case "KYC_REQUIRED": return "The mentor's payout account has not cleared KYC at the gateway yet.";
    case "PAYMENT_REQUIRED": return "This seat needs payment before it is confirmed.";
    case "AMOUNT_MISMATCH": return "The gateway reported a different amount. Nothing was moved.";
    // 267. Refused before anything was written, so it says so — and who
    // sorts it, because a retry will not.
    case "PAYMENT_REFERENCE_MISSING":
      return "This refund can't be sent automatically because the payment's reference hasn't reached us. Nothing has changed — contact support and finance will sort it.";
    case "NON_DELIVERY_REFUND_IS_MANDATORY":
      return "A refund policy cannot withhold money for a session that did not happen.";
    case "TIER_NOT_ALLOWED": return "That refund tier is not available to this mentor.";
    case "POLICY_FROZEN":
      return "The refund terms agreed at checkout cannot be changed.";
    case "SCOPE_REQUIRED":
      return "Your admin account does not have the scope for this. Ask a platform admin.";
    case "CANNOT_SCOPE_SELF":
      return "You cannot change your own admin scopes. Ask another platform admin.";
    case "SEAT_ALREADY_PAID":
      return "That seat is already paid for.";
    case "CANNOT_RECOVER_SELF":
      return "You cannot recover your own account. Ask another platform admin.";
    // 260 made this reachable from the ordinary "create a class" form, so it
    // leads with the rule rather than the refusal.
    case "NOT_VERIFIED_IN_DOMAIN":
      return "You can publish only in a track you are verified in. Apply for this one, and keep publishing in the ones you already hold.";
    // Says what still works, not just what does not. A mentor reading this
    // needs to know their sold classes are unaffected — otherwise they
    // reasonably assume everything has stopped and stop turning up.
    case "PUBLISHING_RESTRICTED":
      return "New classes are paused while your delivery record is reviewed. Classes you have already sold are unaffected — please keep running them, and contact us to have this looked at.";
    case "TOPIC_NOT_ALLOWED":
      return "That topic has been withdrawn. Try a different wording.";
    case "RATE_LIMITED":
      return "Too many attempts. Wait a moment and try again.";
    case "CERTIFICATE_IMMUTABLE":
      return "A certificate cannot be changed once issued. Revoke it and issue a new one.";
    case "QUESTION_CONTENT_NOT_ALLOWED":
      return "Keep the question specific and remove links, contact details, messaging handles or repeated promotional text.";
    /**
     * ⚠️  THIS CODE HAD NO CASE AND FELL THROUGH TO "Request could not be
     *     completed." — which tells the author nothing they can act on.
     *
     *     Found by a UI journey: publishing a note whose title contained a
     *     13-digit number was refused with exactly that string, while the
     *     question endpoint explained the identical rule properly one case
     *     above. Same guard, two very different experiences, and the note
     *     author was left to guess.
     *
     *     The code is shared by notes, offline-consulting requests, profile
     *     links and search queries, so the wording names the CONTENT
     *     problem rather than any one surface — and says why, because "not
     *     allowed" without a reason reads as a bug rather than a rule.
     */
    case "OFFPLATFORM_CONTACT_NOT_ALLOWED":
      return "Remove phone numbers, email addresses, links or messaging handles. Arranging sessions off the platform leaves both sides without the payment protection and the record that make this work.";
    // ── Creator-authored FAQ (214) ──────────────────────────────────
    case "FAQ_LIMIT_REACHED":
      return "You already have 15 questions here. Remove one to add another.";
    // Says what is still possible. "Locked" on its own reads as "the FAQ
    // is closed", and the creator would stop rather than add the answer
    // the next person needs.
    case "FAQ_LOCKED_AFTER_PAYMENT":
      return "Somebody has already paid having read this answer, so it stays as written. You can still add a new question.";
    case "FAQ_USE_SYSTEM_ENTRY":
      return "Refunds, payment and price are answered for you at the top of this section, from the terms actually in force. Ask something only you can answer.";
    case "DUPLICATE_QUESTION": return "That question has already been asked for this class.";
    case "OPEN_QUESTION_LIMIT": return "Wait for one of your open questions to be answered before asking another.";
    case "QUESTION_CAP_REACHED": return "This class has reached its pre-join question limit.";
    case "PREJOIN_QUESTIONS_CLOSED": return "The class creator has closed new questions before joining.";
    case "ALREADY_A_PARTICIPANT": return "You already have a seat. Use the enrolled-learner question form.";
    case "SELF_VOTE_NOT_ALLOWED": return "You cannot upvote your own question.";
    case "QUESTION_HIDDEN": return "That question is hidden and cannot be answered.";
    case "CHAPTER_NOT_IN_SESSION":
      return "One of those chapters is not part of this session. Nothing was quoted.";
    case "CHAT_DISABLED":
      return "The mentor has turned chat off for this session.";
    case "CHAT_READ_ONLY":
      return "Chat is read-only right now. You can see what has been said, but not add to it.";
    case "CHAT_REPLIES_DISABLED":
      return "Replies are off for this session. You can still post your own message.";
    case "CHAT_COOLDOWN":
      return "Slow mode is on. Wait a moment before sending another message.";
    case "REVIEW_ALREADY_ANSWERED":
      return "You have already replied to this review. A reply is one-off, so it stays as written.";
    case "TOO_MANY_ACTIVE_SESSIONS":
      return "You have as many sessions in flight as your record allows. Complete one, and the cap rises.";
    case "SCHEDULE_CONFLICT":
      return "That clashes with another of your sessions, including the buffer either side.";
    case "MILESTONES_ALREADY_DELIVERED":
      return "You have already marked a payment stage delivered, so this is a cancellation rather than a withdrawal.";
    case "SHARES_MUST_TOTAL_10000":
      return "Co-mentor shares must leave the lead a share and total 100% exactly.";
    case "ADULT_CONFIRMATION_REQUIRED":
      return "Nearby learning circles are currently available only to adults who explicitly opt in.";
    case "CIRCLE_PROFILE_REQUIRED":
      return "Create and enable your learning-circle profile first.";
    case "CANDIDATE_NOT_AVAILABLE":
      return "That learner is no longer available under your current matching criteria.";
    /**
     * ⚠️  THIS ONE WAS FALLING THROUGH TO "Request could not be completed."
     *
     *     `save_profile_focus` (102) raises `ONBOARDING_ANSWER_REQUIRED:<key>`
     *     when a required adaptive question has no answer, and it is
     *     reachable from `/settings/profile` — the profile editor can enable
     *     Save in the window before those questions have loaded. So a learner
     *     saving their own profile could be told nothing but "Request could
     *     not be completed.", about a question the page had not drawn yet.
     *
     *     The editor now holds the button until the questions for the chosen
     *     field arrive, which is the real fix. This is the second line of
     *     defence: if the refusal happens anyway, it says what kind of thing
     *     is missing rather than nothing at all.
     */
    case "ONBOARDING_ANSWER_REQUIRED":
      return "One of the questions for that field still needs an answer.";
    /**
     * ⚠️  BOTH OF THESE WERE MEASURED FALLING THROUGH TO THE DEFAULT.
     *
     *     They are the two most ordinary refusals a first-time visitor can
     *     produce, and both arrived as "Request could not be completed." —
     *     which names no cause and suggests no action.
     *
     *     Phone OTP signs you in, it does not sign you up, so the only useful
     *     answer is "create an account first". Told to retry instead, a
     *     person would retype a number that was never wrong.
     *
     *     ⚠️  A `CONFLICT` case was added here too and was DEAD CODE — line
     *         139 already handles it and wins the switch. TypeScript does not
     *         report a duplicate `case`, so it looked like it worked. The
     *         generic "That conflicts with the current state." is left in
     *         place deliberately: `CONFLICT` is shared by many callers, and
     *         only the caller knows WHICH value collided. The two screens
     *         that can produce a username clash name the field themselves.
     */
    case "ACCOUNT_NOT_FOUND":
      return "That number does not have an account yet. Sign up first, then you can sign in with a code.";
    // ── LeadOps (215) ─────────────────────────────────────────────────
    // Names WHOSE decision it was. "You do not have permission" would
    // invite the reader to go and ask somebody for permission, and there
    // is nobody who can give it.
    case "LEAD_SUPPRESSED":
      return "This person asked not to be contacted again, so nothing further can be logged against them. Only they can lift that.";
    case "SOURCE_DISABLED":
      return "That source is configured but has not been approved to run. Switch it on from the sources list first.";
    case "WEBHOOK_SIGNATURE_INVALID":
      return "That request could not be verified.";
    // 422. Raised by 215 and by the live-recording control (202); both
    // mean the same thing — a recording without the moment consent was
    // captured is not storable.
    case "RECORDING_CONSENT_REQUIRED":
      return "A recording cannot be attached without the moment consent was captured.";
    case "CONSENT_REQUIRED":
      return "That needs an explicit consent record before it can be saved.";
    default: return "Request could not be completed.";
  }
}
