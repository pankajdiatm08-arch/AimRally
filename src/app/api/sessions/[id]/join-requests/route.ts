import { ok, fail, failFromError } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { submitJoinRequest } from "@/lib/sessions/service";

/**
 * The mentor sees every request filed against their session, so they can
 * act on the ones still pending. Anyone else sees only their own most
 * recent request, to render "pending" / "declined" / already-in.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;
  const data = store();
  const session = await data.sessions.get(id);
  if (!session) return fail("NOT_FOUND", "no such class", 404);

  if (session.mentorId === identity.userId) {
    return ok({ requests: await data.joinWindows.requestsForSession(id) });
  }
  return ok({ mine: await data.joinWindows.mine(id, identity.userId) });
}

/**
 * Learner-only. Files a late-join ask. See `submitJoinRequest` for what
 * happens inside an 'auto' window (admitted immediately) versus a
 * 'manual' one (queued for the mentor).
 */
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;
  try {
    const result = await submitJoinRequest(id, identity.userId);
    return ok(result, result.status === "pending" ? 202 : 201);
  } catch (e) {
    return failFromError(e);
  }
}
