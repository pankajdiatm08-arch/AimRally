/**
 * ═══════════════════════════════════════════════════════════════════════
 *  SEATS AND WHO PAID FOR THEM  (Sprint 6 B2)
 * ═══════════════════════════════════════════════════════════════════════
 *  In Indian exam prep the person paying is usually not the person
 *  learning. A class-12 student sitting BHU or CUET does not have a card;
 *  a parent does.
 *
 *  Two capabilities, one schema:
 *
 *    · Buy seats for other people (a parent with two children, two
 *      friends booking together).
 *    · Ask someone else to pay for YOUR seat, by sending them a link.
 *
 *  ⚠️  A REFUND GOES TO THE PAYER. Not to whoever asked for it. That is
 *      both legally correct and the only thing the gateway will do — money
 *      returns to the instrument it came from. Enforced in
 *      `request_refund`; nothing here picks a payee.
 *
 *  Behind `enableThirdPartyPayment`, which fails closed: with it off the
 *  ordinary self-paid single-seat path is untouched.
 */
import { DataError, store, type PaymentRequestPreview, type SeatFunding } from "@/lib/db";
import { isEnabled } from "@/lib/config/flags";
import { payments } from "./index";
import { assertPaymentsOn, checkoutCustomer, resumeHandoff } from "./service";
import { bindingGateway, providerForGateway } from "./selection";
import { razorpayHandoff, type CheckoutHandoff } from "./handoff";

async function assertOn(): Promise<void> {
  if (!(await isEnabled("enableThirdPartyPayment"))) {
    throw new DataError(
      "FEATURE_DISABLED",
      "Paying for someone else is not switched on yet."
    );
  }
}

/**
 * Buy seats. The caller is the payer; the beneficiaries get the seats.
 *
 * ⚠️  THIS USED TO CREATE THE ORDER AND STOP, AND THE SCREEN SAID "BUY".
 *
 *     No gateway order, no key, nothing for Razorpay to open — `SeatPicker`
 *     took the success envelope and navigated to `/orders`. So pressing
 *     "Buy 4 seats" reserved four seats out of a finite capacity, created a
 *     payable order, told four people their seat had been paid for, and
 *     charged nobody. Inventory held, money not taken, three parties told
 *     otherwise.
 *
 *     It survived because nothing ever drove `/sessions/[id]/seats`: it is
 *     one of the routes with no reference in any script, test or feature
 *     file. The single-seat path next door was covered and correct.
 *
 * ⚠️  AND THE NOTIFICATION WENT OUT HERE, BEFORE ANY MONEY MOVED.
 *
 *     `seat_paid_for_you` reads "Someone has paid ₹X for your seat". Sent at
 *     order creation that is simply false, and it is sent to a THIRD PARTY
 *     who cannot check. It now fires from the webhook, on capture, next to
 *     `session_confirmed` — the same rule the single-seat path already
 *     followed and this one did not.
 */
export async function buySeats(input: {
  sessionId: string;
  beneficiaries: string[];
  payerId: string;
}): Promise<{
  orderId: string; amountPaise: number; seats: number;
  gatewayOrderId: string; publicKey: string | null; dryRun: boolean;
  gateway: string; handoff: CheckoutHandoff;
}> {
  // One seat for yourself is the ordinary path and does not need the flag.
  const selfOnly =
    input.beneficiaries.length === 1 && input.beneficiaries[0] === input.payerId;
  if (!selfOnly) await assertOn();

  /*
   * ⚠️  THE SAME GUARD AS `startCheckout`, NOT JUST THE FLAG.
   *
   *     Both seat paths checked `enablePayments` alone. `assertPaymentsOn`
   *     also refuses an environment that cannot take real money safely — live
   *     keys without a webhook secret, or a placeholder/unknown
   *     PAYMENTS_GATEWAY — and it was written after exactly that charged a
   *     learner with no record of the payment (see its header). The seat
   *     paths were the one door it did not cover: a half-configured go-live
   *     could still charge here, the capture webhook would be refused, and
   *     four seats would sit reserved against money nobody could trace.
   *     Refused BEFORE `createSeatOrder`, so no seat is held either.
   */
  const active = await assertPaymentsOn();

  const data = store();
  const result = await data.learners.createSeatOrder(
    input.sessionId, input.beneficiaries
  );

  // Freeze the refund terms onto the order before anyone pays, exactly as
  // the single-seat checkout does.
  await data.refundPolicies.freezeForOrder(result.orderId).catch((e) =>
    console.error("[seats] could not freeze the refund policy", e)
  );

  // 285: on the provider `assertPaymentsOn` judged, and recorded on the order.
  const provider = providerForGateway(active.gateway);
  const created = await provider.createOrder({
    orderId: result.orderId,
    amountPaise: result.amountPaise,
    learnerId: input.payerId,
    notes: { sessionId: input.sessionId, seats: String(result.seats) },
    customer: await checkoutCustomer(data, input.payerId, provider),
  });
  await data.payments.attachGatewayOrder(result.orderId, created.gatewayOrderId, bindingGateway(provider));

  /**
   * ⚠️  RE-READ AND VERIFY THE BINDING, exactly as `startCheckout` does.
   *
   *     `payment_orders` has no UPDATE policy, so a write that matches zero
   *     rows returns success (182). An unbound order is one no webhook can
   *     ever find, so the capture would arrive and match nothing — the payer
   *     would be charged and the seats would stay reserved forever.
   */
  const bound = await data.payments.order(result.orderId);
  if (bound?.gatewayOrderId !== created.gatewayOrderId) {
    throw new DataError(
      "GATEWAY_BINDING_FAILED",
      "We could not open the payment safely. Nothing has been charged — please try again."
    );
  }

  const gateway = bindingGateway(provider) ?? (provider.dryRun ? "mock" : "razorpay");
  const legacyKey = process.env.RAZORPAY_KEY_ID ?? (payments().dryRun ? "mock_key" : null);
  return {
    ...result,
    gatewayOrderId: created.gatewayOrderId,
    // Razorpay's key exactly as before; null for a provider that has none.
    publicKey: gateway === "razorpay" || gateway === "mock" ? legacyKey : null,
    dryRun: payments().dryRun,
    gateway,
    handoff: created.handoff
      ?? (provider.dryRun ? { kind: "sandbox" } : razorpayHandoff({ publicKey: legacyKey, gatewayOrderId: created.gatewayOrderId })),
  };
}

