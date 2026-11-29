/**
 * GET /api/calls/incoming — the callee's watcher (migration 229).
 *
 * Polled every few seconds by the signed-in shell while the feature is on
 * and the app is open. There is no push: this poll IS how a call reaches
 * somebody, and fetching a requested call is what moves it to "ringing" —
 * so the caller is told the truth about whether anybody saw it.
 *
 * Answers 403 FEATURE_DISABLED when calls are off, which is the watcher's
 * signal to stop polling for the rest of the page's life.
 */
import { fail, failDisabled, ok } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { callFailure } from "@/lib/calls/http";
import { incomingCall } from "@/lib/calls/service";

export const dynamic = "force-dynamic";

export async function GET() {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  if (!(await isEnabled("enableInAppCalls"))) return failDisabled();

  try {
    return ok(await incomingCall());
  } catch (e) {
    return callFailure(e);
  }
}
