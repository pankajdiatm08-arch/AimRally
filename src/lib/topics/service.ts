/**
 * I3 — tell a topic's followers the moment it stops being empty.
 *
 * `topic_follows.notified_at` (032) was declared for exactly this and never
 * set by anything — an external review's finding. This is deliberately its
 * own thin service rather than folded into session creation: topics attach
 * to a session through the shared `PUT /api/topics` route, which is the
 * one place that is true regardless of whether the topic was chosen at
 * creation or added afterwards.
 */
import { store } from "@/lib/db";
import { notifyAll } from "@/lib/notifications/service";

/** Checks every slug; only ones with a genuinely new upcoming session notify anybody. */
export async function notifyTopicFollowersOfFirstSession(slugs: string[]): Promise<void> {
  const data = store();
  const withPending = await Promise.all(
    slugs.map(async (slug) => ({ slug, userIds: await data.community.pendingFollowNotifications(slug) }))
  );
  const relevant = withPending.filter((r) => r.userIds.length > 0);
  if (relevant.length === 0) return;

  const labels = await data.topics.labelsFor(relevant.map((r) => r.slug));

  for (const { slug, userIds } of relevant) {
    const topicLabel = labels.get(slug) ?? slug;
    await notifyAll(userIds, (userId) => ({
      userId,
      eventType: "topic_first_session",
      entityId: `topic:${slug}`,
      payload: { topicLabel },
    }));
    await data.community.markTopicFollowersNotified(slug, userIds);
  }
}
