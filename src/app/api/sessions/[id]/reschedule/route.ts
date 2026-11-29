import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { rescheduleSessionSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { rescheduleSession } from "@/lib/sessions/scheduling";

/**
 * Move a session. Only the mentor, only a live one, at most twice, never
 * into the past — all enforced in the database as well as here.
 *
 * Every participant's acceptance is reset: a time they agreed to is not a
 * time they have agreed to.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;
  const parsed = rescheduleSessionSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const result = await rescheduleSession({
      sessionId: id,
      newStartsAt: parsed.data.scheduledAt,
      reason: parsed.data.reason,
    });
    return ok({
      ...result,
      note: result.late
        ? "Under 24 hours' notice — this is recorded against your history."
        : undefined,
    });
  } catch (e) {
    return failFromError(e);
  }
}
