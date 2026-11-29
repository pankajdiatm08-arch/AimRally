import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { assessmentSubmitSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(["learner"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const { id } = await context.params;
  try { return ok(await store().assessments.payload(id)); }
  catch (error) { return failFromError(error); }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(["learner"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const { id } = await context.params;
  const parsed = assessmentSubmitSchema.safeParse({ attemptId: id, ...await request.json().catch(() => ({})) });
  if (!parsed.success) return failValidation(parsed.error);
  try { return ok(await store().assessments.submit(id, parsed.data.answers)); }
  catch (error) { return failFromError(error); }
}
