/**
 * ═══════════════════════════════════════════════════════════════════════
 *  SESSION SERVICE — the delivery half of the product
 * ═══════════════════════════════════════════════════════════════════════
 *  A campaign used to end at `mentor_accepted` and stop. This is what
 *  happens next: confirm into a session, enrol, attend, complete, rate.
 *
 *  ⚠️  NO PAYMENT CODE, DELIBERATELY. A free session (price 0) runs the
 *      entire lifecycle and builds real reputation with no order, no
 *      escrow and no gateway. That is what makes a pilot possible before
 *      any payment integration exists — and it is the point of F29's
 *      six-month free onboarding phase. Paid seats are created as
 *      `reserved`; the payment step will attach there and nowhere else.
 *
 *  Money is integer paise. `pricePaise === 0` IS free; there is no second
 *  boolean to drift out of sync with it.
 */
import { randomUUID } from "crypto";
import { serviceStore, store, DataError } from "@/lib/db";
import type { Session, SessionSummary } from "@/lib/db";
import { isEnabled, isVerticalEnabled } from "@/lib/config/flags";
import { notify, notifyAll } from "@/lib/notifications/service";
import { describeFindings, scanForOffPlatformContact } from "./contentScan";

/** F29 scenario 5: a mentor may run at most 3 free sessions at once. */
export const MAX_ACTIVE_FREE_SESSIONS = 3;
const SESSION_DUPLICATE_WINDOW_MS = 2 * 60_000;
/** Ratings are only meaningful with volume — mirrored in get_public_mentor. */
export const MIN_RATINGS_FOR_AVERAGE = 5;

/**
 * `general` is the open track (129, 274): an ACTIVE partner role is enough
 * there, no credential. Every other track needs a verified title here, and
 * 260's trigger then asks `assert_can_publish_in` for the track itself.
 */
async function assertVerifiedMentor(userId: string, verticalKey: string): Promise<void> {
  if (verticalKey === "general") {
    const memberships = await store().identity.getMemberships(userId);
    if (memberships.some((m) => m.role === "mentor" && m.status === "active")) return;
  }
  const mentor = await store().identity.getMentorProfile(userId);
  if (!mentor?.verifiedTitle) {
    throw new DataError(
      "VERIFICATION_REQUIRED",
      "Verification applies regardless of price — a free session still puts you in front of learners."
    );
  }
}

// `null`, not a stand-in: each template owns its fallback. This returned
// "Your mentor" for EVERYONE, so a nameless learner asking to join read
// "Your mentor has asked to join…", and a confirmation read "with Your
// mentor." mid-sentence.
async function displayName(userId: string): Promise<string | null> {
  const p = await serviceStore().identity.getProfile(userId);
  return p?.fullName ?? null;
}

/**
 * A verified mentor publishes a session directly — the F29 marketing path.
 * Typically free: it is how a newly verified mentor with no audience earns
 * their first credibility.
 */
