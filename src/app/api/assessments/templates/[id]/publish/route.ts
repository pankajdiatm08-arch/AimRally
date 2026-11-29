import { ok, fail, failFromError } from "@/lib/api/response";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const { id } = await context.params;
  try { await store().assessments.publishTemplate(id); return ok({ published: true }); }
  catch (error) { return failFromError(error); }
}
