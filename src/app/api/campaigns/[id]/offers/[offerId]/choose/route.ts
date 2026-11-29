import { z } from "zod";
import { ok, fail, failFromError } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { choosePoolPartner } from "@/lib/campaigns/service";

const idSchema = z.string().uuid();

/**
 * 265. The pool's creator chooses who teaches it.
 *
 * Any signed-in person may ask; only the creator is answered yes, and the
 * database is what says so (`choose_pool_partner`) — the creator may be
 * acting as a learner or a partner, so no role guard belongs here.
 */
export async function POST(_req: Request, ctx: { params: Promise<{ id: string; offerId: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { offerId } = await ctx.params;
  if (!idSchema.safeParse(offerId).success) return fail("NOT_FOUND", "No such offer.", 404);

  try {
    return ok({ campaign: await choosePoolPartner(offerId) });
  } catch (e) {
    return failFromError(e);
  }
}
