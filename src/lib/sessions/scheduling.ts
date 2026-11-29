/**
 * ═══════════════════════════════════════════════════════════════════════
 *  SCHEDULING SERVICE — S4.2 to S4.5
 * ═══════════════════════════════════════════════════════════════════════
 *  Reminders, rescheduling, cancellation and no-show detection, together,
 *  because they share one state machine and one notification surface.
 *
 *  Everything time-based runs from the SWEEP, never from a page request.
 *  An outcome that depends on somebody happening to load a page is not an
 *  outcome — a mentor no-show would go undetected all weekend precisely
 *  when nobody is looking.
 *
 *  Reminders compute from the UTC instant. The rendered copy shows the
 *  session's canonical zone; the UI shows both. Comparing local times is
 *  how a learner in London misses a session set in Kolkata.
 */
import { serviceStore, store, DataError } from "@/lib/db";
import { notify, notifyAll } from "@/lib/notifications/service";
import { track } from "@/lib/analytics/events";
import { isPlatformFlagEnabled } from "@/lib/config/flags";
import { announceWaitlistOffers, announceWaitlistOffersQuietly } from "./waitlistOffers";

/** Feature 27: how long after the start we wait before calling it. */
export const NO_SHOW_GRACE_MINUTES = 15;
/** How close to the deadline a struggling session warns its mentor. */
export const AT_RISK_WINDOW_HOURS = 24;

const HOUR_MS = 60 * 60 * 1000;
/** 308. One scheduler tick (.github/workflows/cron.yml runs every 15 minutes). */
const SOON_MS = 15 * 60 * 1000;

// `null`, not "Your mentor": each template owns its fallback (see the same
// helper in sessions/service.ts).
async function displayName(userId: string): Promise<string | null> {
  const p = await serviceStore().identity.getProfile(userId);
  return p?.fullName ?? null;
}

export async function rescheduleSession(input: {
  sessionId: string;
  newStartsAt: string;
  reason: string;
}) {
  const data = store();
  const session = await data.sessions.get(input.sessionId);
  if (!session) throw new DataError("NOT_FOUND", "no such session");

  const result = await data.scheduling.reschedule(input);

  const participantIds = await data.sessions.participantIds(input.sessionId);
  const mentorName = await displayName(session.mentorId);

  // Old AND new time, per F25 — "it moved" without saying from what is how
  // a learner ends up at the wrong slot.
  //
  // The entity id includes the new start, so a SECOND reschedule notifies
  // again rather than being deduped as a repeat of the first.
  await notifyAll(participantIds, (userId) => ({
    userId,
    eventType: "session_rescheduled",
    entityId: `${input.sessionId}:${result.newStartsAt}`,
    payload: {
      sessionTitle: session.title,
      oldTime: result.oldStartsAt,
      newTime: result.newStartsAt,
      mentorName,
      reason: input.reason,
      late: result.late,
    },
  }));

  return result;
}

export async function cancelSession(input: {
  sessionId: string;
  reason: string;
  actorId: string;
}) {
  const data = store();
  const session = await data.sessions.get(input.sessionId);
  if (!session) throw new DataError("NOT_FOUND", "no such session");

  // Captured BEFORE cancelling: cancelling releases every seat, and a
  // released participant is still someone who needs telling.
  const participantIds = await data.sessions.participantIds(input.sessionId);

  const result = await data.scheduling.cancel(input.sessionId, input.reason);

  await notifyAll(participantIds, (userId) => ({
    userId,
    eventType: "session_cancelled",
    entityId: input.sessionId,
    payload: {
      sessionTitle: session.title,
      reason: input.reason,
      // Free sessions have nothing to refund; saying so avoids the question.
      free: session.pricePaise === 0,
      byAdmin: input.actorId !== session.mentorId,
    },
  }));

  return result;
}

export async function respondToChange(input: {
  sessionId: string;
  userId: string;
  response: "accepted" | "withdrawn";
}) {
  const result = await store().scheduling.respond(input.sessionId, input.response);

  // A released seat is the waitlist's cue. Since 271 the release itself
  // offers it (a trigger), so this call is a no-op on Postgres and kept for
  // the drivers and data that predate it. Either way it is idempotent.
  //
  // The offer was made and nobody was told (waitlist.feature:28): tell the
  // first in line now, rather than at the next sweep.
  if (input.response === "withdrawn") {
    await store().waitlist.offerNext(input.sessionId).catch(() => undefined);
    await announceWaitlistOffersQuietly(input.sessionId);
  }
  return result;
}

