import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { editCampaignTermsSchema, editDetailsSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";

/**
 * One campaign, as a prospective joiner sees it: the count, the aggregate
 * and the pooled value — never individual names (Feature 16, privacy).
 *
 * The exception is the accepting MENTOR, who is deliberately identified:
 * a learner about to pay is entitled to know who will teach them, and the
 * payload carries a link to their public profile so every surface that
 * mentions a mentor can reach it (S12.1 scenario 5).
 */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const data = store();

  const campaign = await data.campaigns.summary(id);
  if (!campaign) return fail("NOT_FOUND", "No such campaign.", 404);

  const identity = await getIdentity();
  const joined = identity ? await data.campaigns.isMember(id, identity.userId) : false;

  const mentor = campaign.mentorId
    ? await data.mentors.publicProfile(campaign.mentorId)
    : null;

  return ok({
    campaign,
    joined,
    mentor: mentor
      ? {
          userId: mentor.userId,
          fullName: mentor.fullName,
          verifiedTitle: mentor.verifiedTitle,
          profileUrl: `/mentors/${mentor.userId}`,
        }
      : null,
  });
}

/**
 * The originating learner fixes their own words. Stops working once a
 * partner has accepted — from then on the description is part of what they
 * agreed to teach, so it changes through staff or not at all.
 */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!(await getIdentity())) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = editDetailsSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    return ok(await store().campaigns.updateDetails(
      id, parsed.data.title, parsed.data.description,
    ));
  } catch (e) {
    return failFromError(e);
  }
}

/** Staff-only change of subject or per-learner price, with a written reason. */
export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!(await getIdentity())) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = editCampaignTermsSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    return ok(await store().campaigns.updateTerms({
      campaignId: id,
      vertical: parsed.data.vertical,
      perLearnerPaise: parsed.data.perLearnerPaise,
      reason: parsed.data.reason,
    }));
  } catch (e) {
    return failFromError(e);
  }
}
