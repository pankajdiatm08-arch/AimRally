import { z } from "zod";
import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * A partner refunds a learner on their own class (157).
 *
 * ⚠️  `enableRefunds` ONLY, NOT `enablePayments`. Same rule as the payer's
 *     route and for the same reason: payments get switched off during an
 *     incident, which is precisely when a refund is needed. See the header
 *     of `payments/service.ts` for the in-flow / out-flow split.
 *
 * ⚠️  AUTHORITY IS DECIDED IN POSTGRES, not here. `mentor_request_refund`
 *     checks that the order's `mentor_id` is the caller — this route does
 *     not pre-empt that, because a check in two places is a check that can
 *     disagree with itself.
 */
const schema = z.object({
  orderId: z.string().uuid(),
  // Integer paise, never a float (rule 1). The client converts once, on submit.
  amountPaise: z.number().int().min(1, "A refund must be greater than zero"),
  // Ten, not three: the learner reads this one.
  reason: z.string().trim().min(10, "Say why in at least ten characters").max(1000),
});

export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  /**
   * ⚠️  BOTH RUNGS, AND THE SECOND ONE WAS MISSING.
   *
   *     `enableRefunds` is the family switch; `enablePartnerInitiatedRefunds`
   *     is this initiator. `isEnabled` walks `parent_key` (160), so the child
   *     check alone would cover both — but naming the parent keeps the
   *     refusal legible in the log.
   *
   *     The child rung was enforced only in the manage page's JSX, which made
   *     the flag a way of HIDING a button rather than switching a capability
   *     off: anybody who kept the tab open, or posted the request directly,
   *     still moved money. Rule 7 says fail closed on payments, and a guard
   *     that lives in a component is not a guard.
   */
  if (!(await isEnabled("enableRefunds"))) {
    return fail("FEATURE_DISABLED", "Refunds cannot be processed here at the moment. Contact support and we will handle it directly.", 403);
  }
  if (!(await isEnabled("enablePartnerInitiatedRefunds"))) {
    return fail(
      "FEATURE_DISABLED",
      "You cannot start a refund yourself right now. A learner can still claim what their terms owe them.",
      403
    );
  }

  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const result = await store().payments.mentorRequestRefund(parsed.data);
    return ok(result, 201);
  } catch (error) {
    return failFromError(error);
  }
}
