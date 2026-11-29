import { ok, fail, failFromError } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * A learner's own history and what to do next (F46).
 *
 * One projection rather than five round trips: the page needs completed
 * sessions, upcoming ones, milestone counts and suggestions all at once,
 * and each separately is a query the page would make anyway.
 *
 * Your own history, or an admin's view of it. `learner_progress` re-checks
 * that in the database — the `?userId=` below is a convenience for the
 * admin case, not an authorisation.
 */
export async function GET(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const asked = new URL(req.url).searchParams.get("userId");
  const userId = asked ?? identity.userId;

  try {
    const data = store();
    const [progress, suggested] = await Promise.all([
      data.learners.progress(userId),
      data.learners.suggestedNext(userId),
    ]);
    return ok({ ...progress, suggested });
  } catch (e) {
    return failFromError(e);
  }
}
