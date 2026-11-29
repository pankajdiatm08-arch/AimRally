import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PaymentProvider, WebhookVerdict } from "./provider";
import { webhookOutcome } from "./webhookHttp";

/**
 * A recording capture and a class-seat payment share one provider endpoint.
 * These tests use the real dispatcher with only its storage seams replaced,
 * so a future event-routing change cannot make a legitimate refund retry
 * forever because the recording capture RPC rejects its partial amount.
 */
let verdict: WebhookVerdict;
const recordGatewayEvent = vi.fn();
const recordEvent = vi.fn();

vi.mock("@/lib/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db")>();
  return {
    ...actual,
    store: () => ({}),
    serviceStore: () => ({
      recordingDownloads: { recordGatewayEvent },
      payments: { recordEvent, recordRejectedEvent: vi.fn() },
    }),
  };
});

const { handleWebhook } = await import("./service");

function provider(): PaymentProvider {
  return {
    gateway: "razorpay",
    dryRun: true,
    verifyWebhook: () => verdict,
  } as unknown as PaymentProvider;
}

beforeEach(() => {
  verdict = {
    valid: true,
    eventType: "payment.captured",
    externalEventId: "evt_recording_capture",
    gatewayOrderId: "order_recording_123",
    amountPaise: 9_900,
    gatewayPaymentId: "pay_recording_123",
  };
  recordGatewayEvent.mockReset().mockResolvedValue({
    matched: true,
    duplicate: false,
    movedMoney: true,
    orderId: "recording-order-1",
    grantId: "recording-grant-1",
  });
  recordEvent.mockReset().mockResolvedValue({ duplicate: false, movedMoney: false, orderId: null });
});

describe("recording-download webhook routing", () => {
  it("acknowledges a signed partial refund through the normal ledger without calling the capture-only recording RPC", async () => {
    verdict = {
      valid: true,
      eventType: "refund.processed",
      externalEventId: "evt_recording_partial_refund",
      gatewayOrderId: "order_recording_123",
      amountPaise: 2_500,
      gatewayPaymentId: "pay_recording_123",
      gatewayRefundId: "rfnd_recording_partial",
    };
    recordGatewayEvent.mockImplementation(() => {
      throw new Error("a refund must never reach the recording capture RPC");
    });

    await expect(webhookOutcome(
      () => handleWebhook(JSON.stringify({ event: "refund.processed" }), "signed", { provider: provider() }),
      "recording routing",
    )).resolves.toEqual({
      status: 200,
      body: { ok: true, duplicate: false, movedMoney: false },
    });

    expect(recordGatewayEvent).not.toHaveBeenCalled();
    expect(recordEvent).toHaveBeenCalledTimes(1);
    expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({
      eventType: "refund.processed",
      gatewayOrderId: "order_recording_123",
      amountPaise: 2_500,
      externalEventId: "evt_recording_partial_refund",
    }));
  });

  it("continues to settle a matched recording capture before the class-seat ledger", async () => {
    await expect(handleWebhook(JSON.stringify({ event: "payment.captured" }), "signed", { provider: provider() }))
      .resolves.toEqual({ ok: true, duplicate: false, movedMoney: true });

    expect(recordGatewayEvent).toHaveBeenCalledWith(expect.objectContaining({
      eventType: "payment.captured",
      gatewayOrderId: "order_recording_123",
      amountPaise: 9_900,
    }));
    expect(recordEvent).not.toHaveBeenCalled();
  });
});
