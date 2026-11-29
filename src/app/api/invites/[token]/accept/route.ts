import { ok, fail, failFromError } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { acceptInvite } from "@/lib/campaigns/service";

/**
 * Accept an invite and join the pool.
 *
 * Fires `invite_accepted` back to whoever sent it, and — when this join is
 * the one that takes the pot over its viability marker — `pool_reached_floor`
 * to every committed learner.
 *
 * No payment is captured here. A campaign is a commitment to pay, not a
 * payment; money only moves after a mentor accepts.
 */
export async function POST(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { token } = await ctx.params;

  try {
    const campaign = await acceptInvite({ token });
    return ok({ campaign, paymentCaptured: false });
  } catch (e) {
    return failFromError(e);
  }
}
