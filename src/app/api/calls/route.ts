/**
 * POST /api/calls — ring somebody about a class you share (migration 229).
 *
 * A learner names only the class: the callee is the class's partner, worked
 * out in Postgres. A partner names the class and one of its learners, and
 * Postgres checks that learner really holds a confirmed seat. Nobody can be
 * rung by id alone — the relationship is re-derived on every call.
 *
 * Idempotent per pair: a double tap answers 200 with the call already
 * ringing instead of 201 with a second one.
 */
import { fail, failDisabled, failValidation, ok } from "@/lib/api/response";
import { readJsonObject } from "@/lib/api/body";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { callFailure } from "@/lib/calls/http";
import { startCall } from "@/lib/calls/service";
import { startCallSchema } from "@/lib/calls/validation";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  if (!(await isEnabled("enableInAppCalls"))) return failDisabled();

  const parsed = startCallSchema.safeParse(await readJsonObject(req));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const result = await startCall(parsed.data.sessionId, parsed.data.calleeId ?? null);
    return ok(result, result.existing ? 200 : 201);
  } catch (e) {
    return callFailure(e);
  }
}
