import { ok, fail, failFromError, failValidation, failDisabled } from "@/lib/api/response";
import { liveRecordingActionSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { live } from "@/lib/live";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Start recording, from inside the class — the Teams-shaped control (202).
 *
 * The class owner, an accepted co-teacher or an accepted replacement partner
 * may start and stop. Anybody else in the room may ASK, and the owner may
 * grant it. Every branch is a database RPC: the permission rule lives in
 * `can_start_recording`, not here, so a caller reaching the route directly
 * gets the same answer as one going through the UI.
 *
 * ⚠️  THIS RECORDS THE DECISION, NOT THE CAPTURE. With `LIVE_PROVIDER=jitsi`
 *     the provider's `canRecord` is false — public `meet.jit.si` has no
 *     server-side recorder. `provider`/`canRecord` are passed through to the
 *     row so a recording started while nothing could capture is
 *     distinguishable, later, from one started while something could. Where
 *     a provider CAN record, this is the place its API belongs.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  if (!(await isEnabled("enableLiveRecordingControl"))) return failDisabled();

  const { id } = await params;
  try {
    return ok(await store().liveDelivery.recordingState(id));
  } catch (error) {
    return failFromError(error);
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  if (!(await isEnabled("enableLiveRecordingControl"))) return failDisabled();

  const { id } = await params;
  const parsed = liveRecordingActionSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  const data = store().liveDelivery;
  try {
    switch (parsed.data.action) {
      case "start": {
        /*
         * The provider and its capability come from the seam that knows
         * them. The first draft of 202 read a `current_setting` nothing in
         * the app sets, which would have recorded "unknown" for ever.
         */
        const driver = live();
        return ok(await data.startRecording(id, driver.driver, driver.canRecord));
      }
      case "stop":
        return ok(await data.stopRecording(id));
      case "request":
        await data.requestRecordingPermission(id, parsed.data.reason ?? null);
        return ok({ requested: true }, 201);
      case "grant":
        await data.grantRecordingPermission(id, parsed.data.userId);
        return ok({ granted: true });
    }
  } catch (error) {
    return failFromError(error);
  }
}
