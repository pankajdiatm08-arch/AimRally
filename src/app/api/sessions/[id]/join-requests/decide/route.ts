import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { decideJoinRequestSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { decideJoinRequest } from "@/lib/sessions/service";

/**
 * Mentor-only. Approval admits in the same call — see decideJoinRequest.
 * The session id in the URL is cross-checked against the request's own
 * session, so a request id cannot be decided through the wrong session.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;
  const parsed = decideJoinRequestSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const result = await decideJoinRequest({ ...parsed.data, sessionId: id });
    return ok(result);
  } catch (e) {
    return failFromError(e);
  }
}
