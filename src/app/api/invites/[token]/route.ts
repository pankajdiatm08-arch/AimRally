import { ok, fail } from "@/lib/api/response";
import { store } from "@/lib/db";

/**
 * What an invited peer sees before deciding. Deliberately thin: the topic,
 * the price, how many have already committed and the pooled value — never
 * who they are (Feature 16, privacy scenario).
 *
 * Public by token. The token is the authorisation.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const data = store();

  const invite = await data.campaigns.inviteByToken(token);
  if (!invite) return fail("NOT_FOUND", "No such invite.", 404);

  const expired = invite.status === "expired" || invite.expiresAt <= new Date().toISOString();
  const campaign = await data.campaigns.summary(invite.campaignId);
  if (!campaign) return fail("NOT_FOUND", "No such campaign.", 404);

  // The accepting mentor is named, with a link to their public profile —
  // an invited peer deciding whether to commit money should be able to
  // check who is teaching before they do.
  const mentor = campaign.mentorId
    ? await data.mentors.publicProfile(campaign.mentorId)
    : null;

  return ok({
    invite: { status: expired ? "expired" : invite.status, expiresAt: invite.expiresAt },
    mentor: mentor
      ? {
          userId: mentor.userId,
          fullName: mentor.fullName,
          verifiedTitle: mentor.verifiedTitle,
          profileUrl: `/mentors/${mentor.userId}`,
        }
      : null,
    campaign: {
      id: campaign.id,
      title: campaign.title,
      verticalKey: campaign.verticalKey,
      description: campaign.description,
      perLearnerPaise: campaign.perLearnerPaise,
      learnerCount: campaign.learnerCount,
      pooledPaise: campaign.pooledPaise,
      status: campaign.status,
      expiresAt: campaign.expiresAt,
    },
  });
}
