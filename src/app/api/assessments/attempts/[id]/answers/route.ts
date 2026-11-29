import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { saveAssessmentAnswerSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";

/**
 * Save ONE answer as the candidate works (120).
 *
 * ⚠️  THIS IS WHAT MAKES A LOST CONNECTION SURVIVABLE. Before it, the whole
 *     attempt lived in the browser until submit, so a flat battery or a
 *     dropped connection thirty seconds from the end lost everything. On
 *     Indian mobile data that is not an edge case.
 *
 * Last write wins per question, so the client can fire on every change
 * without coordinating.
 */
export async function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(["learner"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const { id } = await context.params;
  const parsed = saveAssessmentAnswerSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    await store().assessments.saveAnswer(id, parsed.data.questionId, parsed.data.answers);
    return ok({ saved: true });
  } catch (error) {
    return failFromError(error);
  }
}
