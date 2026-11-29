import { ok, fail, failValidation } from "@/lib/api/response";
import { recordManualPayoutSchema } from "@/lib/api/validation";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { payoutRefusal } from "@/lib/payments/payoutRefusal";

/**
 * 283. Record a payout finance paid by hand: the reference (UTR), amount and
 * day. Postgres refuses the wrong amount, a reference already used, the
 * partner themselves and anyone without the finance scope; the same payout
 * and reference again returns the same record (`created: false`).
 */
export async function POST(req: Request) {
  const guard = await requireScope("finance");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = recordManualPayoutSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    return ok(await store().payoutMethods.recordManualPayment(parsed.data));
  } catch (e) {
    return payoutRefusal(e);
  }
}
