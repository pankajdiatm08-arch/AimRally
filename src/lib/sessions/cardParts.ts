/**
 * Where a multi-part class stands, for a CARD (owner, 9 Oct: "get me this on
 * the home page also, with some parts completed"). The class page has the
 * full numbered path; a card in a feed gets the one line a learner scans for —
 * how many parts, how many are behind it, and which one is on now.
 *
 * ⚠️  THE TIMETABLE COMES FROM `session_chapter_plan` (119), NOT FROM HERE.
 *     This only reads instants the database already derived, with the same
 *     comparison `MilestoneProgress` uses (`endsAt <= now` is done, `startsAt
 *     <= now` is running), so a card and the page below it cannot disagree
 *     about which part is on.
 */
export type CardParts = {
  total: number;
  done: number;
  /** 1-based position of the part running now, or null between / outside parts. */
  now: number | null;
};

export function cardParts(
  plan: ReadonlyArray<{ startsAt: string; endsAt: string }>,
  nowMs: number,
): CardParts | null {
  if (plan.length === 0) return null;
  let done = 0;
  let now: number | null = null;
  plan.forEach((p, i) => {
    const ends = Date.parse(p.endsAt);
    const starts = Date.parse(p.startsAt);
    if (Number.isFinite(ends) && ends <= nowMs) done += 1;
    else if (now === null && Number.isFinite(starts) && starts <= nowMs) now = i + 1;
  });
  return { total: plan.length, done, now };
}

/** The words, shared by every card so the shelf and the grid say it the same way. */
export function cardPartsLabel(parts: CardParts): string {
  const noun = parts.total === 1 ? "part" : "parts";
  if (parts.done >= parts.total) return parts.total === 1 ? "Part 1 of 1 done" : `All ${parts.total} parts done`;
  if (parts.now !== null) return `Part ${parts.now} of ${parts.total} is on now`;
  if (parts.done === 0) return `${parts.total} ${noun}`;
  return `${parts.done} of ${parts.total} ${noun} done`;
}
