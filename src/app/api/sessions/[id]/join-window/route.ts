import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { setJoinWindowSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";

/**
 * The late-join window for one session, if the mentor has opened one.
 * Readable by anyone signed in — a learner needs it before enrolling to
 * know whether to show "Join now" or "Request to join".
 */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;
  return ok({ window: await store().joinWindows.forSession(id) });
}

/**
 * Mentor-only. Opens or replaces the window. Authorisation, the flag
 * check and the 'auto' time computation all happen inside
 * `set_join_window` — this route is a thin pass-through.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;
  const parsed = setJoinWindowSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const window = await store().joinWindows.set({
      sessionId: id,
      mode: parsed.data.mode,
      opensAt: parsed.data.opensAt,
      closesAt: parsed.data.closesAt,
    });
    return ok({ window });
  } catch (e) {
    return failFromError(e);
  }
}
