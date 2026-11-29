import { classState, isRunningLive } from "./classState";

/**
 * The deliberately small, non-secret shape needed to choose an occurrence
 * behind a stable series entry URL. A provider destination never belongs in
 * this type: the resulting session page owns the normal, protected video
 * handoff.
 */
export type SeriesLiveEntryOccurrence = {
  id: string;
  scheduledAt: string;
  durationMinutes: number;
  status: string;
  seatsLeft: number;
  roomOpen: boolean;
  milestones?: readonly { endsAt: string }[];
};

type SeriesEntitlementOccurrence = {
  id: string;
  mentorId: string;
};

/**
 * A series is a convenience index, not a shared ticket. Each occurrence has
 * its own confirmed-seat contract, so a person may be entitled to a later
 * occurrence but not the one that happens to be live first. Filter before
 * selecting a destination and fail closed if the seat check cannot be read.
 */
export async function entitledSeriesOccurrences<T extends SeriesEntitlementOccurrence>(
  occurrences: readonly T[],
  userId: string,
  isParticipant: (sessionId: string, userId: string) => Promise<boolean>,
): Promise<T[]> {
  const allowed = await Promise.all(occurrences.map(async (occurrence) => {
    if (occurrence.mentorId === userId) return true;
    try {
      return await isParticipant(occurrence.id, userId);
    } catch {
      return false;
    }
  }));
  return occurrences.filter((_, index) => allowed[index]);
}

const startMs = (occurrence: SeriesLiveEntryOccurrence): number => {
  const value = Date.parse(occurrence.scheduledAt);
  return Number.isFinite(value) ? value : Number.POSITIVE_INFINITY;
};

const byLatestStart = (a: SeriesLiveEntryOccurrence, b: SeriesLiveEntryOccurrence) =>
  startMs(b) - startMs(a);

const byEarliestStart = (a: SeriesLiveEntryOccurrence, b: SeriesLiveEntryOccurrence) =>
  startMs(a) - startMs(b);

/**
 * Select the one occurrence a stable series URL should open.
 *
 * The order deliberately mirrors a person's expectation rather than the
 * database insertion order:
 *
 *   1. a room that is actually live;
 *   2. the occurrence currently under way (the mentor may still need to
 *      open its room, or a learner may be waiting for it);
 *   3. the nearest class that has not started.
 *
 * Terminal occurrences are never selected. Entitlement is intentionally not
 * decided here: `/sessions/[id]/live` remains the only place that checks a
 * confirmed seat or mentor ownership, so this convenience route cannot drift
 * from the class-room boundary.
 */
export function selectSeriesLiveEntry(
  occurrences: readonly SeriesLiveEntryOccurrence[],
  now: Date = new Date(),
): string | null {
  const live = occurrences
    .filter((occurrence) => isRunningLive(occurrence, now))
    .sort(byLatestStart);
  if (live[0]) return live[0].id;

  const current = occurrences
    .filter((occurrence) => classState(occurrence, now) === "in_progress")
    .sort(byLatestStart);
  if (current[0]) return current[0].id;

  const upcoming = occurrences
    .filter((occurrence) => {
      const state = classState(occurrence, now);
      return state === "open" || state === "full";
    })
    .sort(byEarliestStart);
  return upcoming[0]?.id ?? null;
}
