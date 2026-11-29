import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { offlineConsultingInviteResponseSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(["learner"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = offlineConsultingInviteResponseSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const { id } = await context.params;
  try { await store().offlineConsulting.respondInvite(id, parsed.data.accept); return ok({ accepted: parsed.data.accept }); }
  catch (error) { return failFromError(error); }
}
