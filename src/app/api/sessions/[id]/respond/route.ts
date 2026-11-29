import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { scheduleResponseSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { respondToChange } from "@/lib/sessions/scheduling";

/**
 * Accept a new time, or withdraw.
 *
 * ONE path for both reschedules and cancellations, with `refundRequired`
 * that is always false today because every session is free. When payments
 * arrive that flag becomes the trigger, rather than this flow being
 * rebuilt around a free-only assumption.
 *
 * Withdrawing releases the seat, which offers it to the waitlist.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;
  const parsed = scheduleResponseSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const result = await respondToChange({
      sessionId: id,
      userId: identity.userId,
      response: parsed.data.response,
    });
    return ok(result);
  } catch (e) {
    return failFromError(e);
  }
}
