import { fail, failFromError, ok } from "@/lib/api/response";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(["learner"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const { id } = await context.params;
  try { await store().learnerCredentials.deleteLink(id); return ok({ deleted: true }); }
  catch (error) { return failFromError(error); }
}
