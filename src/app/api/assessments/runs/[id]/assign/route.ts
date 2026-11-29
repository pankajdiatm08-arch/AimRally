import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { assessmentAssignmentSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const { id } = await context.params;
  const parsed = assessmentAssignmentSchema.safeParse({ runId: id, ...await request.json().catch(() => ({})) });
  if (!parsed.success) return failValidation(parsed.error);
  try { return ok({ userId: await store().assessments.assignLearner(id, parsed.data.username, parsed.data.required) }); }
  catch (error) { return failFromError(error); }
}
