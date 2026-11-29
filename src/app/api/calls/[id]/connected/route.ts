/**
 * POST /api/calls/:id/connected — a browser reports its peer connection
 * reached `connected` (migration 229). Either side may report it; the second
 * report changes nothing. This is where the call's duration starts.
 *
 * Not gated on the flag: it belongs to a call already accepted, and
 * switching calls off must not strand one mid-setup in a half state.
 */
import { fail, failValidation, ok } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { callFailure } from "@/lib/calls/http";
import { markConnected } from "@/lib/calls/service";
import { callIdSchema } from "@/lib/calls/validation";

export const dynamic = "force-dynamic";

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;
  const callId = callIdSchema.safeParse(id);
  if (!callId.success) return failValidation(callId.error);

  try {
    return ok(await markConnected(callId.data));
  } catch (e) {
    return callFailure(e);
  }
}
