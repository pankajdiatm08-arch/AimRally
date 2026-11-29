/**
 * GET /api/calls/targets?sessionId= — who the signed-in person may call
 * about this class (migration 229). The class page renders the same answer
 * server-side; this is for a client refresh and for the probe.
 *
 * Takes no person id, by design: it can only ever describe the caller's own
 * relationship to the class, so it cannot be used to look anybody else up.
 */
import { fail, failDisabled, failValidation, ok } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { callFailure } from "@/lib/calls/http";
import { callTargets } from "@/lib/calls/service";
import { targetsQuerySchema } from "@/lib/calls/validation";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  if (!(await isEnabled("enableInAppCalls"))) return failDisabled();

  const parsed = targetsQuerySchema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    return ok(await callTargets(parsed.data.sessionId));
  } catch (e) {
    return callFailure(e);
  }
}
