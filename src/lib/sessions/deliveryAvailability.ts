/**
 * May the partner press "Mark delivered" on this part yet? (Owner, 9 Oct:
 * "mark delivered should be enabled when the class has run".)
 *
 * ⚠️  THE DATABASE DECIDES; THIS ONLY STOPS THE SCREEN OFFERING A DEAD
 *     BUTTON. `part_delivery_verdict` (258) refuses a mark before the part
 *     starts, on a class that did not run, on a class never opened, and when
 *     no partner of the class was in its live room after the part began. The
 *     button was enabled on every part of a class three days away, so a click
 *     could only ever produce an error. This mirrors the same branches, in the
 *     same order, from facts the manage page can read.
 *
 * ⚠️  PER PART, NOT "AFTER THE WHOLE CLASS". A 12-part class over twelve
 *     weeks marks Part 1 in week one; waiting for the end would hold every
 *     partner's first payout for the length of the course.
 */
export type DeliveryAvailability =
  | { state: "ready" }
  | { state: "not_started"; startsAt: string }
  | { state: "did_not_run" }
  | { state: "never_opened" }
  | { state: "not_present" };

const DID_NOT_RUN = new Set(["cancelled", "mentor_no_show", "not_held"]);

export function deliveryAvailability(input: {
  /** The session's stored status. */
  status: string;
  /** When THIS part starts (its chapter's window), or the class start for an unlinked promise. */
  startsAt: string;
  /**
   * The latest time any partner of the class (the lead or an accepted
   * co-teacher) was seen in its live room, or null when none was.
   */
  partnerLastSeenAt: string | null;
  now: number;
}): DeliveryAvailability {
  if (DID_NOT_RUN.has(input.status)) return { state: "did_not_run" };
  const starts = Date.parse(input.startsAt);
  if (!Number.isFinite(starts) || input.now < starts) return { state: "not_started", startsAt: input.startsAt };
  if (input.status !== "live" && input.status !== "completed") return { state: "never_opened" };
  const seen = input.partnerLastSeenAt ? Date.parse(input.partnerLastSeenAt) : NaN;
  if (!Number.isFinite(seen) || seen < starts) return { state: "not_present" };
  return { state: "ready" };
}

/** The reason shown beside a disabled button — what to do, not a code. */
export const DELIVERY_BLOCKED_REASON: Record<Exclude<DeliveryAvailability["state"], "ready" | "not_started">, string> = {
  did_not_run: "This class did not run, so nothing in it can be marked delivered.",
  never_opened: "Open the live room and teach this part first.",
  not_present: "No partner of this class has been in the live room since this part began.",
};
