import { ok, fail, failValidation } from "@/lib/api/response";
import { payoutRefusal } from "@/lib/payments/payoutRefusal";
import { releasePayoutSchema } from "@/lib/api/validation";
import { getIdentity, requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { releasePayout } from "@/lib/payments/service";

/** A mentor's own payout history. */
export async function GET() {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  return ok({ payouts: await store().payments.myPayouts(identity.userId) });
}

/**
 * Release a tranche to a mentor (F22 — staged, not one lump on completion).
 *
 * Needs the `finance` scope, and the RPC independently re-checks all of
 * it: that the funds are held, the session was delivered, no dispute holds
 * this tranche, the mentor's KYC has cleared, their payouts are not held
 * by a recovery case, and that the amount does not exceed their share on
 * THIS ORDER minus refunds and prior tranches.
 */
export async function POST(req: Request) {
  const guard = await requireScope("finance");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = releasePayoutSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const result = await releasePayout(parsed.data.orderId, parsed.data.tranche);
    return ok(result);
  } catch (e) {
    // 283: the payout-method refusals carry their own sentence; anything else is curated as before.
    return payoutRefusal(e);
  }
}
