import { ok, fail, failFromError, failValidation,failDisabled } from "@/lib/api/response";
import { withdrawSessionSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * F37 — a mentor withdraws before delivering anything.
 *
 * ⚠️  DELIBERATELY A SEPARATE ROUTE FROM `/cancel`, not a flag on it. The
 *     two have different consequences — full refunds with no abandonment
 *     flag and a surviving pool, versus policy-computed refunds and a flag —
 *     and a boolean parameter on one endpoint is how those get conflated by
 *     the next person to touch it.
 *
 * `MILESTONES_ALREADY_DELIVERED` when value has changed hands: at that point
 * it is a cancellation with a computed refund, which is the other route.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  if (!(await isEnabled("enableMentorWithdrawal"))) {
    return failDisabled();
  }

  const parsed = withdrawSessionSchema.safeParse({
    ...(await req.json().catch(() => ({}))),
    sessionId: id,
  });
  if (!parsed.success) return failValidation(parsed.error);

  try {
    return ok(await store().community.mentorWithdraw(id, parsed.data.reason));
  } catch (e) {
    return failFromError(e);
  }
}
