import { describe, expect, it } from "vitest";

/**
 * 267 (6). A refund on the live gateway travels on the order's CAPTURED
 * payment id. The check runs before the refund intent is written or a seat
 * is given up, so a refusal leaves nothing behind to strand.
 */
const { assertRefundCanReachTheGateway } = await import("./service");

describe("267 — a refund is refused before it can be stranded", () => {
  it("refuses the live gateway when the order has no captured payment id", () => {
    expect(() => assertRefundCanReachTheGateway({ gatewayPaymentId: null }, false))
      .toThrowError(expect.objectContaining({ code: "PAYMENT_REFERENCE_MISSING" }));
  });

  it("lets a captured order through, and lets dry run through either way", () => {
    expect(() => assertRefundCanReachTheGateway({ gatewayPaymentId: "pay_267x" }, false)).not.toThrow();
    expect(() => assertRefundCanReachTheGateway({ gatewayPaymentId: null }, true)).not.toThrow();
  });
});
