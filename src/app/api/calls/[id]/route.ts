/**
 * GET /api/calls/:id?since=N — one participant's view of a call, the other
 * side's signals after id N, and the call's transitions (migration 229).
 * It is also the heartbeat: a call both sides stop polling is ended.
 *
 * ⚠️  NOT GATED ON THE FLAG. Switching calls off stops new calls; it must
 *     never strand two people already on one. `featureOn` in the answer is
 *     how their browsers learn it and wind the call down themselves.
 *
 * Anybody who is not one of the two participants gets 404 — the same answer
 * as a call that does not exist.
 */
import { fail, failValidation, ok } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { callFailure } from "@/lib/calls/http";
import { pollCall } from "@/lib/calls/service";
import { callIdSchema, pollQuerySchema } from "@/lib/calls/validation";

export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;
  const callId = callIdSchema.safeParse(id);
  if (!callId.success) return failValidation(callId.error);
  const query = pollQuerySchema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!query.success) return failValidation(query.error);

  try {
    return ok(await pollCall(callId.data, query.data.since));
  } catch (e) {
    return callFailure(e);
  }
}
