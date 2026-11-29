/**
 * What the Materials panel says about one promised deliverable — and, above
 * all, WHEN it is allowed to say "overdue".
 *
 * ⚠️  ONLY LATE IS LATE (9 Oct 2026, outside review). Every fileless promise
 *     used to be painted "OUTSTANDING" in the warning colour, including on a
 *     class that had not started: five warnings that made a partner look as if
 *     they were failing to deliver lessons nobody had taught yet. A warning
 *     that fires before anything is due stops meaning anything when something
 *     really is late.
 *
 * ⚠️  TIMED BY ITS PART WHEN IT HAS ONE. Since 258 a deliverable can be
 *     linked to a part (`session_deliverables.chapter_id`); the caller passes
 *     THAT part's window, and only an unlinked promise is timed by the whole
 *     class. A part is never inferred from a label like "Part 3 notes" — the
 *     panel claims only what the data backs.
 *
 * ⚠️  UNKNOWN TIMING IS SAID NEUTRALLY ("Not marked yet"), never as a
 *     warning: the promise stays visible as dispute evidence, but a warning
 *     is only for something that is actually late (outside review, 9 Oct).
 */

/** Hours after the class ends before a missing file is overdue — the default dispute window (020). */
export const MATERIALS_GRACE_HOURS = 72;

export type MaterialState = "added" | "delivered" | "before_class" | "coming" | "overdue" | "outstanding";

/*
 * ⚠️  A FILE IS NEVER REQUIRED (owner, 9 Oct 2026: "every class or learner may
 *     not add notes — it's not a mandatory criteria to mark a class done").
 *     Marking a promise delivered needs the partner's recorded presence in the
 *     live room (255), not an upload, and payout eligibility counts marked
 *     milestones, not files (127/213). So a promise MARKED DELIVERED with no
 *     file is "delivered" — calm, with a plain note that nothing was shared —
 *     and only a promise neither marked nor filed can become overdue.
 */
export function materialState(input: {
  hasFiles: boolean;
  /** The partner marked this promise delivered (`completed_at`). */
  delivered?: boolean;
  startsAt?: string | null;
  endsAt?: string | null;
  now: number;
  graceHours?: number;
}): MaterialState {
  if (input.hasFiles) return "added";
  if (input.delivered) return "delivered";
  const start = input.startsAt ? Date.parse(input.startsAt) : NaN;
  const end = input.endsAt ? Date.parse(input.endsAt) : NaN;
  if (Number.isNaN(start) || Number.isNaN(end)) return "outstanding";
  if (input.now < start) return "before_class";
  const dueBy = end + (input.graceHours ?? MATERIALS_GRACE_HOURS) * 3_600_000;
  return input.now < dueBy ? "coming" : "overdue";
}

/** When a missing file becomes overdue, for the "due by" line. Null when timing is unknown. */
export function materialDueBy(endsAt: string | null | undefined, graceHours = MATERIALS_GRACE_HOURS): string | null {
  const end = endsAt ? Date.parse(endsAt) : NaN;
  return Number.isNaN(end) ? null : new Date(end + graceHours * 3_600_000).toISOString();
}

export const MATERIAL_STATE_LABEL: Record<MaterialState, string> = {
  added: "Added",
  delivered: "Delivered",
  before_class: "After the class runs",
  coming: "File coming",
  overdue: "Overdue",
  outstanding: "Not marked yet",
};
