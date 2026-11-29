import { z } from "zod";
import { ok, fail, failFromError } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { withdrawPoolOffer } from "@/lib/campaigns/service";

const idSchema = z.string().uuid();

/**
 * 265. A partner takes back their own offer. The database refuses anyone
 * else's and anything no longer open. Works with the switch off: it only
 * ever removes what exists.
 */
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string; offerId: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { offerId } = await ctx.params;
  if (!idSchema.safeParse(offerId).success) return fail("NOT_FOUND", "No such offer.", 404);

  try {
    return ok(await withdrawPoolOffer(offerId));
  } catch (e) {
    return failFromError(e);
  }
}
