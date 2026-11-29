import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { requestRefundSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { requestRefund } from "@/lib/payments/service";

/**
 * Request a refund. A credit note is issued against the invoice
 * automatically — the invoice itself is never edited or deleted, because a
 * gap or an alteration in an issued series is a question an auditor asks
 * that cannot be answered afterwards.
 */
export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = requestRefundSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const result = await requestRefund({
      orderId: parsed.data.orderId,
      amountPaise: parsed.data.amountPaise,
      reason: parsed.data.reason,
    });
    return ok(result, 201);
  } catch (e) {
    return failFromError(e);
  }
}
