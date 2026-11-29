import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { offlineConsultingInviteSchema } from "@/lib/api/validation";
import { requireAuth } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = await requireAuth();
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = offlineConsultingInviteSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const { id } = await context.params;
  try { return ok({ userId: await store().offlineConsulting.inviteLearner(id, parsed.data.username) }); }
  catch (error) { return failFromError(error); }
}
