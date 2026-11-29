/**
 * Checkout for a personal recording copy.
 *
 * This deliberately reuses the provider handoff/readiness seam, not the
 * class-payment order ledger. A class payment buys a seat; this order buys a
 * personal licence to an already-authorised recording and must never create a
 * seat, invoice, refund, or mentor payout by accident.
 */
import { DataError, store } from "@/lib/db";
import { recordingDownloadsEnabledFor } from "./flags";
import { payments } from "@/lib/payments";
import {
  assertPaymentsOn,
  checkoutCustomer,
  createdHandoff,
  resumeHandoff,
} from "@/lib/payments/service";
import { bindingGateway, providerForGateway } from "@/lib/payments/selection";
import type { CheckoutHandoff } from "@/lib/payments/handoff";

export type RecordingDownloadCheckout = {
  orderId: string;
  gatewayOrderId: string;
  amountPaise: number;
  publicKey: string | null;
  dryRun: boolean;
  gateway: string;
  handoff: CheckoutHandoff;
};

async function assertRecordingDownloadsOn(buyerId: string): Promise<void> {
  if (!(await recordingDownloadsEnabledFor(buyerId, "learner"))) {
    throw new DataError(
      "FEATURE_DISABLED",
      "Offline recording downloads are not available right now."
    );
  }
}

/**
 * Begin or safely resume a recording-download checkout.
 *
 * The database owns eligibility, offer approval, the fixed price, and buyer
 * identity. This layer checks the configured gateway before it asks the
 * database to create an order, then verifies the returned bind before a
 * browser can reach a payment sheet.
 */
export async function startRecordingDownloadCheckout(input: {
  recordingId: string;
  buyerId: string;
}): Promise<RecordingDownloadCheckout> {
  await assertRecordingDownloadsOn(input.buyerId);
  const active = await assertPaymentsOn({ userId: input.buyerId, role: "learner" });
  const data = store();
  const order = await data.recordingDownloads.beginOrder(input.recordingId);

  if (order.status === "captured") {
    throw new DataError(
      "CONFLICT",
      "You already have offline access to this recording."
    );
  }
  if (order.status !== "created") {
    throw new DataError("CONFLICT", "This recording download order cannot be paid again.");
  }

  const legacyKey = process.env.RAZORPAY_KEY_ID ?? (payments().dryRun ? "mock_key" : null);
  if (order.gatewayOrderId) {
    // An order remains on the provider that created it even if the admin
    // changes the default provider later. Otherwise the gateway ID can be
    // sent to a provider that has never heard of it.
    const resumed = await resumeHandoff({
      id: order.orderId,
      gateway: order.gateway,
      gatewayOrderId: order.gatewayOrderId,
      amountPaise: order.amountPaise,
    }, legacyKey);
    return {
      orderId: order.orderId,
      gatewayOrderId: order.gatewayOrderId,
      amountPaise: order.amountPaise,
      publicKey: resumed.publicKey,
      dryRun: payments().dryRun,
      gateway: resumed.gateway,
      handoff: resumed.handoff,
    };
  }

  const provider = providerForGateway(active.gateway);
  const created = await provider.createOrder({
    orderId: order.orderId,
    amountPaise: order.amountPaise,
    learnerId: input.buyerId,
    notes: {
      product: "recording_download",
      recordingId: input.recordingId,
    },
    customer: await checkoutCustomer(data, input.buyerId, provider),
  });

  const bound = await data.recordingDownloads.bindGatewayOrder({
    orderId: order.orderId,
    gatewayOrderId: created.gatewayOrderId,
    gateway: bindingGateway(provider) ?? null,
  });
  if (bound.gatewayOrderId !== created.gatewayOrderId) {
    throw new DataError(
      "GATEWAY_BINDING_FAILED",
      "We could not prepare the payment. Nothing has been charged — please try again."
    );
  }

  return {
    orderId: order.orderId,
    gatewayOrderId: created.gatewayOrderId,
    amountPaise: created.amountPaise,
    publicKey: created.publicKey,
    dryRun: payments().dryRun,
    ...createdHandoff(provider, created),
  };
}
