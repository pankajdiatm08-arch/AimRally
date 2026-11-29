import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { adminSetActivePaymentGatewaySchema } from "@/lib/api/validation";
import { requireScope } from "@/lib/auth/guards";
import { gatewayConsoleState, setActiveGateway } from "@/lib/payments/selection";

export const dynamic = "force-dynamic";

/**
 * 285. The payment provider NEW checkouts open on, chosen by name.
 *
 * Platform scope on both verbs, here AND inside
 * `admin_set_active_payment_gateway`, so a caller reaching the RPC directly
 * is refused the same way.
 *
 * ⚠️  NO KEY IS EVER READ OR WRITTEN HERE. Provider keys stay in environment
 *     variables; this reports only WHETHER each is present (booleans and
 *     variable names, never values — rule 9) and stores only a provider
 *     name. A provider is refused unless its adapter is implemented, its
 *     keys and webhook secret are present, its sandbox/production variable
 *     is set, and it passed a zero-money check in the last 7 days.
 *
 * Existing orders are not moved: each stays with the provider that created
 * it, for its webhook, refunds and reconciliation.
 */
export async function GET() {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  try {
    return ok(await gatewayConsoleState());
  } catch (error) { return failFromError(error); }
}

export async function PUT(request: Request) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = adminSetActivePaymentGatewaySchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const result = await setActiveGateway(parsed.data.gateway, parsed.data.reason);
    // Read on every checkout, with no cache: the next checkout opens on it.
    return ok({ ...result, appliesFrom: "the next checkout anyone starts; existing orders stay with their own provider" });
  } catch (error) {
    /*
     * A refusal here is the console's whole answer ("not checked in the last
     * 7 days"), so its own sentence is shown — to a platform admin only.
     * Both sources are ours: `setActiveGateway`'s text, or the exception
     * 285 raises, with its code prefix taken off. Never key material.
     */
    const code = typeof error === "object" && error !== null && "code" in error ? String((error as { code: unknown }).code) : "";
    if (code.startsWith("GATEWAY_NOT_")) {
      const message = String((error as { message?: unknown }).message ?? "")
        .replace(/^.*?GATEWAY_NOT_[A-Z_]+:\s*/, "").slice(0, 300);
      return fail(code, message || "That provider cannot be selected.", 409);
    }
    return failFromError(error);
  }
}
