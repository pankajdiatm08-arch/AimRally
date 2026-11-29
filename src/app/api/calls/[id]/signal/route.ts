/**
 * POST /api/calls/:id/signal — one WebRTC offer, answer or ICE candidate
 * (migration 229). Participants only, shape-checked here, size- and
 * count-capped again in Postgres.
 *
 * `hangup` is accepted for completeness and ends the call exactly as
 * /end does, so it is not gated on the flag either.
 */
import { fail, failDisabled, failValidation, ok } from "@/lib/api/response";
import { readJsonObject } from "@/lib/api/body";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { callFailure } from "@/lib/calls/http";
import { postSignal } from "@/lib/calls/service";
import { callIdSchema, signalSchema } from "@/lib/calls/validation";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;
  const callId = callIdSchema.safeParse(id);
  if (!callId.success) return failValidation(callId.error);
  const parsed = signalSchema.safeParse(await readJsonObject(req));
  if (!parsed.success) return failValidation(parsed.error);
  if (parsed.data.kind !== "hangup" && !(await isEnabled("enableInAppCalls"))) return failDisabled();

  try {
    return ok(await postSignal(callId.data, parsed.data.kind, parsed.data.payload));
  } catch (e) {
    return callFailure(e);
  }
}
