/**
 * The FAQ review queue.
 *
 * ⚠️  `requireScope("safety")`, NEVER `requireAdmin()` — 023's separation,
 *     the same one the photograph queue draws. The person clearing
 *     verification documents should not also be reading every answer a
 *     stranger wrote about their own class.
 *
 * ⚠️  NOT GATED ON `enablePoolFaq`, DELIBERATELY, and this matches
 *     `/api/admin/media`. Switching the feature off does not un-write
 *     what is already pending; gating the queue on the same flag would
 *     mean that turning the feature off — the thing an operator does when
 *     something has gone wrong — also removes the screen for dealing with
 *     what went wrong. The flag closes the door on new material, never on
 *     handling material already inside.
 */
import { fail, failFromError, failValidation, ok } from "@/lib/api/response";
import { moderateFaqEntrySchema } from "@/lib/api/validation";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  const guard = await requireScope("safety");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  try {
    return ok({ entries: await store().faq.pendingReview(50) });
  } catch (error) {
    return failFromError(error);
  }
}

export async function POST(req: Request) {
  const guard = await requireScope("safety");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = moderateFaqEntrySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const result = await store().faq.moderate(
      parsed.data.entryId,
      parsed.data.decision,
      parsed.data.reason ?? null,
    );
    return ok({ ...result, entries: await store().faq.pendingReview(50) });
  } catch (error) {
    return failFromError(error);
  }
}
