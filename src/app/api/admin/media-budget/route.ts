import { fail, failFromError, failValidation, ok } from "@/lib/api/response";
import { mediaBudgetSchema } from "@/lib/api/validation";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export async function GET() {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  try {
    return ok(await store().liveDelivery.mediaBudgetSnapshot());
  } catch (error) {
    return failFromError(error);
  }
}

export async function PATCH(request: Request) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = mediaBudgetSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    return ok(await store().liveDelivery.setMediaBudget(parsed.data));
  } catch (error) {
    return failFromError(error);
  }
}
