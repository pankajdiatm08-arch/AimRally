import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { cancelSessionSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { cancelSession } from "@/lib/sessions/scheduling";

/**
 * Cancel a session. The mentor, or an admin acting when a mentor is
 * unreachable — in which case the audit row records the admin as the actor,
 * not the mentor.
 *
 * An abandonment flag applies only once the session was CONFIRMED. Killing
 * a pool that never filled is housekeeping; penalising that would leave
 * dead sessions standing rather than being tidied away.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;
  const parsed = cancelSessionSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const result = await cancelSession({
      sessionId: id,
      reason: parsed.data.reason,
      actorId: identity.userId,
    });
    return ok(result);
  } catch (e) {
    return failFromError(e);
  }
}
