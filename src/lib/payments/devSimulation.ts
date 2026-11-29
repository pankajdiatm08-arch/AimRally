/**
 * Local-only gateway-envelope helper shared by first-party sandbox checkouts.
 * Routes retain identity/order checks; this keeps the provider-shaped payload
 * and byte-exact signature in one place.
 */
import { createHmac, randomUUID } from "crypto";
import { handleWebhook } from "./service";

const MOCK_SECRET = process.env.PAYMENTS_MOCK_SECRET ?? "mock-aggregator-secret";

function randomPaymentId(): string {
  // No digits: the anti-solicitation filter reads long numbers as phone numbers.
  return Math.random().toString(36).slice(2, 10).replace(/[0-9]/g, "q");
}

export async function simulateCapturedGatewayOrder(input: {
  gatewayOrderId: string;
  amountPaise: number;
}): Promise<{ duplicate: boolean; movedMoney: boolean }> {
  const event = {
    id: `evt_${randomUUID().replace(/-/g, "").slice(0, 20)}`,
    event: "payment.captured",
    order_id: input.gatewayOrderId,
    amount: input.amountPaise,
    payload: {
      payment: {
        entity: {
          id: `pay_${randomPaymentId()}`,
          order_id: input.gatewayOrderId,
          amount: input.amountPaise,
          status: "captured",
        },
      },
    },
  };

  // The signature is over these exact bytes. A re-serialized copy would be
  // a different payload and would no longer test the real webhook boundary.
  const raw = JSON.stringify(event);
  const signature = createHmac("sha256", MOCK_SECRET).update(raw).digest("hex");
  const result = await handleWebhook(raw, signature);
  return { duplicate: result.duplicate, movedMoney: result.movedMoney };
}
