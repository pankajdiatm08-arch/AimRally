import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { createOfflineConsultingSchema } from "@/lib/api/validation";
import { getIdentity, requireRole } from "@/lib/auth/guards";
import { createOfflineConsulting, listOfflineConsulting } from "@/lib/offlineConsulting/service";

export async function GET() {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  try { return ok({ requests: await listOfflineConsulting() }); }
  catch (error) { return failFromError(error); }
}

export async function POST(request: Request) {
  const guard = await requireRole(["learner"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = createOfflineConsultingSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    const id = await createOfflineConsulting({
      ...parsed.data,
      preferredPartnerId: parsed.data.preferredPartnerId || null,
      areaLabel: parsed.data.areaLabel || null,
      costResponsibilityNote: parsed.data.costResponsibilityNote || null,
      logisticsNote: parsed.data.logisticsNote || null,
    });
    return ok({ id }, 201);
  } catch (error) { return failFromError(error); }
}
