import { fail, failFromError, failValidation, ok } from "@/lib/api/response";
import { confirmRazorpayPaymentSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { PAYMENTS_DRY_RUN } from "@/lib/payments";
import { verifyRazorpayCheckoutSignature } from "@/lib/payments/razorpay";

/**
 * Verify Razorpay's browser callback. This endpoint deliberately does not
 * mark an order paid: only the signed server-to-server webhook may move
 * money state. A successful response means "genuine handoff, awaiting the
 * webhook", not "funds captured".
 */
export async function POST(request: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  if (PAYMENTS_DRY_RUN) return fail("CONFLICT", "Live checkout is not active.", 409);

  const parsed = confirmRazorpayPaymentSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const order = await store().payments.order(parsed.data.orderId);
    if (!order) return fail("NOT_FOUND", "Payment order not found.", 404);
    if (order.payerUserId !== identity.userId) {
      return fail("FORBIDDEN", "Only the payer can confirm this checkout.", 403);
    }
    // 285: this endpoint checks RAZORPAY's browser signature only. Another
    // provider's order has no such signature; its webhook settles it.
    if (order.gateway && order.gateway !== "razorpay") {
      return fail("CONFLICT", "This checkout is confirmed by its payment provider directly.", 409);
    }
    if (order.gatewayOrderId !== parsed.data.gatewayOrderId) {
      return fail("CONFLICT", "The gateway order does not match this checkout.", 409);
    }
    const valid = verifyRazorpayCheckoutSignature({
      gatewayOrderId: parsed.data.gatewayOrderId,
      paymentId: parsed.data.paymentId,
      signature: parsed.data.signature,
    });
    if (!valid) return fail("FORBIDDEN", "Payment signature verification failed.", 403);

    await store().audit.write({
      actorId: identity.userId,
      actorRole: identity.activeRole,
      action: "payment.browser_signature_verified",
      entityType: "payment_order",
      entityId: order.id,
      reason: null,
      metadata: { gatewayOrderId: parsed.data.gatewayOrderId, paymentId: parsed.data.paymentId },
    }).catch(() => undefined);

    return ok({ orderId: order.id, status: "awaiting_webhook" });
  } catch (error) {
    return failFromError(error);
  }
}
