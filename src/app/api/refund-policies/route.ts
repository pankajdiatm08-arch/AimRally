import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { setSessionTierSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { selectableTiers, setSessionTier } from "@/lib/payments/refundPolicy";

/**
 * The tiers, and which this mentor may pick.
 *
 * `?sessionId=` additionally returns what that session is currently sold
 * under, so a learner can see the terms BEFORE enrolling — which is the
 * whole point of a tier being learner-visible.
 */
export async function GET(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const sessionId = new URL(req.url).searchParams.get("sessionId");
  const data = store();

  return ok({
    ...(await selectableTiers(identity.userId)),
    sessionPolicy: sessionId ? await data.refundPolicies.forSession(sessionId) : null,
    override: await data.refundPolicies.overrideFor(identity.userId),
  });
}

/**
 * A mentor picks a tier for their session.
 *
 * `TIER_NOT_ALLOWED` comes from the database, which re-checks the
 * platform's allowed set intersected with any per-user restriction — an
 * override can only ever narrow.
 */
export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = setSessionTierSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    return ok(await setSessionTier(parsed.data.sessionId, parsed.data.tier));
  } catch (e) {
    return failFromError(e);
  }
}
