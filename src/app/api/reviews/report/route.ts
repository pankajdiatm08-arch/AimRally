import { ok, fail, failFromError, failValidation,failDisabled } from "@/lib/api/response";
import { reportReviewSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Report a review. Any signed-in person who can see it — the RPC itself
 * refuses the review's own author with `CONFLICT`, since reporting your own
 * review is a request to delete it, a different action offered through
 * support instead.
 */
export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  if (!(await isEnabled("enableReviewModeration"))) {
    return failDisabled();
  }

  const parsed = reportReviewSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const reportId = await store().community.reportReview(
      parsed.data.ratingId, parsed.data.reason, parsed.data.detail
    );
    return ok({ reportId });
  } catch (e) {
    return failFromError(e);
  }
}
