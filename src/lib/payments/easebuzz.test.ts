import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  easebuzzEventType, easebuzzTxnid, parseForm, refundWebhookHash, requestHash, responseHash,
  sha512, summariseEasebuzzTransaction, verifyEasebuzzWebhook,
} from "./easebuzz";
import { paiseToRupees, rupeesToPaise } from "./cashfree";

const KEY = "TESTKEY123";
const SALT = "TESTSALT456";
const ORDER = "0b6f2c64-5a3e-4c2b-9d1e-7f8a9b0c1d2e";
const REFUND = "7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f";

const saved = { ...process.env };
beforeEach(() => { process.env.EASEBUZZ_KEY = KEY; process.env.EASEBUZZ_SALT = SALT; });
afterEach(() => { process.env = { ...saved }; });

function txBody(over: Record<string, string> = {}): string {
  const p: Record<string, string> = {
    key: KEY, txnid: ORDER, amount: "499.00", status: "success", easepayid: "E2410160ABCDEF",
    email: "a@example.in", firstname: "Asha", productinfo: "Class seat", udf1: "s1", ...over,
  };
  const hash = responseHash(p, SALT);
  return new URLSearchParams({ ...p, hash }).toString();
}

function refundBody(over: Record<string, string> = {}): string {
  const p: Record<string, string> = {
    key: KEY, txnid: ORDER, easepayid: "E2410160ABCDEF", merchant_refund_id: REFUND,
    refund_id: "R2410160XYZ", refund_amount: "100.00", refund_status: "refunded", ...over,
  };
  return new URLSearchParams({ ...p, hash: refundWebhookHash(p, SALT) }).toString();
}

describe("easebuzz hashes", () => {
  it("request hash is key|txnid|amount|productinfo|firstname|email|udf1..10|salt, sha512 hex", () => {
    const p = { key: "k", txnid: "t", amount: "1.00", productinfo: "p", firstname: "f", email: "e", udf1: "u1" };
    // key|txnid|amount|productinfo|firstname|email|udf1..udf10|salt — 17 fields.
    const fields = ["k", "t", "1.00", "p", "f", "e", "u1", "", "", "", "", "", "", "", "", "", "s"];
    expect(fields).toHaveLength(17);
    expect(requestHash(p, "s")).toBe(sha512(fields.join("|")));
    expect(requestHash(p, "s")).toMatch(/^[0-9a-f]{128}$/);
  });
  it("response hash is salt|status|udf10..udf1|email|firstname|productinfo|amount|txnid|key", () => {
    const p = { key: "k", txnid: "t", amount: "1.00", productinfo: "p", firstname: "f", email: "e", status: "success", udf1: "u1" };
    expect(responseHash(p, "s")).toBe(sha512("s|success||||||||||u1|e|f|p|1.00|t|k"));
  });
});

describe("amounts", () => {
  it("49900 paise is \"499.00\" and back", () => {
    expect(paiseToRupees(49900)).toBe("499.00");
    expect(rupeesToPaise("499.00")).toBe(49900);
    expect(rupeesToPaise("0.29")).toBe(29);
  });
  it("txnid is our order id, and a non-txnid is refused", () => {
    expect(easebuzzTxnid(ORDER)).toBe(ORDER);
    expect(() => easebuzzTxnid("bad id with spaces")).toThrow();
  });
});

describe("verifyEasebuzzWebhook — transaction", () => {
  it("accepts a valid hash and maps a capture", () => {
    const v = verifyEasebuzzWebhook(txBody(), null);
    expect(v).toMatchObject({
      valid: true, eventType: "payment.captured", gatewayOrderId: ORDER, amountPaise: 49900,
      gatewayPaymentId: "E2410160ABCDEF", gatewayRefundId: null,
      externalEventId: "easebuzz:payment.captured:E2410160ABCDEF",
    });
  });
  it("a replay yields the same externalEventId", () => {
    expect(verifyEasebuzzWebhook(txBody(), null).externalEventId)
      .toBe(verifyEasebuzzWebhook(txBody(), null).externalEventId);
  });
  it("refuses a tampered amount", () => {
    const v = verifyEasebuzzWebhook(txBody().replace("amount=499.00", "amount=1.00"), null);
    expect(v.valid).toBe(false);
    expect(v.externalEventId).toBe("");
  });
  it("refuses another merchant's key and a missing salt", () => {
    expect(verifyEasebuzzWebhook(txBody({ key: "OTHER" }), null).valid).toBe(false);
    delete process.env.EASEBUZZ_SALT;
    expect(verifyEasebuzzWebhook(txBody(), null).valid).toBe(false);
  });
  it("maps failure, and records cancellations without moving money", () => {
    expect(verifyEasebuzzWebhook(txBody({ status: "failure" }), null).eventType).toBe("payment.failed");
    expect(easebuzzEventType({ status: "userCancelled" }, false)).toBe("easebuzz.usercancelled");
    expect(easebuzzEventType({ status: "dropped" }, false)).toBe("easebuzz.dropped");
  });
  it("an unreadable amount on a money event is invalid, never null", () => {
    const v = verifyEasebuzzWebhook(txBody({ amount: "499.001" }), null);
    expect(v.valid).toBe(false);
    expect(v.amountPaise).toBeNull();
  });
});

describe("verifyEasebuzzWebhook — refund", () => {
  it("maps refunded → refund.processed with our refund id", () => {
    const v = verifyEasebuzzWebhook(refundBody(), null);
    expect(v).toMatchObject({
      valid: true, eventType: "refund.processed", amountPaise: 10000, gatewayRefundId: REFUND,
      gatewayPaymentId: "E2410160ABCDEF", externalEventId: `easebuzz:refund.processed:${REFUND}`,
    });
  });
  it("queued/accepted are refund.created; a refund without our id is refused", () => {
    expect(verifyEasebuzzWebhook(refundBody({ refund_status: "queued" }), null).eventType).toBe("refund.created");
    expect(verifyEasebuzzWebhook(refundBody({ refund_status: "accepted" }), null).eventType).toBe("refund.created");
    expect(verifyEasebuzzWebhook(refundBody({ merchant_refund_id: "not-ours" }), null).valid).toBe(false);
  });
  it("refuses a refund signed for another payment", () => {
    const body = refundBody().replace("easepayid=E2410160ABCDEF", "easepayid=E9999");
    expect(verifyEasebuzzWebhook(body, null).valid).toBe(false);
  });
});

describe("malformed bodies never throw", () => {
  for (const raw of ["", "null", "[1,2,3]", "{\"a\":1}", "%%%", "a=1&a=2", "   "]) {
    it(JSON.stringify(raw), () => {
      const v = verifyEasebuzzWebhook(raw, null);
      expect(v.valid).toBe(false);
    });
  }
  it("parseForm rejects non-strings", () => {
    expect(parseForm(null)).toBeNull();
    expect(parseForm(["a=1"])).toBeNull();
  });
});

describe("summariseEasebuzzTransaction", () => {
  it("reads a captured, partially refunded transaction", () => {
    expect(summariseEasebuzzTransaction(ORDER, { status: true, msg: { txnid: ORDER, amount: "499.00", status: "success", refund_amount: "100.00" } }))
      .toEqual({ gatewayOrderId: ORDER, status: "partially_refunded", amountPaise: 49900, refundedPaise: 10000 });
  });
  it("throws on an unreadable answer rather than returning nothing", () => {
    expect(() => summariseEasebuzzTransaction(ORDER, null)).toThrow();
    expect(() => summariseEasebuzzTransaction(ORDER, { status: true, msg: { txnid: ORDER, amount: "x" } })).toThrow();
  });
});
