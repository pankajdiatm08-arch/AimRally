import { fail, failFromError, failValidation, ok } from "@/lib/api/response";
import { recordingRetentionSettingsSchema } from "@/lib/api/validation";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Platform-only control plane for future hosted class-recording lifetimes. */
export async function GET() {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  try {
    return ok(await store().liveDelivery.recordingRetentionSettings());
  } catch (error) {
    return failFromError(error);
  }
}

export async function PATCH(request: Request) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = recordingRetentionSettingsSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    return ok(await store().liveDelivery.setRecordingRetentionSettings(parsed.data));
  } catch (error) {
    return failFromError(error);
  }
}
