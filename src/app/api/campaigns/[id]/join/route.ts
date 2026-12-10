import { getIdentity } from "@/lib/auth/guards";
import { joinCampaign } from "@/lib/campaigns/service";
import { fail, failFromError, ok } from "@/lib/api/response";

/** Reserve one learner seat from the shared public pool link. */
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;
  try {
    return ok(await joinCampaign({ campaignId: id, userId: identity.userId }));
  } catch (error) {
    return failFromError(error);
  }
}
