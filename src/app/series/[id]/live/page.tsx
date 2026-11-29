import { notFound, redirect } from "next/navigation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import { entitledSeriesOccurrences, selectSeriesLiveEntry } from "@/lib/sessions/seriesLiveEntry";

export const dynamic = "force-dynamic";
export const metadata = { title: "Live class" };

/**
 * A stable entry URL for a recurring class.
 *
 * This route is navigation only: it chooses an occurrence, then delegates to
 * that occurrence's live page. It deliberately does not resolve a video
 * provider or issue a join destination. It filters to the caller's own
 * occurrence entitlements before selecting, then the target live page still
 * repeats the confirmed-seat and mentor check as its final boundary.
 */
export default async function SeriesLiveEntryPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  // The child flag has `enableSeries` as its parent in the database. Keeping
  // this route absent while either control is off is a fail-closed rollout;
  // it does not alter the existing occurrence-specific live links.
  if (!(await isEnabled("enableSeriesLiveEntry"))) notFound();

  const identity = await getIdentity();
  if (!identity) {
    redirect(`/login?next=${encodeURIComponent(`/series/${id}/live`)}`);
  }

  const data = store();
  // This respects the existing series visibility/RLS boundary before any
  // occurrence is selected. No series title, roster, or video data is
  // rendered by this redirect-only route.
  const series = await data.community.seriesSummary(id);
  if (!series) notFound();

  const occurrences = await data.sessions.listBySeries(id);
  const entitled = await entitledSeriesOccurrences(
    occurrences,
    identity.userId,
    (sessionId, userId) => data.sessions.isParticipant(sessionId, userId),
  );
  if (entitled.length === 0) notFound();

  const candidates = await Promise.all(entitled.map(async (occurrence) => {
    const [room, chapters] = await Promise.all([
      data.liveDelivery.room(occurrence.id).catch(() => null),
      data.liveDelivery.chapterPlan(occurrence.id).catch(() => []),
    ]);
    return {
      id: occurrence.id,
      scheduledAt: occurrence.scheduledAt,
      durationMinutes: occurrence.durationMinutes,
      status: occurrence.status,
      seatsLeft: occurrence.seatsLeft,
      roomOpen: Boolean(room?.openedAt && !room.closedAt),
      // The shared class-state helper needs only end instants, never class
      // materials or video-delivery data.
      milestones: chapters.map((chapter) => ({ endsAt: chapter.endsAt })),
    };
  }));

  const targetId = selectSeriesLiveEntry(candidates);
  if (!targetId) notFound();

  // Only an internal occurrence path crosses this response boundary. The
  // target page performs the normal entitlement check before it can release
  // any external provider destination.
  redirect(`/sessions/${encodeURIComponent(targetId)}/live`);
}
