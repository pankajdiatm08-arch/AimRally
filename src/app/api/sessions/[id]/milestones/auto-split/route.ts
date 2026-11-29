import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { autoSplitMilestonesSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { autoSplitMilestones } from "@/lib/sessions/milestones";

/**
 * Bulk convenience over the ordinary one-at-a-time authoring route: divide
 * the class's own price and duration evenly into N new parts. Each part is
 * an ordinary `session_chapters` row the moment it exists — a mentor
 * overrides a title or price afterward through the base milestones route,
 * same as any manually authored part.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;
  const parsed = autoSplitMilestonesSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const milestones = await autoSplitMilestones({
      sessionId: id, mentorId: identity.userId, parts: parsed.data.parts,
    });
    return ok({ milestones }, 201);
  } catch (e) {
    return failFromError(e);
  }
}
