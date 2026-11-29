import { ok, fail, failFromError, failValidation,failDisabled } from "@/lib/api/response";
import { recordingProgressSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  if (!(await isEnabled("enableRecordings")) || !(await isEnabled("enablePlaybackResume"))) {
    return failDisabled();
  }
  const parsed = recordingProgressSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const { id } = await params;
  try {
    return ok(await store().liveDelivery.saveRecordingProgress({
      sessionId: id,
      positionSeconds: parsed.data.positionSeconds,
      durationSeconds: parsed.data.durationSeconds ?? null,
      completed: parsed.data.completed,
    }));
  } catch (error) {
    return failFromError(error);
  }
}
