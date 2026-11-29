import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { moderateReviewSchema } from "@/lib/api/validation";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Hide a reported review, or dismiss the report and leave it as written.
 *
 * `moderate_review` (safety scope) resolves every OPEN report on the rating
 * in the same transaction and recomputes the mentor's average — this route
 * only carries the arguments.
 */
export async function POST(req: Request) {
  const guard = await requireScope("safety");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = moderateReviewSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    await store().community.moderateReview(
      parsed.data.ratingId, parsed.data.hide, parsed.data.reason
    );
    return ok({ hidden: parsed.data.hide });
  } catch (e) {
    return failFromError(e);
  }
}
