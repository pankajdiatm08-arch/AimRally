import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { redeemAssessmentLinkSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";

/**
 * Redeem a share link (121). Grants eligibility by creating the same
 * `assessment_assignments` row a named invitation would, so the existing
 * attempt path takes over from here unchanged.
 *
 * Idempotent: a refresh or a second tab is not a second use, so a single-use
 * link cannot be burned by reloading the page.
 */
export async function POST(req: Request) {
  const identity = await getIdentity();
  // 401 rather than a redirect: the page decides how to ask for sign-in, and
  // it needs to keep the token to come back to.
  if (!identity) return fail("UNAUTHENTICATED", "Sign in to sit this test.", 401);

  const parsed = redeemAssessmentLinkSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const result = await store().assessmentLinks.redeem(parsed.data.token);
    return ok(result);
  } catch (e) {
    return failFromError(e);
  }
}
