import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { assessmentRunSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export async function POST(request: Request) {
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = assessmentRunSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try { return ok({ id: await store().assessments.createRun(parsed.data.templateId, parsed.data.opensAt) }, 201); }
  catch (error) { return failFromError(error); }
}