export async function createSession(input: {
  mentorId: string;
  title: string;
  verticalKey: string;
  description: string | null;
  pricePaise: number;
  mode: Session["mode"];
  language: Session["language"];
  scheduledAt: string;
  durationMinutes: number;
  timezone: string;
  floorLearners: number;
  capacity: number;
  experienceType?: import("@/lib/db").ExpertiseExperienceType;
  /** 148. Absent means public, so every existing caller is unchanged. */
  visibility?: import("@/lib/db").SessionVisibility;
}): Promise<SessionSummary> {
  // Verification first, and the message says why price is irrelevant to it.
  await assertVerifiedMentor(input.mentorId, input.verticalKey);

  if (!(await isVerticalEnabled(input.verticalKey))) {
    throw new DataError("VERTICAL_DORMANT", `${input.verticalKey} is not currently available`);
  }

  const free = input.pricePaise === 0;
  if (free && !(await isEnabled("enableFreeSessions"))) {
    throw new DataError("FEATURE_DISABLED", "Free sessions are switched off.");
  }

  /**
   * 148. Asking for a private class while the control is off is REFUSED, not
   * quietly downgraded to public.
   *
   * A teacher who chose "only my students" and got a class the whole
   * internet can see would have no way to know, and the first they would
   * learn of it is a stranger in the room. Fail closed means refusing the
   * request, not granting a weaker version of it.
   */
  if ((input.visibility ?? "public") !== "public" && !(await isEnabled("enableSessionVisibility"))) {
    throw new DataError("FEATURE_DISABLED", "Private and unlisted classes are switched off.");
  }
  if (new Date(input.scheduledAt).getTime() <= Date.now()) {
    throw new DataError("VALIDATION_FAILED", "Schedule the session in the future.");
  }

  const data = store();
  const duplicate = (await data.sessions.listForMentor(input.mentorId)).find((session) =>
    ["scheduled", "confirmed", "live"].includes(session.status)
    && session.title.trim().toLowerCase() === input.title.trim().toLowerCase()
    && session.verticalKey === input.verticalKey
    && Date.parse(session.scheduledAt) === Date.parse(input.scheduledAt)
    && session.pricePaise === input.pricePaise
    && session.durationMinutes === input.durationMinutes
    && Math.abs(Date.now() - Date.parse(session.createdAt)) <= SESSION_DUPLICATE_WINDOW_MS
  );
  // A retry after a successful publish returns that class instead of creating
  // a second card. The form's synchronous lock covers the double-click gap.
  if (duplicate) return duplicate;

  if (free && (await data.sessions.activeFreeCount(input.mentorId)) >= MAX_ACTIVE_FREE_SESSIONS) {
    throw new DataError("FREE_SESSION_LIMIT_REACHED");
  }

  const id = randomUUID();
  await data.sessions.create({
    id,
    mentorId: input.mentorId,
    title: input.title,
    verticalKey: input.verticalKey,
    description: input.description,
    pricePaise: input.pricePaise,
    mode: input.mode,
    language: input.language,
    scheduledAt: input.scheduledAt,
    durationMinutes: input.durationMinutes,
    timezone: input.timezone,
    floorLearners: input.floorLearners,
    capacity: input.capacity,
    createdAt: new Date().toISOString(),
    experienceType: input.experienceType ?? "class",
    visibility: input.visibility ?? "public",
  });

  // ⚠️  V17 FIX: `contentScan.ts` (off-platform payment solicitation
  //     scanning) was written, tested and documented as the mitigation for
  //     unscanned session titles/descriptions — but never actually called
  //     anywhere. Warns, never blocks: a false positive costs a mentor
  //     their listing, so this only routes to the existing admin audit
  //     view rather than refusing publication.
  const findings = scanForOffPlatformContact(input.title, input.description);
  if (findings.length > 0) {
    await serviceStore().audit.write({
      actorId: input.mentorId,
      actorRole: "mentor",
      action: "session.content_flagged",
      entityType: "session",
      entityId: id,
      reason: describeFindings(findings),
      metadata: { findings },
    });
  }

  const summary = await data.sessions.summary(id);
  if (!summary) throw new DataError("INTERNAL_ERROR", "session vanished after creation");
  return summary;
}

/**
 * I4 — a verified mentor publishes N independently-scheduled classes from
 * one definition.
 *
 * ⚠️  NO VERIFIED-MENTOR CHECK HERE, UNLIKE `createSession`. That check
 *     exists in this file because ordinary session creation is a plain
 *     table insert with nothing else standing between a caller and the
 *     row. `create_series` is a security-definer RPC that calls
 *     `assert_can_publish_in` itself — re-deriving that gate here would be
 *     a second implementation of the one rule most likely to drift.
 */