/**
 * The sweep. Safe to run as often as you like: every notification is
 * deduped by the unique constraint on notification_log, and every state
 * change is guarded by the transition trigger.
 */
export async function sweepSessions(now = new Date()): Promise<{
  reminders24h: number;
  reminders1h: number;
  /** 308. The 'starting soon' reminders, learners and tutors together. */
  remindersSoon: number;
  atRisk: number;
  mentorNoShow: number;
  notHeld: number;
  /** Money actually returned by this sweep (F21). Reported, never silent. */
  ordersRefunded: number;
  /** K3. Mentors reminded — the person whose absence costs the most. */
  mentorReminders: number;
  /** K3. Started, learners waiting, mentor absent. Sent before the grace ends. */
  unstartedAlerts: number;
  waitlistExpired: number;
  /** 271. Waitlist offers whose holder was told on this tick. */
  waitlistOffersAnnounced: number;
}> {
  const data = serviceStore();
  // Every enrolled learner is owed a reminder, whether or not the class's
  // track has been switched off since they joined (270: the shopfront
  // listing excludes dormant tracks; this is not a shopfront).
  const upcoming = await data.sessions.listUpcoming(200, { includeDormantTracks: true });

  let reminders24h = 0;
  let reminders1h = 0;
  let remindersSoon = 0;
  // Read once per tick, platform-wide: a reminder is not a per-viewer feature.
  const soonOn = await isPlatformFlagEnabled("enableClassStartingSoonReminder");
  let atRisk = 0;
  let mentorReminders = 0;

  for (const session of upcoming) {
    const startsIn = new Date(session.scheduledAt).getTime() - now.getTime();
    if (startsIn <= 0) continue;

    const participants = await data.sessions.participants(session.id);
    // A withdrawn or released participant is not expecting to attend, so
    // reminding them is noise at best and confusing at worst.
    const active = participants
      .filter((p) => p.seatStatus !== "released" && p.response !== "withdrawn")
      .map((p) => p.userId);

    const inWindow = (hours: number) =>
      startsIn <= hours * HOUR_MS && startsIn > (hours - 1) * HOUR_MS;

    if (inWindow(24) && active.length > 0) {
      await notifyAll(active, (userId) => ({
        userId,
        eventType: "reminder_24h",
        entityId: session.id,
        payload: { sessionTitle: session.title, scheduledAt: session.scheduledAt },
      }));
      reminders24h += active.length;
    }

    if (inWindow(1) && active.length > 0) {
      await notifyAll(active, (userId) => ({
        userId,
        eventType: "reminder_1h",
        entityId: session.id,
        payload: {
          sessionTitle: session.title,
          scheduledAt: session.scheduledAt,
          // The reminder enters the authenticated Mentorpool gateway, never
          // a stored provider bearer URL. That gateway decides whether the
          // learner is entitled and whether the class is actually live.
          meetingLink: `/sessions/${session.id}/live`,
          mode: session.mode,
          language: session.language,
        },
      }));
      reminders1h += active.length;
    }

    // 308. The last tick before the start. The window is one scheduler tick
    // (15 minutes) wide so every class is reached; the message states the
    // real minutes left. Deduped per person per class like the others.
    if (soonOn && startsIn <= SOON_MS) {
      const minutesLeft = Math.max(1, Math.round(startsIn / 60_000));
      const meetingLink = `/sessions/${session.id}/live`;
      if (active.length > 0) {
        await notifyAll(active, (userId) => ({
          userId,
          eventType: "reminder_soon",
          entityId: session.id,
          payload: { sessionTitle: session.title, scheduledAt: session.scheduledAt, minutesLeft, meetingLink },
        }));
        remindersSoon += active.length;
      }
      await notify({
        userId: session.mentorId,
        eventType: "mentor_reminder_soon",
        entityId: session.id,
        payload: { sessionTitle: session.title, scheduledAt: session.scheduledAt, minutesLeft, meetingLink, learnerCount: active.length },
      });
      remindersSoon += 1;
    }

    // ⚠️  K3 — THE MENTOR GETS REMINDED TOO.
    //
    //     Reminders went to learners and not to the mentor, while mentor
    //     no-show is the single worst event on the platform: an abandonment
    //     flag, full refunds for everyone, and a session that a room full of
    //     people prepared for. The one person whose absence causes all of
    //     that was the one person nobody told.
    //
    //     Transactional, so it cannot be switched off — a mentor who opted
    //     out of "reminders" and then missed a session would be right to say
    //     we should have insisted.
    if (inWindow(24)) {
      await notify({
        userId: session.mentorId,
        eventType: "mentor_reminder_24h",
        entityId: session.id,
        payload: {
          sessionTitle: session.title,
          scheduledAt: session.scheduledAt,
          learnerCount: active.length,
        },
      });
      mentorReminders += 1;
    }

    if (inWindow(1)) {
      await notify({
        userId: session.mentorId,
        eventType: "mentor_reminder_1h",
        entityId: session.id,
        payload: {
          sessionTitle: session.title,
          scheduledAt: session.scheduledAt,
          // The joining link AND the headcount: how many people are about to
          // be waiting is the fact that gets somebody to their desk. Do not
          // send a provider bearer URL in a notification.
          meetingLink: `/sessions/${session.id}/live`,
          learnerCount: active.length,
        },
      });
      mentorReminders += 1;
    }

    // ── S4.9: warn the mentor while there is still time to act ──
    if (
      !session.meetsFloor &&
      startsIn <= AT_RISK_WINDOW_HOURS * HOUR_MS &&
      startsIn > (AT_RISK_WINDOW_HOURS - 1) * HOUR_MS
    ) {
      await notify({
        userId: session.mentorId,
        eventType: "session_at_risk",
        entityId: session.id,
        payload: {
          sessionTitle: session.title,
          learnerCount: session.enrolledCount,
          shortBy: session.floorLearners - session.enrolledCount,
          scheduledAt: session.scheduledAt,
        },
      });
      atRisk += 1;
    }
  }

  // ══════════════════════════════════════════════════════════════════
  //  K3 — THE ALERT THAT IS WORTH MORE THAN IT LOOKS
  // ══════════════════════════════════════════════════════════════════
  //  A session that has STARTED, where at least one learner has joined and
  //  the mentor has not. Fifteen minutes of grace and one urgent message
  //  may be the difference between a session running and an abandonment
  //  flag plus a full refund for everybody in the room.
  //
  //  Only fires when a learner is actually waiting: alerting a mentor about
  //  a session nobody turned up to would be noise, and repeated noise is
  //  how an urgent channel stops being read.
  let unstartedAlerts = 0;
  for (const session of await data.sessions.listStartedRecently(NO_SHOW_GRACE_MINUTES)) {
    const startedAgo = now.getTime() - new Date(session.scheduledAt).getTime();
    if (startedAgo <= 0) continue;

    // Already here: nothing to alert about.
    if (session.mentorJoinedAt) continue;

    const present = await data.liveDelivery.attendees(session.id);
    const learnersWaiting = present.filter((a) => a.userId !== session.mentorId).length;
    if (learnersWaiting === 0) continue;

    await notify({
      userId: session.mentorId,
      eventType: "mentor_not_joined",
      entityId: session.id,
      payload: {
        sessionTitle: session.title,
        learnerCount: learnersWaiting,
        minutesLate: Math.floor(startedAgo / 60_000),
        graceMinutesLeft: Math.max(
          NO_SHOW_GRACE_MINUTES - Math.floor(startedAgo / 60_000),
          0
        ),
        meetingLink: `/sessions/${session.id}/live`,
      },
    });
    unstartedAlerts += 1;
  }

  // ── Outcomes and waitlist housekeeping ──
  const outcomes = await data.scheduling.detectOutcomes(NO_SHOW_GRACE_MINUTES);
  const expired = await data.waitlist.expireOffers();
  // Every live offer nobody has been told about: the ones expiry just passed
  // down, and any made by a release path with no TypeScript behind it (a
  // lapsed hold, a chargeback). Deduped by notification_log, so safe each tick.
  const waitlistOffersAnnounced = await announceWaitlistOffers().catch((e) => {
    console.error("[sweep] announcing waitlist offers failed", e);
    return 0;
  });

  return {
    reminders24h,
    reminders1h,
    remindersSoon,
    atRisk,
    mentorNoShow: outcomes.mentorNoShow,
    notHeld: outcomes.notHeld,
    ordersRefunded: outcomes.ordersRefunded,
    mentorReminders,
    unstartedAlerts,
    waitlistExpired: expired.expired,
    waitlistOffersAnnounced,
  };
}

/** Mentor joins as host — this is what distinguishes delivery from a no-show. */
export async function markMentorJoined(sessionId: string, mentorId: string) {
  await store().scheduling.markMentorJoined(sessionId);
  await track("session_attended", { sessionId, actorId: mentorId });
}
