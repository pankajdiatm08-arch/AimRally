import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { offlineConsultingDecisionSchema } from "@/lib/api/validation";
import { requireAuth } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = await requireAuth();
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = offlineConsultingDecisionSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const { id } = await context.params;
  try {
    if (parsed.data.action === "accept") return ok(await store().offlineConsulting.accept(id));
    if (parsed.data.action === "decline") { await store().offlineConsulting.decline(id, parsed.data.reason || null); return ok({ declined: true }); }
    await store().offlineConsulting.cancel(id, parsed.data.reason || "Cancelled by requester");
    return ok({ cancelled: true });
  } catch (error) { return failFromError(error); }
}