export async function createSeries(input: {
  mentorId: string;
  title: string;
  verticalKey: string;
  cadence: "daily" | "weekly" | "fortnightly";
  occurrences: number;
  pricePaise: number;
  firstAt: string;
  durationMinutes: number;
  timezone: string;
  floorLearners: number;
  capacity: number;
}): Promise<{ seriesId: string; sessionsCreated: number; firstSessionId: string | null }> {
  if (!(await isVerticalEnabled(input.verticalKey))) {
    throw new DataError("VERTICAL_DORMANT", `${input.verticalKey} is not currently available`);
  }
  // create_series does not itself check this — mirroring createSession's
  // own guard, which exists for the identical reason.
  if (new Date(input.firstAt).getTime() <= Date.now()) {
    throw new DataError("VALIDATION_FAILED", "Schedule the first class in the future.");
  }

  const data = store();
  const created = await data.community.createSeries({
    title: input.title,
    verticalKey: input.verticalKey,
    cadence: input.cadence,
    occurrences: input.occurrences,
    pricePaise: input.pricePaise,
    firstAt: input.firstAt,
    durationMinutes: input.durationMinutes,
    timezone: input.timezone,
    floorLearners: input.floorLearners,
    capacity: input.capacity,
  });

  // create_series returns only a count, not the occurrence ids — read them
  // back so the caller has somewhere to send the mentor.
  const occurrences = await data.sessions.listBySeries(created.seriesId);

  return {
    seriesId: created.seriesId,
    sessionsCreated: created.sessionsCreated,
    firstSessionId: occurrences[0]?.id ?? null,
  };
}

/**
 * The occurrences of a series still worth buying — status scheduled or
 * confirmed, and not yet started. Mirrors `series_summary`'s own
 * `remaining`/`next_at` filter exactly, so a learner's total never
 * disagrees with what discovery already showed them.
 */
export function remainingOccurrences(occurrences: readonly SessionSummary[]): SessionSummary[] {
  const now = Date.now();
  return occurrences
    .filter((s) => (s.status === "scheduled" || s.status === "confirmed") &&
      new Date(s.scheduledAt).getTime() > now)
    .sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime());
}

/**
 * Turn an accepted campaign into a scheduled session and tell everyone.
 *
 * Free pools confirm on HEADCOUNT — a pot of zero can never cross a money
 * threshold, which is exactly why the money marker was the wrong gate.
 */
export async function confirmCampaign(input: {
  campaignId: string;
  scheduledAt: string;
  durationMinutes: number;
  timezone: string;
  mode: Session["mode"];
}): Promise<SessionSummary> {
  if (new Date(input.scheduledAt).getTime() <= Date.now()) {
    throw new DataError("VALIDATION_FAILED", "Schedule the session in the future.");
  }

  const data = store();
  const result = await data.sessions.confirmFromCampaign(input);

  const summary = await data.sessions.summary(result.sessionId);
  if (!summary) throw new DataError("INTERNAL_ERROR", "session vanished after confirmation");

  const memberIds = await data.sessions.participantIds(result.sessionId);
  const mentorName = await displayName(summary.mentorId);

  // ── EVENT: session_confirmed ── one per member, deduped by entity id.
  // A free session says nothing about payment, because there is none.
  await notifyAll(memberIds, (userId) => ({
    userId,
    eventType: "session_confirmed",
    entityId: result.sessionId,
    payload: {
      sessionTitle: summary.title,
      scheduledAt: summary.scheduledAt,
      timezone: summary.timezone,
      mentorName,
      free: summary.free,
      pricePaise: summary.pricePaise,
      // 265. Members get a window, not the 15-minute checkout hold, and are told when it ends.
      seatHeldUntil: result.membersPayBy,
    },
  }));

  return summary;
}

/**
 * Join a published session. Idempotent; refuses a full or past session.
 *
 * Paid seats may be reserved only by the payment workflow. A reservation is
 * not access: live-room access requires the seat to become confirmed after a
 * verified capture. The internal option is deliberately not exposed by the
 * HTTP route.
 */
