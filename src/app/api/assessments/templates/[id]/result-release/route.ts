import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { resultReleaseSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";

/**
 * Choose when marks appear for this test (123): the moment a candidate
 * submits, or when the creator releases them per run.
 *
 * ⚠️  Switching back to `immediate` while marks are held is refused. It would
 *     reveal every held mark at once with no audit row and no timestamp —
 *     `/api/assessments/runs/[id]/release` is the recorded path, and the
 *     refusal says so.
 */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const { id } = await context.params;
  const parsed = resultReleaseSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    await store().assessments.setResultRelease(id, parsed.data.mode);
    return ok({ mode: parsed.data.mode });
  } catch (error) {
    return failFromError(error);
  }
}