/** Generate a link a learner can send to whoever is paying. */
export async function requestPayment(sessionId: string, note?: string) {
  await assertOn();
  return store().learners.createPaymentRequest(sessionId, note);
}

/**
 * What the payer sees before signing in.
 *
 * Deliberately minimal: the session, the price, and the learner's NAME.
 * Not their email, not their phone, nothing about other participants. A
 * payment link is not a profile lookup.
 */
export async function previewPaymentRequest(token: string): Promise<PaymentRequestPreview> {
  await assertOn();
  return store().learners.peekPaymentRequest(token);
}

/** The payer starts Razorpay checkout. The order is created with them as payer. */
export async function payForSomeoneElse(token: string, payerId: string): Promise<{
  orderId: string; beneficiary: string; amountPaise: number;
  gatewayOrderId: string; publicKey: string | null; dryRun: boolean;
  gateway: string; handoff: CheckoutHandoff;
}> {
  await assertOn();
  // Same guard as `startCheckout` — see `buySeats` above for why the flag
  // alone was not enough. Before the claim, so a refused payer does not
  // consume the link.
  const active = await assertPaymentsOn();

  const data = store();
  const claimed = await data.learners.claimPaymentRequest(token);
  await data.refundPolicies.freezeForOrder(claimed.orderId).catch((e) =>
    console.error("[seats] could not freeze the refund policy", e)
  );

  const order = await data.payments.order(claimed.orderId);
  if (!order) throw new DataError("INTERNAL_ERROR", "payment request did not create an order");
  const legacyKey = process.env.RAZORPAY_KEY_ID ?? (payments().dryRun ? "mock_key" : null);
  let gatewayOrderId = order.gatewayOrderId;
  let handoff: { gateway: string; handoff: CheckoutHandoff; publicKey: string | null };
  if (!gatewayOrderId) {
    // 285: a new gateway order goes to the provider `assertPaymentsOn` judged.
    const provider = providerForGateway(active.gateway);
    const created = await provider.createOrder({
      orderId: order.id,
      amountPaise: order.amountPaise,
      learnerId: payerId,
      notes: { sessionId: order.sessionId ?? "", beneficiary: claimed.beneficiary },
      customer: await checkoutCustomer(data, payerId, provider),
    });
    await data.payments.attachGatewayOrder(order.id, created.gatewayOrderId, bindingGateway(provider));
    gatewayOrderId = created.gatewayOrderId;
    handoff = {
      gateway: bindingGateway(provider) ?? (provider.dryRun ? "mock" : "razorpay"),
      handoff: created.handoff ?? (provider.dryRun ? { kind: "sandbox" } : razorpayHandoff({ publicKey: legacyKey, gatewayOrderId })),
      publicKey: legacyKey,
    };
  } else {
    // 285: an existing binding reopens at the provider that made it.
    handoff = await resumeHandoff({ ...order, gatewayOrderId }, legacyKey);
  }

  // The learner is notified only by the signed payment webhook. At this
  // point checkout may still be dismissed or fail, so saying "paid" would
  // be a false financial statement.
  return {
    orderId: order.id,
    beneficiary: claimed.beneficiary,
    amountPaise: order.amountPaise,
    gatewayOrderId,
    // Razorpay's key exactly as before; null for a provider that has none.
    publicKey: handoff.gateway === "razorpay" || handoff.gateway === "mock" ? legacyKey : null,
    dryRun: payments().dryRun,
    gateway: handoff.gateway,
    handoff: handoff.handoff,
  };
}

/** "Paid by Mum" on a session page, or nothing if they paid themselves. */
export async function seatFunding(sessionId: string, userId: string): Promise<SeatFunding> {
  return store().learners.seatFunding(sessionId, userId);
}