export async function enrol(
  sessionId: string,
  userId: string,
  options: { allowPaidReservation?: boolean } = {},
): Promise<SessionSummary> {
  const data = store();
  const summary = await data.sessions.summary(sessionId);
  if (!summary) throw new DataError("NOT_FOUND", "no such session");

  /**
   * ⚠️  `confirmed` IS JOINABLE. THIS ACCEPTED ONLY `scheduled`, WHICH MEANT
   *     A CLASS STOPPED TAKING LEARNERS THE MOMENT IT SUCCEEDED.
   *
   *     `confirmed` is the state a session reaches when its learner floor
   *     is met. It is still in the future and may have most of its seats
   *     free — session 001 in the demo set is confirmed with 2 of 10 taken
   *     — and every other joinability check in this codebase treats the two
   *     states as one pair:
   *
   *       joinWaitlist          status not in (scheduled, confirmed) → closed
   *       createPaymentOrder    same pair
   *       create_payment_order  same pair (019)
   *       reconfirmation sweep  status in (scheduled, confirmed)
   *
   *     So this one function was the odd one out, and the consequence is
   *     precise and expensive: you could PAY for a confirmed session but
   *     not take a free seat in one. A pool that reaches its floor could
   *     never grow past it — which is the opposite of what pooling is for.
   *
   *     Found by trying to book a seat on the demo data and getting
   *     SESSION_CLOSED on a class four days away with eight seats free.
   */
  if (summary.status !== "scheduled" && summary.status !== "confirmed") {
    throw new DataError("SESSION_CLOSED");
  }
  if (summary.mentorId === userId) {
    throw new DataError("FORBIDDEN", "You are the mentor for this session.");
  }
  if (!summary.free && !options.allowPaidReservation) {
    throw new DataError("PAYMENT_REQUIRED", "Complete payment before joining this paid class.");
  }
  if (new Date(summary.scheduledAt).getTime() <= Date.now()) {
    throw new DataError("SESSION_CLOSED", "This session has already started.");
  }
  if (summary.seatsLeft <= 0) throw new DataError("SESSION_FULL");

  await data.sessions.enrol(sessionId, userId, summary.free);
  // Resolved by actually joining, not by clicking through a reminder —
  // see 116's own comment. Best-effort: a notification cleanup failure
  // must never undo an enrolment that already succeeded.
  await data.notifications.dismissSessionReminders(userId, sessionId).catch(() => undefined);

  const updated = await data.sessions.summary(sessionId);
  return updated ?? summary;
}

/** The MENTOR records who turned up. Attendance gates rating (F32). */
export async function markAttendance(input: {
  sessionId: string;
  actorId: string;
  present: readonly string[];
  absent: readonly string[];
}): Promise<SessionSummary> {
  const data = store();
  const session = await data.sessions.get(input.sessionId);
  if (!session) throw new DataError("NOT_FOUND", "no such session");
  if (session.mentorId !== input.actorId) throw new DataError("FORBIDDEN");

  await data.sessions.markAttendance(input.sessionId, input.present, true);
  await data.sessions.markAttendance(input.sessionId, input.absent, false);
  await data.sessions.recomputeStats(session.mentorId);

  const summary = await data.sessions.summary(input.sessionId);
  if (!summary) throw new DataError("NOT_FOUND", "no such session");
  return summary;
}

/**
 * Complete the session. Reputation is banked here — and for a free session
 * that is the entire point: it counts toward sessions delivered and
 * learners taught exactly as a paid one does.
 */
export async function completeSession(sessionId: string, actorId: string): Promise<{
  attended: number;
  summary: SessionSummary;
}> {
  const data = store();
  const session = await data.sessions.get(sessionId);
  if (!session) throw new DataError("NOT_FOUND", "no such session");
  if (session.mentorId !== actorId) {
    throw new DataError("FORBIDDEN", "Only the mentor can complete this class.");
  }

  const { attended } = await data.sessions.complete(sessionId);
  await data.sessions.recomputeStats(session.mentorId);

  const summary = await data.sessions.summary(sessionId);
  if (!summary) throw new DataError("NOT_FOUND", "no such session");

  // ── EVENT: milestone_confirmation ── ask attendees to rate. Only people
  // who actually turned up, because only they can.
  const participants = await data.sessions.participants(sessionId);
  const attendees = participants.filter((p) => p.attended).map((p) => p.userId);

  await notifyAll(attendees, (userId) => ({
    userId,
    eventType: "milestone_confirmation",
    entityId: sessionId,
    // No `milestoneLabel`: this is the whole class, not one payment stage,
    // and the template words it that way when no stage is named.
    payload: { sessionTitle: summary.title },
  }));

  void actorId;
  return { attended, summary };
}

