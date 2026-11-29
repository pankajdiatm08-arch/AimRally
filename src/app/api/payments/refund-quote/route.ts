import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { refundBySituationSchema, refundQuoteSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { quoteRefund, refundForSituation } from "@/lib/payments/refundPolicy";

/**
 * What a learner would get back, and why — WITHOUT doing anything.
 *
 * The withdrawal screen calls this before it shows a confirm button. Sprint
 * 6 is explicit about it: "the withdrawal screen must show the learner the
 * exact amount they will get back *before* they confirm — computed, not
 * described." A screen that says "a partial refund may apply" has told the
 * learner nothing they can act on.
 *
 * POST rather than GET because the body carries the situation, and a
 * quote for the wrong situation is worse than no quote.
 */
export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = refundQuoteSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const quote = await quoteRefund(parsed.data.orderId, parsed.data.situation);
    return ok(quote);
  } catch (e) {
    return failFromError(e);
  }
}

/**
 * Act on the quote.
 *
 * The caller names what HAPPENED and the server decides what that is
 * worth. Deliberately no amount parameter: a call that carried both a
 * situation and an amount would eventually carry a pair that disagree,
 * and the amount would win — which is how a "strict policy" ends up
 * applied to a mentor cancellation.
 */
export async function PUT(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = refundBySituationSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    return ok(await refundForSituation(parsed.data));
  } catch (e) {
    return failFromError(e);
  }
}
