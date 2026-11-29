import { ok, fail, failFromError } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { completeSession } from "@/lib/sessions/service";

/**
 * Mark the session delivered.
 *
 * This is where reputation is banked, and for a FREE session that is the
 * whole point: it counts toward sessions completed and learners taught
 * exactly as a paid one does. That is how a newcomer earns a first paid
 * booking.
 */
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;

  try {
    const { attended, summary } = await completeSession(id, identity.userId);
    return ok({ session: summary, attended });
  } catch (e) {
    return failFromError(e);
  }
}
