/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE RECONFIRMATION LADDER (migration 128 Part B)
 * ═══════════════════════════════════════════════════════════════════════
 *  Today the platform learns about a ghost from `detect_session_outcomes`,
 *  fifteen minutes AFTER the class should have started. That is accurate,
 *  it refunds correctly, and it is far too late to be useful — the
 *  learners are already sitting in an empty room, and a refund does not
 *  give a BPSC candidate back the evening before mains.
 *
 *  So: ask the mentor to reconfirm at T-24h and T-2h. Silence at T-24h is
 *  not yet a failure, it is a day of warning.
 *
 *  ⚠️  LEARNERS ARE NOT NOTIFIED FROM HERE, DELIBERATELY.
 *
 *      "Your mentor has not confirmed yet" manufactures anxiety about
 *      something that has not gone wrong and usually will not. It would
 *      cost more credibility than it saves. The nudge goes to the MENTOR;
 *      the queue goes to OPERATIONS. Learners hear from us when there is
 *      an actual decision for them — a substitute to accept, or a refund.
 */
import { serviceStore } from "@/lib/db";
import { isEnabled } from "@/lib/config/flags";
import { notify } from "@/lib/notifications/service";

export type ReconfirmationSweep = {
  rungsOpened: number;
  markedAtRisk: number;
  mentorsNudged: number;
  skipped: boolean;
};

export async function sweepReconfirmations(): Promise<ReconfirmationSweep> {
  if (!(await isEnabled("enableMentorReconfirmation"))) {
    return { rungsOpened: 0, markedAtRisk: 0, mentorsNudged: 0, skipped: true };
  }

  const data = serviceStore();
  const { rungsOpened, markedAtRisk } = await data.scheduling.sweepReconfirmations();

  // Read back rather than trusting the counts: a rung marked at risk by an
  // earlier run and never notified (the process died mid-sweep, say) still
  // needs its nudge. `markedAtRisk` would be 0 on that run.
  const atRisk = await data.scheduling.atRisk();
  let mentorsNudged = 0;

  for (const row of atRisk) {
    if (row.notifiedAt) continue;
    try {
      await notify({
        userId: row.mentorId,
        eventType: "session_reconfirmation_due",
        // `<sessionId>:<stage>` — the notification_log unique constraint is
        // on (user_id, event_type, entity_id), so a bare session id would
        // dedupe the T-2h nudge away as a duplicate of the T-24h one.
        entityId: `${row.sessionId}:${row.stage}`,
        payload: {
          sessionTitle: row.title,
          scheduledAt: row.scheduledAt,
          seats: row.seatsSold,
          stage: row.stage,
        },
      });
      // Marked AFTER a successful send, so a failure retries next run
      // rather than being silently swallowed.
      await data.scheduling.markNotified(row.sessionId, row.stage);
      mentorsNudged += 1;
    } catch (error) {
      console.error("[reconfirmation] could not nudge mentor", row.sessionId, error);
    }
  }

  return { rungsOpened, markedAtRisk, mentorsNudged, skipped: false };
}
