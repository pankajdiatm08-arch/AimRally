import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { updateCohortSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Rename, redate or close a cohort (153).
 *
 * ⚠️  A SEPARATE PATH RATHER THAN A VERB ON `/api/cohorts/[id]`.
 *
 *     PATCH there already means "respond to my invitation" — a learner
 *     accepting or declining. Overloading it so the same verb on the same
 *     path means two unrelated things depending on the body is how an
 *     invitation response ends up renaming somebody's batch. The cost of a
 *     second path is one segment; the cost of the overload is a class of bug
 *     nobody finds by reading either handler alone.
 *
 * Authorisation is `can_admin_cohort` inside the function, not here: a
 * cohort MEMBER must not be able to rename the batch they are in, and that
 * rule belongs where every other cohort rule lives.
 */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;
  const parsed = updateCohortSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    await store().cohorts.updateCohort(id, parsed.data);
    return ok({ cohortId: id, ...parsed.data });
  } catch (error) {
    return failFromError(error);
  }
}
