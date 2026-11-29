import { consume } from "@/lib/api/rateLimit";
import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { consumeBoth } from "@/lib/api/sharedRateLimit";
import { startCheckoutSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { startCheckout } from "@/lib/payments/service";

/**
 * Begin a checkout. Returns the aggregator's order id and the PUBLIC key —
 * nothing secret ever reaches the browser.
 *
 * Idempotent: a double-click returns the same order rather than a second
 * one the learner could pay twice — but idempotency guards repeats of ONE
 * order, not a script that opens checkout on every session in the
 * catalogue. That is a real cost against the payment gateway (J1), so it
 * gets the shared limiter, keyed on the learner rather than the IP.
 */
export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = startCheckoutSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  const gate = await consumeBoth("checkout", identity.userId, consume);
  if (!gate.allowed) {
    return fail(
      "RATE_LIMITED",
      `Too many checkout attempts. Try again in ${Math.ceil(gate.retryAfter / 60)} minutes.`,
      429
    );
  }

  try {
    const result = await startCheckout({
      sessionId: parsed.data.sessionId,
      learnerId: identity.userId,
    });
    return ok(result, 201);
  } catch (e) {
    return failFromError(e);
  }
}
