import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { rateSessionSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { rateSession } from "@/lib/sessions/service";

/**
 * Review a session you attended.
 *
 * Three rules, all enforced by a database trigger as well as here: the
 * session must be completed, the rater must have attended it, and a mentor
 * cannot rate their own. A rating that can be faked makes every mentor's
 * average worthless, which is why none of this is left to the UI.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;
  const parsed = rateSessionSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const result = await rateSession({
      sessionId: id,
      raterId: identity.userId,
      stars: parsed.data.stars,
      review: parsed.data.review ?? null,
    });
    return ok(result, 201);
  } catch (e) {
    return failFromError(e);
  }
}
