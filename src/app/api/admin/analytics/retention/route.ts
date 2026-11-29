import { fail, failFromError, failValidation, ok } from "@/lib/api/response";
import { analyticsRetentionSchema } from "@/lib/api/validation";
import { requireScope } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export async function PATCH(request: Request) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  if (!(await isEnabled("enableNativeAnalytics"))) {
    return fail("FEATURE_DISABLED", "First-party analytics is switched off.", 403);
  }
  const parsed = analyticsRetentionSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    const retentionDays = await store().analytics.setRetention(
      parsed.data.retentionDays,
      parsed.data.reason,
    );
    return ok({ retentionDays });
  } catch (error) {
    return failFromError(error);
  }
}
