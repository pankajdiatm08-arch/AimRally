import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { adminSetMilestoneAutoSplitSettingsSchema } from "@/lib/api/validation";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export async function GET() {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  try {
    return ok(await store().liveDelivery.autoSplitSettings());
  } catch (error) { return failFromError(error); }
}

export async function PATCH(request: Request) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = adminSetMilestoneAutoSplitSettingsSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    await store().liveDelivery.adminSetAutoSplitSettings(parsed.data);
    return ok(null);
  } catch (error) { return failFromError(error); }
}
