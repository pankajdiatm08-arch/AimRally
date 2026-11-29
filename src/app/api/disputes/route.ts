import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { raiseDisputeSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { raiseDispute } from "@/lib/disputes/service";

/**
 * Disputes on a session (F23).
 *
 * GET is scoped by RLS to parties of the session; there is no listing of
 * everyone's disputes here. The admin queue is /api/admin/disputes.
 */
export async function GET(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const sessionId = new URL(req.url).searchParams.get("sessionId");
  if (!sessionId) return fail("VALIDATION_FAILED", "sessionId is required.", 422, "sessionId");

  const data = store();
  const disputes = await data.disputes.forSession(sessionId);

  // Whether THIS learner has already voted, so the UI does not offer twice.
  const mine = await Promise.all(
    disputes.map(async (d) => ({
      disputeId: d.id,
      voted: await data.disputes.hasVoted(d.id, identity.userId),
    }))
  );

  return ok({ disputes, myVotes: mine, settings: await data.disputes.settings() });
}

/**
 * Raise, or add a vote to, a dispute on one tranche.
 *
 * A single complaint does not hold anything — `trancheHeld` only becomes
 * true once a majority of the PAID learners has voted. The response says
 * which it was, so the UI can be honest about it.
 */
export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = raiseDisputeSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    return ok(await raiseDispute(parsed.data));
  } catch (e) {
    return failFromError(e);
  }
}
