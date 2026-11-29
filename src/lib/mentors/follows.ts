/**
 * Following a mentor (Sprint 6 B6).
 *
 * Learners could already waitlist a SESSION that was full. They could not
 * say "tell me when this mentor runs anything". Supply is the scarce side
 * and demand spikes on published government result dates, so a follow list
 * is both a demand signal and the cheapest re-engagement available.
 *
 * ⚠️  `mentor_published` is the FIRST genuinely optional notification in
 *     the product. Everything else is transactional and cannot be switched
 *     off, because it carries money or a commitment already made. This one
 *     is `feed`, respects the opt-in the preferences page already offers,
 *     and says so in its own copy.
 *
 * Follower counts are shown to the MENTOR and to admins, never publicly.
 * A low count reads as a verdict on somebody who has simply just joined.
 */
import { serviceStore, store } from "@/lib/db";
import { isEnabled } from "@/lib/config/flags";
import { notify } from "@/lib/notifications/service";

export async function followMentor(mentorId: string): Promise<void> {
  if (!(await isEnabled("enableMentorFollows"))) return;
  await store().learners.follow(mentorId);
}

export async function unfollowMentor(mentorId: string): Promise<void> {
  // Unfollowing works even with the flag off. A control that can create a
  // subscription must always be able to end one.
  await store().learners.unfollow(mentorId);
}

export async function followState(userId: string, mentorId: string): Promise<{
  enabled: boolean; following: boolean; followers: number;
}> {
  const data = store();
  return {
    enabled: await isEnabled("enableMentorFollows"),
    following: await data.learners.isFollowing(userId, mentorId),
    followers: await data.learners.followerCount(mentorId),
  };
}

/**
 * Tell a mentor's followers that they have published something.
 *
 * Runs on the service store: the follower list is not readable by the
 * mentor, and this fires from their action. Idempotency is the
 * `notification_log` unique constraint on (user, event, entity) — a
 * re-published session notifies nobody twice.
 */
export async function announceNewSession(input: {
  mentorId: string;
  sessionId: string;
  sessionTitle: string;
}): Promise<{ notified: number }> {
  if (!(await isEnabled("enableMentorFollows"))) return { notified: 0 };

  const data = serviceStore();
  const followers = await data.learners.followersOf(input.mentorId);
  if (followers.length === 0) return { notified: 0 };

  const mentor = await data.sessions.profileOf(input.mentorId);

  let notified = 0;
  for (const userId of followers) {
    const result = await notify({
      userId,
      eventType: "mentor_published",
      entityId: input.sessionId,
      payload: {
        mentorName: mentor?.fullName ?? "A mentor you follow",
        sessionTitle: input.sessionTitle,
      },
    });
    // "deduped" and "skipped_opted_out" are both correct outcomes, not
    // failures — only count what actually went somewhere.
    if (result.outcome === "sent" || result.outcome === "dry_run") notified += 1;
  }

  return { notified };
}

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  FOLLOWING SOMEBODY MEANS HEARING WHAT THEY MAKE, NOT ONLY THEIR CLASSES
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  `announceNewSession` was the whole of it, so a learner who followed a
 *  partner heard nothing when that partner opened a learning pool or wrote
 *  an article — the two other things a partner publishes. From the
 *  follower's side all three are the same event: the person they chose to
 *  follow has made something.
 *
 *  ⚠️  UNFOLLOWING ENDS IT IMMEDIATELY, BY CONSTRUCTION. The follower list
 *      is read HERE, at send time, not captured when the follow was
 *      created. There is no subscription record to clean up and no window
 *      in which a stale list could still be notified.
 *
 *  ⚠️  IDEMPOTENCY IS THE `notification_log` UNIQUE CONSTRAINT on
 *      (user, event, entity) — not caller discipline. Editing a pool or
 *      re-saving an article notifies nobody a second time, which matters
 *      because both are editable after publication.
 *
 *  ⚠️  `serviceStore()` FOR THE SAME REASON AS SESSIONS: the follower list
 *      is not readable by the person being followed, and this fires from
 *      their own action.
 */
async function announceToFollowers(input: {
  mentorId: string;
  eventType: "mentor_published_campaign" | "mentor_published_note";
  entityId: string;
  payload: Record<string, unknown>;
}): Promise<{ notified: number }> {
  if (!(await isEnabled("enableMentorFollows"))) return { notified: 0 };

  const data = serviceStore();
  const followers = await data.learners.followersOf(input.mentorId);
  if (followers.length === 0) return { notified: 0 };

  const mentor = await data.sessions.profileOf(input.mentorId);

  let notified = 0;
  for (const userId of followers) {
    /*
     * Never notify somebody about their own work. A dual-role person can
     * follow other partners and also publish, and "Anita published
     * something" in Anita's own bell is noise at best.
     */
    if (userId === input.mentorId) continue;

    const result = await notify({
      userId,
      eventType: input.eventType,
      entityId: input.entityId,
      payload: {
        mentorName: mentor?.fullName ?? "Someone you follow",
        ...input.payload,
      },
    });
    // "deduped" and "skipped_opted_out" are correct outcomes, not failures.
    if (result.outcome === "sent" || result.outcome === "dry_run") notified += 1;
  }

  return { notified };
}

/** A pool this partner opened. Followers can join it towards its floor. */
export async function announceNewCampaign(input: {
  mentorId: string;
  campaignId: string;
  campaignTitle: string;
  verticalLabel?: string | null;
}): Promise<{ notified: number }> {
  return announceToFollowers({
    mentorId: input.mentorId,
    eventType: "mentor_published_campaign",
    entityId: input.campaignId,
    payload: {
      campaignTitle: input.campaignTitle,
      verticalLabel: input.verticalLabel ?? null,
    },
  });
}

/** An article. Nothing to pay, nothing to join. */
export async function announceNewNote(input: {
  mentorId: string;
  noteId: string;
  noteTitle: string;
}): Promise<{ notified: number }> {
  return announceToFollowers({
    mentorId: input.mentorId,
    eventType: "mentor_published_note",
    entityId: input.noteId,
    payload: { noteTitle: input.noteTitle },
  });
}
