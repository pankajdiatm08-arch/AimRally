import { fail, failFromError, failValidation, ok } from "@/lib/api/response";
import { updateLearnerCredentialSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(["learner"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const { id } = await context.params;
  const parsed = updateLearnerCredentialSchema.safeParse({ id, ...await request.json().catch(() => ({})) });
  if (!parsed.success) return failValidation(parsed.error);
  try { await store().learnerCredentials.update(parsed.data); return ok({ updated: true }); }
  catch (error) { return failFromError(error); }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(["learner"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const { id } = await context.params;
  try { await store().learnerCredentials.remove(id); return ok({ deleted: true }); }
  catch (error) { return failFromError(error); }
}
