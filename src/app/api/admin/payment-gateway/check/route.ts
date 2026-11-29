import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { consume } from "@/lib/api/rateLimit";
import { adminRunPaymentGatewayCheckSchema } from "@/lib/api/validation";
import { requireScope } from "@/lib/auth/guards";
import { runProviderCheck } from "@/lib/payments/selection";

export const dynamic = "force-dynamic";

/**
 * 285. Run one provider's zero-money self-check and record the result:
 * its keys authenticate against the provider's API (a read that creates
 * nothing), and its webhook verification accepts its own signature and
 * refuses a tampered body. A pass in the last 7 days is what lets the
 * provider be selected.
 *
 * Recorded by the SERVER through the service role
 * (`record_payment_gateway_check`): a browser cannot write a pass.
 * The answer carries a sentence and a mode — never a key, never a response
 * body from the provider.
 */
export async function POST(request: Request) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = adminRunPaymentGatewayCheckSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  // Each check is a real request to the provider; a held-down button should
  // not become a burst against their API from our keys.
  const gate = consume("checkout", `payment-gateway-check:${guard.identity.userId}`);
  if (!gate.allowed) return fail("RATE_LIMITED", "Too many checks. Try again in a few minutes.", 429);

  try {
    return ok(await runProviderCheck(parsed.data.gateway, guard.identity.userId));
  } catch (error) { return failFromError(error); }
}
