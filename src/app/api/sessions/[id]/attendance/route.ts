import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { markAttendanceSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { markAttendance } from "@/lib/sessions/service";

/**
 * The mentor records who turned up.
 *
 * Attendance is what gates the right to review (F32 — verified attendees
 * only), so a learner must never be able to set it for themselves. RLS
 * enforces that independently: the update policy on session_participants
 * only admits the session's mentor.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;
  const parsed = markAttendanceSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const session = await markAttendance({
      sessionId: id,
      actorId: identity.userId,
      present: parsed.data.present,
      absent: parsed.data.absent,
    });
    return ok({ session, attended: session.attendedCount });
  } catch (e) {
    return failFromError(e);
  }
}
