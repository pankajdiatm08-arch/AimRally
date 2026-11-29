import { createHash } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildPayuHandoff, payuCommandHash, payuEventType, payuProvider, payuRefundToken, payuRequestHash,
  payuResponseHash, payuTxnId, verifyPayuWebhook,
} from "./payu";
import { paiseToRupees, rupeesToPaise } from "./cashfree";

const KEY = "testKey1";
const SALT = "testSalt1";
const ENV = { PAYU_MERCHANT_KEY: KEY, PAYU_MERCHANT_SALT: SALT };
const ORDER = "0b6f2c64-5a3e-4c2b-9d1e-7f8a9b0c1d2e";
const TXN = payuTxnId(ORDER);
const sha = (s: string) => createHash("sha512").update(s).digest("hex");

/** A payment webhook body, form-encoded, signed the documented way. */
function signedBody(over: Record<string, string> = {}, salt = SALT): string {
  const f: Record<string, string> = {
    mihpayid: "27553369917", mode: "UPI", status: "success", unmappedstatus: "captured", key: KEY,
    txnid: TXN, amount: "499.00", productinfo: "Class booking", firstname: "Asha", email: "a@example.com",
    phone: "9876543210", udf1: ORDER, udf2: "", udf3: "", udf4: "", udf5: "", ...over,
  };
  return new URLSearchParams({ ...f, hash: payuResponseHash(f, salt) }).toString();
}

describe("payu ids and money", () => {
  it("txnid is a lossless 25-char base36 of the order uuid, deterministic", () => {
    expect(TXN).toHaveLength(25);
    expect(TXN).toMatch(/^[0-9a-z]{25}$/);
    expect(payuTxnId(ORDER)).toBe(TXN);
    expect(BigInt("0x" + ORDER.replace(/-/g, "")).toString(36).padStart(25, "0")).toBe(TXN);
    expect(payuTxnId("ffffffff-ffff-ffff-ffff-ffffffffffff")).toHaveLength(25);
    expect(() => payuTxnId("not-a-uuid")).toThrow();
  });
  it("refund token fits PayU's 23-char limit and is deterministic", () => {
    expect(payuRefundToken(ORDER)).toBe("0b6f2c645a3e4c2b9d1e7f8");
    expect(payuRefundToken(ORDER)).toHaveLength(23);
  });
  it("49900 paise is \"499.00\" and back, through strings", () => {
    expect(paiseToRupees(49900)).toBe("499.00");
    expect(rupeesToPaise("499.00")).toBe(49900);
    expect(rupeesToPaise("0.29")).toBe(29);
    expect(rupeesToPaise("1.234")).toBeNull();
  });
});

describe("payu hashes", () => {
  it("request hash is the documented pipe sequence with five empty slots", () => {
    const f = { key: KEY, txnid: TXN, amount: "499.00", productinfo: "P", firstname: "A", email: "a@x.in", udf1: ORDER };
    // key|txnid|amount|productinfo|firstname|email|udf1..udf5|5 empty|SALT — 17 fields.
    const fields = [KEY, TXN, "499.00", "P", "A", "a@x.in", ORDER, "", "", "", "", "", "", "", "", "", SALT];
    expect(fields).toHaveLength(17);
    expect(payuRequestHash(f, SALT)).toBe(sha(fields.join("|")));
  });
  it("reverse hash is SALT|status||||||udf5..udf1|email|firstname|productinfo|amount|txnid|key", () => {
    const p = { status: "success", udf1: "u1", email: "e", firstname: "f", productinfo: "p", amount: "1.00", txnid: "t", key: "k" };
    expect(payuResponseHash(p, SALT)).toBe(sha(`${SALT}|success||||||||||u1|e|f|p|1.00|t|k`));
    expect(payuResponseHash({ ...p, additional_charges: "5.00" }, SALT)).toBe(sha(`5.00|${SALT}|success||||||||||u1|e|f|p|1.00|t|k`));
  });
  it("command hash is key|command|var1|salt", () => {
    expect(payuCommandHash("k", "verify_payment", "t", "s")).toBe(sha("k|verify_payment|t|s"));
  });
});