/**
 * Rate a session. The database refuses a rating from someone who did not
 * attend a completed session; this layer repeats the checks only to give a
 * usable error rather than a raw constraint violation.
 */
export async function rateSession(input: {
  sessionId: string;
  raterId: string;
  stars: number;
  review: string | null;
}): Promise<{ stars: number }> {
  const data = store();
  const session = await data.sessions.get(input.sessionId);
  if (!session) throw new DataError("NOT_FOUND", "no such session");

  if (session.status !== "completed") throw new DataError("SESSION_NOT_COMPLETED");
  if (session.mentorId === input.raterId) {
    throw new DataError("FORBIDDEN", "A mentor cannot rate their own session.");
  }

  const participants = await data.sessions.participants(input.sessionId);
  const me = participants.find((p) => p.userId === input.raterId);
  if (!me?.attended) throw new DataError("ATTENDANCE_REQUIRED");

  if (await data.sessions.myRating(input.sessionId, input.raterId)) {
    throw new DataError("CONFLICT", "You have already reviewed this session.");
  }

  const rating = await data.sessions.rate({
    id: randomUUID(),
    sessionId: input.sessionId,
    raterId: input.raterId,
    mentorId: session.mentorId,
    stars: input.stars,
    review: input.review,
  });

  // Keeps the mock's derived stats in step with the trigger's.
  await data.sessions.recomputeStats(session.mentorId);

  // ── EVENT: the mentor hears about a new review.
  await notify({
    userId: session.mentorId,
    eventType: "session_reviewed",
    entityId: `${input.sessionId}:${input.raterId}`,
    payload: { sessionTitle: session.title, stars: rating.stars },
  });

  return { stars: rating.stars };
}

/**
 * Learner-only. Files a late-join ask against a session whose ordinary
 * window has passed. An 'auto' window comes back already admitted; a
 * 'manual' one comes back pending and tells the mentor someone is asking.
 */
export async function submitJoinRequest(
  sessionId: string,
  learnerId: string
): Promise<{ id: string; status: string }> {
  const data = store();
  const result = await data.joinWindows.submit(sessionId);

  if (result.status === "pending") {
    const session = await data.sessions.get(sessionId);
    if (session) {
      const learnerName = await displayName(learnerId);
      // ── EVENT: the mentor hears someone is asking to join right now.
      await notify({
        userId: session.mentorId,
        eventType: "join_request_received",
        entityId: result.id,
        payload: { learnerName, sessionTitle: session.title },
      });
    }
  }

  return result;
}

/**
 * Mentor-only. Approves or declines a pending request and tells the
 * learner either way — approval admits in the same call, so there is no
 * second learner action to wait on.
 */
export async function decideJoinRequest(input: {
  requestId: string;
  sessionId: string;
  decision: "approve" | "decline";
  reason?: string;
}): Promise<{ id: string; status: string }> {
  const data = store();
  const before = await data.joinWindows.byId(input.requestId);
  if (!before || before.sessionId !== input.sessionId) {
    throw new DataError("NOT_FOUND", "no such request");
  }

  const result = await data.joinWindows.decide(input.requestId, input.decision, input.reason);

  const session = await data.sessions.get(before.sessionId);
  if (session) {
    // ── EVENT: the learner hears the mentor's decision either way.
    await notify({
      userId: before.learnerId,
      eventType: input.decision === "approve" ? "join_request_approved" : "join_request_declined",
      entityId: input.requestId,
      payload: {
        sessionTitle: session.title,
        paymentRequired: Number(session.pricePaise) > 0,
        reason: input.reason ?? null,
      },
    });
  }

  return result;
}
