import { ok, fail, failFromError } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";

/**
 * Take the seat you were offered.
 *
 * The offer is held for 12 hours and then passes down the list. Claiming
 * goes through the RPC because the seat count must be re-checked inside the
 * same statement — an offer is not a reservation until it is claimed.
 */
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;

  try {
    await store().waitlist.claim(id);
    const session = await store().sessions.summary(id);
    return ok({ claimed: true, session });
  } catch (e) {
    return failFromError(e);
  }
}
