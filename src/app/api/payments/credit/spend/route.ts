import { z } from "zod";
import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Apply store credit to an order (159).
 *
 * ⚠️  THE AMOUNT IS RE-DECIDED IN POSTGRES. `spend_credit` re-reads the
 *     balance inside its own row lock, checks the order belongs to the
 *     caller, and caps at the order value. This route validates the shape
 *     and nothing else — a balance check here would be a second opinion that
 *     can disagree with the one that matters, and two tabs applying the same
 *     ₹300 is exactly the race the lock exists for.
 */
const schema = z.object({
  orderId: z.string().uuid(),
  // Integer paise, never a float (rule 1).
  amountPaise: z.number().int().min(1, "An amount must be greater than zero"),
});

export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  if (!(await isEnabled("enableStoreCreditRail"))) {
    return fail("FEATURE_DISABLED", "Credit is not available right now.", 403);
  }

  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const result = await store().payments.spendCredit(
      parsed.data.orderId, parsed.data.amountPaise
    );
    return ok(result);
  } catch (error) {
    return failFromError(error);
  }
}
