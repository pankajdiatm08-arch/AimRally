import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { claimReferralSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * F42 — referral rewards.
 *
 * GET returns the caller's own code and who they have brought. The
 * referred person is never told who referred them: that is a relationship
 * neither party agreed to publish, and RLS enforces it independently.
 */
export async function GET() {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  if (!(await isEnabled("enableReferrals"))) {
    return ok({ enabled: false, code: null, referrals: [] });
  }

  try {
    const data = store();
    return ok({
      enabled: true,
      code: await data.discovery.myReferralCode(),
      referrals: await data.discovery.myReferrals(identity.userId),
    });
  } catch (e) {
    return failFromError(e);
  }
}

/**
 * Claim somebody's code. Called once, at or just after registration.
 *
 * ⚠️  ALWAYS 200, WHATEVER HAPPENS. An unknown code, a self-referral and
 *     an already-referred account all return `claimed: false`. Telling a
 *     new learner their friend's code was wrong also tells an attacker
 *     which codes exist — and a mistyped code must never be able to block
 *     somebody from finishing signup.
 */
export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  if (!(await isEnabled("enableReferrals"))) {
    return ok({ claimed: false });
  }

  const parsed = claimReferralSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    return ok({ claimed: await store().discovery.claimReferral(parsed.data.code) });
  } catch {
    // Even a thrown error is flattened: this endpoint has exactly one
    // observable shape, deliberately.
    return ok({ claimed: false });
  }
}
