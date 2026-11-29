import { ok, fail, failFromError } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";

/**
 * Join the waitlist for a full session, or claim a seat you were offered.
 *
 * A full session currently turns a learner away with nothing offered — that
 * is demand walking out at the moment it was strongest.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;
  const entry = await store().waitlist.mine(id, identity.userId);
  return ok({ entry });
}

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;

  try {
    // Idempotent: joining twice keeps your position rather than sending you
    // to the back for an impatient click.
    const result = await store().waitlist.join(id);
    return ok(result, result.created ? 201 : 200);
  } catch (e) {
    return failFromError(e);
  }
}