describe("payu webhook", () => {
  it("accepts a correctly signed capture and maps it", () => {
    const v = verifyPayuWebhook(signedBody(), ENV);
    expect(v).toMatchObject({
      valid: true, eventType: "payment.captured", gatewayOrderId: TXN, amountPaise: 49900,
      gatewayPaymentId: "27553369917", gatewayRefundId: null, externalEventId: `payu:payment.captured:${TXN}`,
    });
  });
  it("maps failure, user drop and pending", () => {
    expect(verifyPayuWebhook(signedBody({ status: "failure", unmappedstatus: "failed" }), ENV).eventType).toBe("payment.failed");
    expect(verifyPayuWebhook(signedBody({ status: "failure", unmappedstatus: "userCancelled" }), ENV).eventType).toBe("payment.user_dropped");
    expect(payuEventType({ status: "pending" })).toBe("payu.payment_pending");
  });
  it("a replay gives the same externalEventId — even with a swapped (unsigned) mihpayid", () => {
    const a = verifyPayuWebhook(signedBody(), ENV);
    const b = verifyPayuWebhook(signedBody(), ENV);
    const swapped = verifyPayuWebhook(signedBody().replace("mihpayid=27553369917", "mihpayid=11111111111"), ENV);
    expect(b.externalEventId).toBe(a.externalEventId);
    expect(swapped.valid).toBe(true);
    expect(swapped.externalEventId).toBe(a.externalEventId);
  });
  it("refuses tampered amount, status, txnid, wrong salt, wrong key", () => {
    expect(verifyPayuWebhook(signedBody().replace("amount=499.00", "amount=1.00"), ENV).valid).toBe(false);
    expect(verifyPayuWebhook(signedBody({ status: "failure" }).replace("status=failure", "status=success"), ENV).valid).toBe(false);
    expect(verifyPayuWebhook(signedBody().replace(`txnid=${TXN}`, "txnid=0000000000000000000000001"), ENV).valid).toBe(false);
    expect(verifyPayuWebhook(signedBody({}, "otherSalt"), ENV).valid).toBe(false);
    expect(verifyPayuWebhook(signedBody({ key: "otherKey" }), ENV).valid).toBe(false);
  });
  it("refuses a duplicated field rather than guess which one was signed", () => {
    expect(verifyPayuWebhook(signedBody() + "&status=failure", ENV).valid).toBe(false);
  });
  it("refuses an unreadable amount on a money event", () => {
    const v = verifyPayuWebhook(signedBody({ amount: "4.999" }), ENV);
    expect(v.valid).toBe(false);
    expect(v.amountPaise).toBeNull();
  });
  it("never trusts PayU's unsigned JSON refund notification, but labels it", () => {
    const body = JSON.stringify({ action: "refund", status: "success", request_id: "17265314530", amt: "499.00", merchantTxnId: TXN, mihpayid: "27553369917", token: "x" });
    const v = verifyPayuWebhook(body, ENV);
    expect(v.valid).toBe(false);
    expect(v.eventType).toBe("refund.processed");
    expect(verifyPayuWebhook(JSON.stringify({ action: "refund", status: "failure" }), ENV).eventType).toBe("refund.failed");
  });
  it("malformed bodies are valid:false and never throw", () => {
    for (const raw of ["", "null", "[1,2,3]", "{", "not a form", "hash=abc", `hash=${"a".repeat(128)}&txnid=x&status=success`]) {
      expect(verifyPayuWebhook(raw, ENV).valid).toBe(false);
    }
    expect(verifyPayuWebhook(null as unknown as string, ENV).valid).toBe(false);
    expect(verifyPayuWebhook(signedBody(), {}).valid).toBe(false);
  });
});

describe("payu handoff", () => {
  const config = { mode: "test" as const, key: KEY, salt: SALT };
  it("builds a signed form for the sandbox host", () => {
    const h = buildPayuHandoff({ config, orderId: ORDER, amountPaise: 49900, baseUrl: "https://app.example",
      customer: { id: "u", name: "Asha | Rao", email: "a@example.com", phone: "+91 98765 43210" } });
    if (h.kind !== "form_post") throw new Error("expected form_post");
    expect(h.action).toBe("https://test.payu.in/_payment");
    expect(h.fields).toMatchObject({ key: KEY, txnid: TXN, amount: "499.00", phone: "9876543210", firstname: "Asha Rao", surl: "https://app.example/api/payments/return/payu" });
    expect(h.fields.hash).toBe(payuRequestHash(h.fields as never, SALT));
    expect(JSON.stringify(h)).not.toContain(SALT);
  });
  it("refuses a payer with no email or phone", () => {
    expect(() => buildPayuHandoff({ config, orderId: ORDER, amountPaise: 49900, baseUrl: "https://a", customer: { id: "u", phone: "9876543210" } })).toThrow(/nothing has been charged/);
  });
});

