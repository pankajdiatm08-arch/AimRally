/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WHAT STATE IS THIS CLASS IN, AS A LEARNER SEES IT?
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  ONE FUNCTION, EVERY SURFACE. This is the direct lesson of the "11
 *      seats left · will run" defect: `MilestoneProgress` and the class page
 *      each derived their own idea of what was happening, both were
 *      internally consistent, and the contradiction lived between them. A
 *      card, a page and a search facet that each decide separately will
 *      disagree the same way.
 *
 *  ⚠️  DERIVED FROM THE CLOCK AND THE SEATS, NOT FROM `status` ALONE.
 *
 *      The database column is what the mentor and the sweeps last wrote. It
 *      is routinely `scheduled` for a class that ran a week ago — that IS
 *      the defect 186 exists for — so a display state keyed on it would
 *      agree with the bug. `status` is consulted only for the two things it
 *      alone knows: cancellation and explicit completion.
 */
export type ClassState =
  /** Not started, seats available. The only state that is fully on sale. */
  | "open"
  /** Not started, but every seat is taken. */
  | "full"
  /** Started, not finished. Late joining may still be possible (043/119). */
  | "in_progress"
  /** Every part has run, or the mentor marked it complete. */
  | "completed"
  /**
   * ⚠️  IT DID NOT RUN, AND THAT IS NOT THE SAME AS FINISHING.
   *
   *     `sessions.status` has had `mentor_no_show` and `not_held` since
   *     migration 015, and this function handled neither — so both fell
   *     past the `cancelled`/`completed` checks, hit the elapsed-clock
   *     branch, and came back `completed`. The partner dashboard duly
   *     labelled a no-show **FINISHED**.
   *
   *     Reported from the screenshot set, and the reviewer named the cost
   *     exactly: not-sellable was fixed, and in fixing it the difference
   *     between a successful delivery and a terminal failure was
   *     flattened. That difference is what a refund, a reliability stat
   *     and a dispute all rest on, so it cannot live only in the raw
   *     column that surfaces are being moved OFF.
   */
  | "did_not_run"
  | "cancelled";

export type ClassStateInput = {
  scheduledAt: string;
  durationMinutes: number;
  status: string;
  seatsLeft: number;
  /** Derived ends, when the class has parts (119). */
  milestones?: readonly { endsAt: string }[];
};

/**
 * When the last of this class is over.
 *
 * Kept identical to `sellableState`'s reading and to `session_ends_at` in
 * 186: the later of the class's own duration and the sum of its parts.
 */
function endsAt(input: ClassStateInput): number {
  const start = Date.parse(input.scheduledAt);
  if (!Number.isFinite(start)) return 0;

  const byDuration = start + Math.max(0, input.durationMinutes) * 60_000;
  const partEnds = (input.milestones ?? [])
    .map((m) => Date.parse(m.endsAt))
    .filter((t) => Number.isFinite(t));

  return partEnds.length > 0 ? Math.max(byDuration, ...partEnds) : byDuration;
}

/**
 * ⚠️  HOW LONG PAST ITS END A LIVE CLASS STILL COUNTS AS RUNNING.
 *
 *     A genuine overrun must stay joinable — a long doubt-clearing session
 *     running an hour over is normal. But nothing closes a room the partner
 *     forgot to close, and completing a class does not close it either, so
 *     "live" with no bound advertised abandoned rooms forever. Four hours past
 *     the scheduled end is the explicit allowance; after that the room is
 *     treated as stale and the class reads as finished everywhere.
 */
export const LIVE_OVERRUN_GRACE_MS = 4 * 60 * 60_000;

/**
 * The expiry used by provider rooms and join tickets. Keep this aligned with
 * `isRunningLive`: an open class may legitimately overrun its scheduled slot.
 */
export function liveRoomExpiresAt(scheduledAt: string, durationMinutes: number): string {
  return new Date(
    Date.parse(scheduledAt) + Math.max(0, durationMinutes) * 60_000 + LIVE_OVERRUN_GRACE_MS,
  ).toISOString();
}

/**
 * Is this class running live right now — the ONE test for "Join, it is live".
 * The room open AND the class `live` (084 sets it on opening; 047's room
 * functions use the same pair), within the overrun allowance. A room left
 * unclosed on a completed or cancelled class advertises nothing.
 */
export function isRunningLive(input: ClassStateInput & { roomOpen: boolean }, now: Date = new Date()): boolean {
  const nowMs = now.getTime();
  return input.roomOpen
    && input.status === "live"
    && Date.parse(input.scheduledAt) <= nowMs
    && nowMs <= endsAt(input) + LIVE_OVERRUN_GRACE_MS;
}

export function classState(input: ClassStateInput, now: Date = new Date()): ClassState {
  if (input.status === "cancelled") return "cancelled";
  /*
   * Before the elapsed-clock branch, or an undelivered class reads as a
   * delivered one the moment its slot passes — which is precisely how
   * "FINISHED" appeared on a no-show.
   */
  if (input.status === "mentor_no_show" || input.status === "not_held") return "did_not_run";
  if (input.status === "completed") return "completed";

  const t = now.getTime();
  /*
   * A class whose room the partner opened is `live` (084) until they close or
   * complete it. That is the explicit overrun rule: running past its slot,
   * it is still in progress — not declared finished by the clock while its
   * room is open — within LIVE_OVERRUN_GRACE_MS (final review F-03).
   */
  if (input.status === "live" && Date.parse(input.scheduledAt) <= t && t <= endsAt(input) + LIVE_OVERRUN_GRACE_MS) return "in_progress";
  if (endsAt(input) <= t) return "completed";

  const started = Date.parse(input.scheduledAt) <= t;
  if (started) return "in_progress";

  // Only meaningful before it starts: "full" is a statement about whether
  // you can still buy, and once it is running that question is answered by
  // the late-join window instead.
  return input.seatsLeft <= 0 ? "full" : "open";
}

/**
 * ⚠️  ONE VOCABULARY, USED BY THE CARD, THE PAGE AND THE SEARCH FACETS.
 *
 *     Not "Live" for `in_progress`: `live` is a real and different thing in
 *     this product — a room that is open — and a class can be under way with
 *     no room open at all. Two meanings for one word on the same screen is
 *     how somebody ends up clicking Join and finding nothing there.
 */
export const CLASS_STATE_LABEL: Record<ClassState, string> = {
  open: "Open",
  full: "Full",
  in_progress: "In progress",
  completed: "Completed",
  // Not "Failed": the partner may be contesting it, and 015 is explicit
  // that `mentor_no_show` is not terminal until an admin resolves the
  // contest. "Did not run" is the fact; blame is a separate finding.
  did_not_run: "Did not run",
  cancelled: "Cancelled",
};

export const CLASS_STATE_HINT: Record<ClassState, string> = {
  open: "Seats available, not started yet",
  full: "Every seat taken",
  in_progress: "Started — joining may still be open",
  completed: "Finished, not for sale",
  did_not_run: "The class did not take place",
  cancelled: "Called off",
};

/** The states a learner can usefully filter discovery by. */
export const SEARCHABLE_CLASS_STATES: readonly ClassState[] = [
  "open", "full", "in_progress", "completed",
] as const;

export function isSearchableClassState(value: string): value is ClassState {
  return (SEARCHABLE_CLASS_STATES as readonly string[]).includes(value);
}
