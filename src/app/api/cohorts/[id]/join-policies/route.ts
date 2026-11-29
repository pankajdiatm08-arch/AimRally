import { z } from "zod";
import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * The doors on a cohort (156).
 *
 * ⚠️  READ IS ADMIN-ONLY BECAUSE A CODE IS A SECRET. `cohort_join_policy_list`
 *     returns nothing to anybody who cannot administer the cohort — a
 *     learner who holds one code does not get to enumerate the others, or a
 *     student code becomes a way to discover the teachers' door.
 */
const createSchema = z.object({
  method: z.enum(["open_code", "approval"]),
  memberRole: z.enum(["learner", "mentor"]).default("learner"),
  maxUses: z.number().int().positive().max(10_000).nullish(),
  expiresAt: z.string().datetime({ offset: true }).nullish(),
});

const patchSchema = z.object({
  policyId: z.string().uuid(),
  action: z.enum(["rotate", "activate", "deactivate"]),
});

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;
  try {
    const data = store();
    return ok({
      policies: await data.cohorts.joinPolicies(id),
      joinLog: await data.cohorts.joinLog(id, 50),
    });
  } catch (error) {
    return failFromError(error);
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;
  const parsed = createSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const created = await store().cohorts.createJoinPolicy({
      cohortId: id,
      method: parsed.data.method,
      memberRole: parsed.data.memberRole,
      maxUses: parsed.data.maxUses ?? null,
      expiresAt: parsed.data.expiresAt ?? null,
    });
    return ok(created, 201);
  } catch (error) {
    return failFromError(error);
  }
}

/** Rotate a code, or switch a door on and off. */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  await ctx.params;
  const parsed = patchSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const data = store();
    if (parsed.data.action === "rotate") {
      return ok({ code: await data.cohorts.rotateJoinCode(parsed.data.policyId) });
    }
    await data.cohorts.setJoinPolicyActive(parsed.data.policyId, parsed.data.action === "activate");
    return ok({ policyId: parsed.data.policyId, active: parsed.data.action === "activate" });
  } catch (error) {
    return failFromError(error);
  }
}
