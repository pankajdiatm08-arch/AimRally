import { store } from "@/lib/db";
import type { NotificationEventType } from "./types";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A NOTICE ASKING FOR MONEY MUST NOT SURVIVE THE PAYMENT
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  THE SECOND HALF OF THE "DONE / please pay" DEFECT.
 *
 *      Making `session_confirmed` read "Action needed" when the seat is
 *      unpaid fixes the contradiction at the moment it is sent. It does
 *      nothing about the moment AFTER — a notification is rendered from
 *      the payload STORED WHEN IT WAS SENT, so once the learner pays, the
 *      notice keeps asking. Reported from the screenshot set as exactly
 *      that: "Class page says seat booked and Payments says ₹1,299 held,
 *      yet notification still asks user to pay."
 *
 *      The payload cannot know; it was written before the payment existed.
 *      So the truth is resolved at RENDER time from the one fact that
 *      settles it — does this person hold a confirmed seat.
 *
 *  ⚠️  DELIBERATELY NOT DONE BY TOUCHING THE PAYMENT PATH. Having capture
 *      reach sideways into the notification table to rewrite or delete
 *      rows adds a failure mode to the most dangerous code in the product
 *      for a display problem. Reading is free; writing is not.
 *
 *  Bounded work: only `session_confirmed` notices that still want money
 *  are checked, and only once per distinct session.
 */

/** The only event whose stored payload can go stale in this way. */
const NEEDS_SEAT_CHECK: NotificationEventType = "session_confirmed";

type Record_ = { eventType: string; entityId: string | null; payload: Record<string, unknown> };

/**
 * Returns the session ids, among these notices, in which the viewer now
 * holds a confirmed seat.
 *
 * `isParticipant` is `seat_status = 'confirmed'` only, which is precisely
 * "a seat that is really held" — a `reserved` row is an unpaid order and
 * must keep the payment prompt.
 */
export async function paidSessionIdsFor(
  userId: string,
  records: readonly Record_[]
): Promise<Set<string>> {
  const candidates = new Set(
    records
      .filter((n) =>
        n.eventType === NEEDS_SEAT_CHECK &&
        n.entityId != null &&
        // A free class never asked for money, so there is nothing to resolve.
        n.payload?.free !== true)
      .map((n) => String(n.entityId))
  );

  if (candidates.size === 0) return new Set();

  const data = store();
  const held = await Promise.all(
    [...candidates].map(async (sessionId) => {
      try {
        return (await data.sessions.isParticipant(sessionId, userId)) ? sessionId : null;
      } catch {
        /*
         * Fail towards STILL ASKING. A read that failed is not evidence of
         * payment, and wrongly saying "your seat is confirmed" costs the
         * learner the seat; wrongly asking again costs them a glance at a
         * page that will tell them it is paid.
         */
        return null;
      }
    })
  );

  return new Set(held.filter((id): id is string => id !== null));
}

/** The payload to render with, given what we now know about the seat. */
export function payloadWithSeatState(
  record: Record_,
  paidSessionIds: ReadonlySet<string>
): Record<string, unknown> {
  if (record.eventType !== NEEDS_SEAT_CHECK || record.entityId == null) return record.payload;
  if (!paidSessionIds.has(String(record.entityId))) return record.payload;
  return { ...record.payload, paid: true };
}
