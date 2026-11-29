/**
 * POST /api/calls/:id/end — hang up, cancel, or report that the call could
 * not connect (migration 229).
 *
 * ⚠️  NEVER GATED ON THE FLAG, AND IDEMPOTENT. Ending a call must always
 *     work, including in the minutes after an admin switched calls off, and
 *     a second hang-up (two taps, or both people at once) answers 200 with
 *     `alreadyEnded: true` rather than an error.
 */
import { fail, failValidation, ok } from "@/lib/api/response";
import { readJsonObject } from "@/lib/api/body";
import { getIdentity } from "@/lib/auth/guards";
import { callFailure } from "@/lib/calls/http";
import { endCall } from "@/lib/calls/service";
import { callIdSchema, endSchema } from "@/lib/calls/validation";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;
  const callId = callIdSchema.safeParse(id);
  if (!callId.success) return failValidation(callId.error);
  const parsed = endSchema.safeParse(await readJsonObject(req));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    return ok(await endCall(callId.data, parsed.data.reason));
  } catch (e) {
    return callFailure(e);
  }
}
