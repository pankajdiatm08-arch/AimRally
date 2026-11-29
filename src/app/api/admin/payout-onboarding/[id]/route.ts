import { fail, failFromError, failValidation, ok } from "@/lib/api/response";
import { adminResolvePayoutOnboardingSchema } from "@/lib/api/validation";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = await requireScope("finance");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = adminResolvePayoutOnboardingSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const { id } = await context.params;
  try {
    await store().payments.adminResolvePayoutOnboarding({ requestId: id, ...parsed.data });
    return ok({ updated: true });
  } catch (error) { return failFromError(error); }
}
