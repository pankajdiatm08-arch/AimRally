import { z } from "zod";
import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * An institution refunds a learner on one of its cohorts (157).
 *
 * ⚠️  THE COHORT IS REQUIRED, AND IT IS NOT A CONVENIENCE. The function
 *     checks three things against it: that the caller runs that cohort,
 *     that the class is attached to it, and that the learner is on its
 *     roster. Without naming the cohort there is nothing to check any of
 *     that against, and a college could reach an order that merely involves
 *     somebody who once joined a batch of theirs.
 */
const schema = z.object({
  orderId: z.string().uuid(),
  cohortId: z.string().uuid(),
  // Integer paise, never a float (rule 1). The client converts once, on submit.
  amountPaise: z.number().int().min(1, "A refund must be greater than zero"),
  reason: z.string().trim().min(10, "Say why in at least ten characters").max(1000),
});

export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  if (!(await isEnabled("enableRefunds"))) {
    return fail("FEATURE_DISABLED", "Refunds cannot be processed here at the moment. Contact support and we will handle it directly.", 403);
  }
  if (!(await isEnabled("enableCohorts"))) {
    return fail("FEATURE_DISABLED", "Cohorts are not available right now.", 403);
  }
  /**
   * ⚠️  THIS INITIATOR'S OWN RUNG. Same omission as the partner route had:
   *     `enableInstitutionInitiatedRefunds` existed in 160 and nothing
   *     enforced it, so switching it off removed a screen rather than a
   *     capability. An institution's ability to return money must be
   *     revocable for real — that is the whole point of granting it per
   *     subject in 158.
   */
  if (!(await isEnabled("enableInstitutionInitiatedRefunds"))) {
    return fail(
      "FEATURE_DISABLED",
      "Your institution cannot start a refund right now. A student can still claim what their terms owe them.",
      403
    );
  }

  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const result = await store().payments.institutionRequestRefund(parsed.data);
    return ok(result, 201);
  } catch (error) {
    return failFromError(error);
  }
}
