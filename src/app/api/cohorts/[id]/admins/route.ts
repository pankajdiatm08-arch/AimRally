import { z } from "zod";
import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ userId: z.string().uuid() });
/*
 * 9 Oct 2026: an owner assigns by USERNAME — the handle people actually
 * know — not by a raw user id ("Their user id" was insider talk, flagged in
 * review). The username resolves through the same `find_profile_by_username`
 * member invites use; the assignment itself is unchanged and still
 * owner-only inside the function. The id form stays for removal, which is
 * driven from the listed admins.
 */
const assignSchema = z.union([
  z.object({ userId: z.string().uuid() }),
  z.object({ username: z.string().trim().min(3).max(40) }),
]);

/**
 * Who runs one cohort (154).
 *
 * Before this, `can_admin_cohort` meant "any admin of the owning
 * institution" — a college with twenty batches and twenty coordinators gave
 * all twenty the run of all twenty, including removing learners from batches
 * they had nothing to do with. Staff are now scoped to the cohorts they are
 * assigned to; owners still administer everything, because somebody has to
 * be able to take over a batch whose coordinator has left.
 *
 * ⚠️  ASSIGNMENT IS OWNER-ONLY, ENFORCED IN THE FUNCTION. If scoped staff
 *     could assign each other, any one of them could grant themselves every
 *     batch and the scoping would be decoration.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;
  try {
    // Returns empty for somebody who cannot administer the cohort — the read
    // is gated inside the function, not here.
    return ok({ admins: await store().cohorts.cohortAdmins(id) });
  } catch (error) {
    return failFromError(error);
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;
  const parsed = assignSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const data = store();
    let userId: string;
    if ("username" in parsed.data) {
      const person = await data.cohorts.findByUsername(parsed.data.username);
      if (!person) return fail("NOT_FOUND", "No one has that username. Check the spelling with them.", 404);
      userId = person.userId;
    } else {
      userId = parsed.data.userId;
    }
    await data.cohorts.assignCohortAdmin(id, userId);
    return ok({ cohortId: id, userId }, 201);
  } catch (error) {
    return failFromError(error);
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;
  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    await store().cohorts.removeCohortAdmin(id, parsed.data.userId);
    return ok({ cohortId: id, userId: parsed.data.userId });
  } catch (error) {
    return failFromError(error);
  }
}
