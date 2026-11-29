import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { assessmentQuestionSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const { id } = await context.params;
  const parsed = assessmentQuestionSchema.safeParse({ templateId: id, ...await request.json().catch(() => ({})) });
  if (!parsed.success) return failValidation(parsed.error);
  try {
    const questionId = await store().assessments.upsertQuestion({
      ...parsed.data,
      questionId: parsed.data.questionId || null,
      explanation: parsed.data.explanation || null,
    });
    return ok({ id: questionId }, parsed.data.questionId ? 200 : 201);
  } catch (error) { return failFromError(error); }
}
