import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { saveMilestoneSchema, deleteMilestoneSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { listMilestones, saveMilestone, removeMilestone } from "@/lib/sessions/milestones";

/**
 * Milestones — the parts a multi-session class is broken into, each with its
 * own price, so a learner can buy the parts they actually need (029 + 119).
 *
 * Authoring is mentor-only and has NO time limit: a mentor may add or reshape
 * milestones while setting the class up and while it is running. Quotes
 * already taken are unaffected, because 029 snapshots the amount.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  try {
    return ok(await listMilestones(id));
  } catch (e) {
    return failFromError(e);
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;
  const parsed = saveMilestoneSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const milestone = await saveMilestone({
      sessionId: id, mentorId: identity.userId, ...parsed.data,
    });
    return ok({ milestone }, parsed.data.id ? 200 : 201);
  } catch (e) {
    return failFromError(e);
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;
  const parsed = deleteMilestoneSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    await removeMilestone({ sessionId: id, mentorId: identity.userId, milestoneId: parsed.data.id });
    return ok({ deleted: true });
  } catch (e) {
    return failFromError(e);
  }
}
