import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { createAdvisorySchema } from "@/lib/api/validation";
import { getIdentity, requireRole } from "@/lib/auth/guards";
import { createAdvisory, listAdvisory } from "@/lib/advisory/service";

export async function GET() {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  try {
    return ok({ requests: await listAdvisory() });
  } catch (error) {
    return failFromError(error);
  }
}

export async function POST(request: Request) {
  const guard = await requireRole(["learner"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = createAdvisorySchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const id = await createAdvisory({
      ...parsed.data,
      contextSummary: parsed.data.contextSummary || null,
      preferredPartnerId: parsed.data.preferredPartnerId || null,
      joiningDate: parsed.data.joiningDate || null,
      desiredStartAt: parsed.data.desiredStartAt || null,
    });
    return ok({ id }, 201);
  } catch (error) {
    return failFromError(error);
  }
}
