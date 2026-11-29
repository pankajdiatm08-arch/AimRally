import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { moderateMediaSchema } from "@/lib/api/validation";
import { requireScope } from "@/lib/auth/guards";
import { moderateMedia, pendingMediaForReview } from "@/lib/media/service";

/**
 * The media review queue.
 *
 * ⚠️  `requireScope("safety")`, NOT `requireAdmin()`.
 *
 *     Looking at every photograph a stranger has uploaded is a safety act,
 *     and migration 023 exists precisely so that the person hired to clear
 *     the verification queue cannot also do this. `requireAdmin()` here
 *     would quietly hand it to all four scopes.
 *
 *     `pendingMediaForReview()` reads through `serviceStore()` and grants
 *     nothing itself — this line is the whole authority check, on both
 *     verbs.
 */
export async function GET() {
  const guard = await requireScope("safety");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  try {
    return ok({ assets: await pendingMediaForReview() });
  } catch (e) {
    return failFromError(e);
  }
}

export async function POST(req: Request) {
  const guard = await requireScope("safety");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = moderateMediaSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const d = parsed.data;

  try {
    return ok(
      await moderateMedia({
        assetId: d.assetId,
        decision: d.decision,
        reason: (d.reason ?? "").trim() || null,
      })
    );
  } catch (e) {
    return failFromError(e);
  }
}
