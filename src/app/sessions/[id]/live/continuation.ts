/**
 * 302 — what the class page shows about the next meeting of a long
 * external-video class, at a given moment. Pure, so the timing rules are
 * unit-tested rather than eyeballed in a browser.
 *
 * The database decides which part is live (`external_delivery_part_clock`);
 * this only turns its `nextPartAt` into "nothing yet", "opens in N min" or
 * "open now — show the explicit Join continuation action".
 */
export type ContinuationView =
  | { kind: "none" }
  | { kind: "countdown"; part: number; minutesLeft: number }
  | { kind: "due"; part: number };

/** How early the page starts counting down to the next part. */
export const COUNTDOWN_MS = 5 * 60_000;

export function continuationView(nowMs: number, nextPart: number | null, nextPartAt: string | null): ContinuationView {
  if (nextPart === null || nextPartAt === null) return { kind: "none" };
  const at = Date.parse(nextPartAt);
  if (!Number.isFinite(at)) return { kind: "none" };
  const left = at - nowMs;
  if (left <= 0) return { kind: "due", part: nextPart };
  if (left <= COUNTDOWN_MS) return { kind: "countdown", part: nextPart, minutesLeft: Math.ceil(left / 60_000) };
  return { kind: "none" };
}

/**
 * A continuation becomes due from the clock in an already-open browser tab,
 * but `currentPart` and the next meeting's start come from the server. Ask
 * Next to refresh exactly once for each newly due part so a tab that stays
 * open through Part 2 receives the Part 3 schedule as well. Returning the
 * part number lets the caller remember the refresh without trusting a
 * browser clock to choose a provider destination.
 */
export function refreshDuePart(view: ContinuationView, lastRefreshedPart: number): number | null {
  return view.kind === "due" && view.part > lastRefreshedPart ? view.part : null;
}

/** Start instant for the selected external meeting part. */
export function continuationPartStartedAtMs(
  roomOpenedAtMs: number,
  timeLimitMinutes: number,
  currentPart: number,
): number | null {
  if (
    !Number.isFinite(roomOpenedAtMs)
    || !Number.isInteger(timeLimitMinutes)
    || timeLimitMinutes < 10
    || !Number.isInteger(currentPart)
    || currentPart < 1
  ) return null;
  return roomOpenedAtMs + (currentPart - 1) * (timeLimitMinutes - 5) * 60_000;
}

/**
 * At a handoff boundary the next meeting is ready five minutes before the
 * preceding provider meeting reaches its selected limit. This reports that
 * short overlap so the mentor and pool creator see a useful warning rather
 * than a timer that appears to reset with no explanation.
 */
export function continuationHandoffRemainingMs(
  nowMs: number,
  roomOpenedAtMs: number,
  timeLimitMinutes: number,
  currentPart: number,
): number | null {
  if (currentPart <= 1) return null;
  const handoffAt = continuationPartStartedAtMs(roomOpenedAtMs, timeLimitMinutes, currentPart);
  if (handoffAt === null || nowMs < handoffAt) return null;
  const remaining = handoffAt + 5 * 60_000 - nowMs;
  return remaining > 0 ? remaining : null;
}

/**
 * Should this browser be prompted for the live part when the page loads?
 * Only if it already joined an EARLIER part of this class (it moved on
 * while the tab was away). A late joiner who never joined part 1 is not
 * told "part 1 is ending" — their ordinary Join button already goes to the
 * live part.
 */
export function promptOnLoad(currentPart: number, joinedPart: number | null): number | null {
  return currentPart > 1 && joinedPart !== null && joinedPart < currentPart ? currentPart : null;
}

/**
 * The boundary rule for a small modal's Tab trap. Returning null means the
 * browser may make its ordinary move inside the dialog; a returned item is
 * where focus wraps when it would otherwise leave the dialog.
 */
export function trappedDialogTabTarget<T>(
  focusable: readonly T[],
  current: T | null,
  backwards: boolean,
): T | null {
  const first = focusable[0] ?? null;
  const last = focusable[focusable.length - 1] ?? null;
  if (!first || !last) return null;
  if (current === null || !focusable.includes(current)) return backwards ? last : first;
  if (backwards && current === first) return last;
  if (!backwards && current === last) return first;
  return null;
}

/** Minute of the class at which each continuation opens, for the setup screen. */
export function continuationSchedule(timeLimitMinutes: number | null, continuations: number): number[] {
  if (timeLimitMinutes === null || timeLimitMinutes < 10 || continuations < 1) return [];
  const step = timeLimitMinutes - 5;
  return Array.from({ length: continuations }, (_, i) => (i + 1) * step);
}
