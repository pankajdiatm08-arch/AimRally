import { fail, failFromError, failValidation, ok } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { store, MOCK_DB, PGLITE_DB } from "@/lib/db";
import { IS_PRODUCTION } from "@/lib/config/env";
import { PAYMENTS_DRY_RUN } from "@/lib/payments";
import { simulateCapturedGatewayOrder } from "@/lib/payments/devSimulation";
import { simulatePaymentSchema } from "@/lib/api/validation";

export const dynamic = "force-dynamic";

/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  THE LOCAL AGGREGATOR. Stands in for the Razorpay sheet, offline only.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ⚠️  WHY THIS EXISTS AT ALL.
 *
 *     `CheckoutButton` opens the real Razorpay modal and handles three
 *     outcomes — success, dismissal, failure. Under `PAYMENTS_DRY_RUN` there
 *     is no modal to open, so the button skipped straight to `/orders` and
 *     **none of those three branches had any UI coverage.** The four green
 *     payment journeys drive the API and the webhook; not one of them has
 *     ever opened a payment sheet, because there was nothing local to open.
 *
 * ⚠️  IT SIGNS ON THE SERVER, AND THAT IS THE POINT.
 *
 *     The browser never sees `PAYMENTS_MOCK_SECRET` and never mints a
 *     signature. This route builds the envelope the real gateway sends, signs
 *     it here, and hands it to `handleWebhook` — the SAME function the real
 *     webhook route calls, with the same verification, the same idempotency
 *     and the same amount check. A stand-in that skipped verification would
 *     be testing a fiction; this exercises the real path.
 *
 * ⚠️  NO CREDENTIAL FIELDS. EVER.
 *
 *     There is no card number, no UPI id, no bank chooser — not even a fake
 *     one. A form that looks like it takes payment credentials teaches people
 *     to type them into our pages, and one day somebody would.
 *
 * ⚠️  FOUR LOCKS, AND ALL FOUR ARE LOAD-BEARING (rule 7, fail closed).
 *
 *     1. Refused in production, unconditionally.
 *     2. Refused unless the driver is local — never against a real project.
 *     3. Refused unless payments are in dry run, so it cannot shadow a live
 *        gateway even locally.
 *     4. Only the PAYER of the order may simulate it: it moves money state,
 *        so it gets the same ownership check `/api/payments/confirm` applies.
 */
export async function POST(request: Request) {
  if (IS_PRODUCTION) return fail("NOT_FOUND", "Not found.", 404);
  if (!MOCK_DB && !PGLITE_DB) {
    return fail("FEATURE_DISABLED", "The local payment simulator only runs on a local driver.", 403);
  }
  if (!PAYMENTS_DRY_RUN) {
    return fail("FEATURE_DISABLED", "Payments are not in dry run; use the real gateway.", 403);
  }

  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = simulatePaymentSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const order = await store().payments.order(parsed.data.orderId);
    if (!order) return fail("NOT_FOUND", "Payment order not found.", 404);
    if (order.payerUserId !== identity.userId) {
      return fail("FORBIDDEN", "Only the payer can simulate this checkout.", 403);
    }

    /**
     * A simulated FAILURE writes nothing. That is faithful: a failed payment
     * at the real gateway produces no `payment.captured` webhook either, and
     * the order simply stays unpaid. Modelling it as a state change would
     * invent behaviour the live path does not have.
     */
    if (parsed.data.outcome === "failed") {
      return ok({ orderId: order.id, outcome: "failed", movedMoney: false });
    }
    if (!order.gatewayOrderId) {
      return fail("CONFLICT", "This sandbox payment has not been prepared. Try the checkout again.", 409);
    }

    /**
     * ⚠️  THE REAL RAZORPAY ENVELOPE, NOT A FLAT `{id, event, order_id}`.
     *
     *     `record_gateway_event` reads the payment id from
     *     `payload.payload.payment.entity.id` and refuses anything not
     *     starting with `pay_`. A flat payload signs correctly, matches the
     *     order, and is still refused — a 409 that looks like a product bug.
     */
    const result = await simulateCapturedGatewayOrder({
      gatewayOrderId: order.gatewayOrderId,
      amountPaise: order.amountPaise,
    });
    return ok({
      orderId: order.id,
      outcome: "captured",
      duplicate: result.duplicate,
      movedMoney: result.movedMoney,
    });
  } catch (error) {
    return failFromError(error);
  }
}
