import { ok, fail, failFromError, failValidation,failDisabled } from "@/lib/api/response";
import { replyToReviewSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * A mentor's one reply to a review on their own profile.
 *
 * `reply_to_review` enforces both the ownership check and the one-reply
 * rule (`REVIEW_ALREADY_ANSWERED` on a second attempt) — this route only
 * carries the arguments.
 */
export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  if (!(await isEnabled("enableReviewModeration"))) {
    return failDisabled();
  }

  const parsed = replyToReviewSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    await store().community.replyToReview(parsed.data.ratingId, parsed.data.reply);
    return ok({ replied: true });
  } catch (e) {
    return failFromError(e);
  }
}