describe("payu adapter, network faked", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    process.env.PAYU_ENV = "sandbox"; process.env.PAYU_MERCHANT_KEY = KEY; process.env.PAYU_MERCHANT_SALT = SALT;
    process.env.NEXT_PUBLIC_APP_URL = "https://app.example";
  });
  afterEach(() => { process.env = { ...saved }; vi.unstubAllGlobals(); });

  const respond = (bodies: unknown[]) => {
    const calls: URLSearchParams[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: { body: string }) => {
      calls.push(new URLSearchParams(init.body));
      return new Response(JSON.stringify(bodies.shift()), { status: 200 });
    }));
    return calls;
  };

  it("createOrder is deterministic and makes no network call", async () => {
    const fetchSpy = vi.fn(); vi.stubGlobal("fetch", fetchSpy);
    const input = { orderId: ORDER, amountPaise: 49900, learnerId: "u", customer: { id: "u", email: "a@example.com", phone: "9876543210" } };
    const a = await payuProvider.createOrder(input);
    const b = await payuProvider.createOrder(input);
    expect(a).toEqual(b);
    expect(a).toMatchObject({ gatewayOrderId: TXN, amountPaise: 49900, publicKey: null });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("refund re-reads the mihpayid, sends our token and the rupee amount, returns request_id", async () => {
    const calls = respond([
      { status: 1, transaction_details: { [TXN]: { mihpayid: "27553369917", status: "success", amt: "499.00" } } },
      { status: 1, msg: "Refund Request Queued", request_id: "6582898821", mihpayid: "27553369917", error_code: 102 },
    ]);
    const out = await payuProvider.refund({ gatewayPaymentId: "27553369917", gatewayOrderId: TXN, amountPaise: 20000, reason: "r", idempotencyKey: ORDER });
    expect(out).toEqual({ gatewayRefundId: "6582898821" });
    const sent = calls[1]!;
    expect(sent.get("command")).toBe("cancel_refund_transaction");
    expect(sent.get("var1")).toBe("27553369917");
    expect(sent.get("var2")).toBe(payuRefundToken(ORDER));
    expect(sent.get("var3")).toBe("200.00");
    expect(sent.get("hash")).toBe(payuCommandHash(KEY, "cancel_refund_transaction", "27553369917", SALT));
  });

  it("a retried refund finds the first one by token instead of refunding twice", async () => {
    respond([
      { status: 1, transaction_details: { [TXN]: { mihpayid: "27553369917", status: "success", amt: "499.00" } } },
      { status: 0, msg: "token already used or request pending" },
      { status: 1, transaction_details: { "27553369917": { "6582898821": { action: "refund", status: "QUEUED", amt: "200.00", token: payuRefundToken(ORDER), request_id: "6582898821" } } } },
    ]);
    const out = await payuProvider.refund({ gatewayPaymentId: "27553369917", gatewayOrderId: TXN, amountPaise: 20000, reason: "r", idempotencyKey: ORDER });
    expect(out.gatewayRefundId).toBe("6582898821");
  });

  it("refund refuses when the recorded payment id is not PayU's", async () => {
    respond([{ status: 1, transaction_details: { [TXN]: { mihpayid: "27553369917", status: "success", amt: "499.00" } } }]);
    await expect(payuProvider.refund({ gatewayPaymentId: "11111111111", gatewayOrderId: TXN, amountPaise: 100, reason: "r", idempotencyKey: ORDER }))
      .rejects.toThrow("payu_refund_payment_id_mismatch");
  });

  it("payout is refused and moves nothing", async () => {
    await expect(payuProvider.payout({ gatewayPaymentId: "1", gatewayAccountRef: "a", amountPaise: 1, reference: "r" })).rejects.toThrow(/not implemented/);
  });

  it("selfCheck passes on a Not Found answer and its own round trip", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_u: string, init: { body: string }) => {
      const txn = new URLSearchParams(init.body).get("var1")!;
      return new Response(JSON.stringify({ status: 0, transaction_details: { [txn]: { mihpayid: "Not Found", status: "Not Found" } } }), { status: 200 });
    }));
    const r = await payuProvider.selfCheck!();
    expect(r).toMatchObject({ passed: true, mode: "test" });
  });

  it("selfCheck fails on a rejected key and when unconfigured", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ status: 0, msg: "Invalid Hash." }), { status: 200 })));
    expect((await payuProvider.selfCheck!()).passed).toBe(false);
    delete process.env.PAYU_MERCHANT_SALT;
    expect((await payuProvider.selfCheck!()).passed).toBe(false);
  });
});
