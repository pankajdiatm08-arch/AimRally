import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  instamojoProvider, resetInstamojoStateForTests, signInstamojoWebhook, summariseInstamojoRequest,
  verifyInstamojoWebhook,
} from "./instamojo";
import { paiseToRupees, rupeesToPaise } from "./cashfree";
import { PaymentGatewayNotConfiguredError } from "./provider";

/*
 * Fixtures from Instamojo's documented formats (docs.instamojo.com: the
 * webhook field list and MAC samples in the integration guide, and the
 * payment request / payment / refund examples in the API reference).
 */
const SALT = "test-private-salt";
const REQ = "05f317448ad84649aa1a9c7328edb015";
const PAY = "MOJO5a06005J21512197";

const ENV_KEYS = ["INSTAMOJO_ENV", "INSTAMOJO_CLIENT_ID", "INSTAMOJO_CLIENT_SECRET", "INSTAMOJO_PRIVATE_SALT", "NEXT_PUBLIC_APP_URL"] as const;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  process.env.INSTAMOJO_ENV = "test";
  process.env.INSTAMOJO_CLIENT_ID = "client-id";
  process.env.INSTAMOJO_CLIENT_SECRET = "client-secret";
  process.env.INSTAMOJO_PRIVATE_SALT = SALT;
  process.env.NEXT_PUBLIC_APP_URL = "https://app.example.test";
  resetInstamojoStateForTests();
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  vi.unstubAllGlobals();
});

function webhookFields(over: Record<string, string> = {}): Record<string, string> {
  return {
    amount: "499.00", buyer: "foo@example.com", buyer_name: "John Doe", buyer_phone: "+919999999999",
    currency: "INR", fees: "9.48", longurl: `https://test.instamojo.com/@foo/${REQ}`,
    payment_id: PAY, payment_request_id: REQ, purpose: "Order abc", shorturl: "", status: "Credit",
    ...over,
  };
}
const signed = (f: Record<string, string>) => new URLSearchParams({ ...f, mac: signInstamojoWebhook(f, SALT) }).toString();

type Route = { method: string; path: string; status?: number; json: unknown };
function stubFetch(routes: Route[]) {
  const calls: Array<{ method: string; path: string; body: string }> = [];
  const fn = vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    calls.push({ method, path: url.pathname, body: typeof init?.body === "string" ? init.body : "" });
    if (url.pathname === "/oauth2/token/") {
      return new Response(JSON.stringify({ access_token: "tok", token_type: "Bearer", expires_in: 36000, scope: "read write" }), { status: 200 });
    }
    const i = routes.findIndex((r) => r.method === method && r.path === url.pathname);
    if (i < 0) return new Response("{}", { status: 404 });
    const [r] = routes.splice(i, 1);
    if (!r) return new Response("{}", { status: 404 });
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200 });
  });
  vi.stubGlobal("fetch", fn);
  return calls;
}

describe("money at the boundary", () => {
  it("converts 49900 paise to \"499.00\" and back, through text", () => {
    expect(paiseToRupees(49900)).toBe("499.00");
    expect(rupeesToPaise("499.00")).toBe(49900);
    expect(rupeesToPaise("2500")).toBe(250000);
    expect(rupeesToPaise("0.29")).toBe(29);
    for (const bad of ["499.999", "-1", "1e3", "abc", ""]) expect(rupeesToPaise(bad)).toBeNull();
  });
});

describe("verifyWebhook (MAC: HMAC-SHA1 over values sorted by key, case-insensitively, joined by |)", () => {
  it("accepts a correctly signed capture and maps it", () => {
    const v = instamojoProvider.verifyWebhook(signed(webhookFields()), null);
    expect(v).toMatchObject({
      valid: true, eventType: "payment.captured", externalEventId: `instamojo:payment.captured:${PAY}`,
      gatewayOrderId: REQ, amountPaise: 49900, gatewayPaymentId: PAY, gatewayRefundId: null,
    });
  });

  it("maps Failed to payment.failed and anything else to a non-money event", () => {
    expect(verifyInstamojoWebhook(signed(webhookFields({ status: "Failed" }))).eventType).toBe("payment.failed");
    const other = verifyInstamojoWebhook(signed(webhookFields({ status: "Pending" })));
    expect(other.valid).toBe(true);
    expect(other.eventType).toBe("instamojo.pending");
  });

  it("a replay gives the same externalEventId", () => {
    const body = signed(webhookFields());
    expect(verifyInstamojoWebhook(body).externalEventId).toBe(verifyInstamojoWebhook(body).externalEventId);
  });

  it("is independent of field order on the wire and includes new keys in the MAC", () => {
    const f = webhookFields({ new_key: "x" });
    const mac = signInstamojoWebhook(f, SALT);
    const reversed = Object.entries({ ...f, mac }).reverse();
    expect(verifyInstamojoWebhook(new URLSearchParams(reversed).toString()).valid).toBe(true);
    const { new_key: _dropped, ...without } = f;
    expect(verifyInstamojoWebhook(new URLSearchParams({ ...without, mac }).toString()).valid).toBe(false);
  });

  it("refuses a tampered body or MAC", () => {
    const f = webhookFields();
    const mac = signInstamojoWebhook(f, SALT);
    expect(verifyInstamojoWebhook(new URLSearchParams({ ...f, amount: "4990.00", mac }).toString()).valid).toBe(false);
    expect(verifyInstamojoWebhook(new URLSearchParams({ ...f, mac: mac.replace(/^./, mac[0] === "a" ? "b" : "a") }).toString()).valid).toBe(false);
    expect(verifyInstamojoWebhook(new URLSearchParams({ ...f, mac: signInstamojoWebhook(f, "other-salt") }).toString()).valid).toBe(false);
  });

  it("refuses malformed bodies without throwing", () => {
    const f = webhookFields();
    const mac = signInstamojoWebhook(f, SALT);
    const cases: unknown[] = [
      "", "null", "[1,2,3]", "{}", JSON.stringify({ ...f, mac }), "amount=%E0%A4%A", null, ["a"], 42,
      `${new URLSearchParams({ ...f, mac }).toString()}&amount=1.00`,
      `${new URLSearchParams({ ...f, mac }).toString()}&AMOUNT=499.00`,
      new URLSearchParams(f).toString(),
      new URLSearchParams({ ...f, mac: "abc" }).toString(),
    ];
    for (const body of cases) {
      const v = verifyInstamojoWebhook(body);
      expect(v.valid).toBe(false);
      expect(v.externalEventId).toBe("");
    }
  });

  it("refuses an unreadable amount, a non-INR currency or a missing id on a money event", () => {
    expect(verifyInstamojoWebhook(signed(webhookFields({ amount: "499.999" }))).valid).toBe(false);
    expect(verifyInstamojoWebhook(signed(webhookFields({ currency: "USD" }))).valid).toBe(false);
    expect(verifyInstamojoWebhook(signed(webhookFields({ payment_id: "" }))).valid).toBe(false);
    expect(verifyInstamojoWebhook(signed(webhookFields({ payment_request_id: "x" }))).valid).toBe(false);
  });

  it("fails closed with no salt", () => {
    const body = signed(webhookFields());
    delete process.env.INSTAMOJO_PRIVATE_SALT;
    expect(verifyInstamojoWebhook(body).valid).toBe(false);
  });

  it("decodes + as a space, as form encoding requires", () => {
    const f = webhookFields({ buyer_name: "John Doe" });
    const body = new URLSearchParams({ ...f, mac: signInstamojoWebhook(f, SALT) }).toString();
    expect(body).toContain("John+Doe");
    expect(verifyInstamojoWebhook(body).valid).toBe(true);
  });
});

const prResponse = (over: Record<string, unknown> = {}) => ({
  id: REQ, amount: "499.00", status: "Pending", allow_repeated_payments: false,
  longurl: `https://test.instamojo.com/@foo/${REQ}`, payments: [], ...over,
});

describe("createOrder / resumeCheckout", () => {
  it("creates a non-repeatable payment request and hands off a redirect; a retry reuses it", async () => {
    const calls = stubFetch([{ method: "POST", path: "/v2/payment_requests/", status: 201, json: prResponse() }]);
    const input = { orderId: "11111111-2222-3333-4444-555555555555", amountPaise: 49900, learnerId: "u1", customer: { id: "u1", phone: "+91 98765 43210" } };
    const created = await instamojoProvider.createOrder(input);
    expect(created).toEqual({ gatewayOrderId: REQ, amountPaise: 49900, publicKey: null, handoff: { kind: "redirect", url: `https://test.instamojo.com/@foo/${REQ}` } });
    const post = new URLSearchParams(calls.find((c) => c.path === "/v2/payment_requests/")!.body);
    expect(post.get("amount")).toBe("499.00");
    expect(post.get("allow_repeated_payments")).toBe("False");
    expect(post.get("phone")).toBe("9876543210");
    expect(post.get("webhook")).toBe("https://app.example.test/api/payments/webhook/instamojo");
    expect(post.get("redirect_url")).toBe("https://app.example.test/api/payments/return/instamojo");
    expect(await instamojoProvider.createOrder(input)).toEqual(created);
    expect(calls.filter((c) => c.path === "/v2/payment_requests/").length).toBe(1);
  });

  it("refuses an amount that is not ours, a repeatable link or a non-Instamojo URL", async () => {
    for (const bad of [prResponse({ amount: "4990.00" }), prResponse({ allow_repeated_payments: true }), prResponse({ longurl: "https://evil.example/pay" })]) {
      resetInstamojoStateForTests();
      stubFetch([{ method: "POST", path: "/v2/payment_requests/", json: bad }]);
      await expect(instamojoProvider.createOrder({ orderId: "o1", amountPaise: 49900, learnerId: "u1" })).rejects.toThrow(/instamojo_/);
    }
  });

  it("refuses without config, without an https app URL, or outside Instamojo's amount bounds", async () => {
    stubFetch([]);
    process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
    await expect(instamojoProvider.createOrder({ orderId: "o1", amountPaise: 49900, learnerId: "u1" })).rejects.toBeInstanceOf(PaymentGatewayNotConfiguredError);
    process.env.NEXT_PUBLIC_APP_URL = "https://app.example.test";
    await expect(instamojoProvider.createOrder({ orderId: "o1", amountPaise: 899, learnerId: "u1" })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    delete process.env.INSTAMOJO_ENV;
    await expect(instamojoProvider.createOrder({ orderId: "o1", amountPaise: 49900, learnerId: "u1" })).rejects.toBeInstanceOf(PaymentGatewayNotConfiguredError);
  });

  it("reopens a pending request and refuses a completed one", async () => {
    stubFetch([{ method: "GET", path: `/v2/payment_requests/${REQ}/`, json: prResponse() }]);
    await expect(instamojoProvider.resumeCheckout!({ orderId: "o1", gatewayOrderId: REQ, amountPaise: 49900 })).resolves.toMatchObject({ kind: "redirect" });
    stubFetch([{ method: "GET", path: `/v2/payment_requests/${REQ}/`, json: prResponse({ status: "Completed" }) }]);
    await expect(instamojoProvider.resumeCheckout!({ orderId: "o1", gatewayOrderId: REQ, amountPaise: 49900 })).rejects.toThrow(/completed/);
  });
});

describe("refund (one per payment; our refund id is the transaction_id)", () => {
  const KEY = "0b6f2c64-5a3e-4c2b-9d1e-7f8a9b0c1d2e";
  const payment = (cases: unknown[] = []) => ({ id: PAY, status: true, amount: "499.00", currency: "INR", cases });

  it("posts once with transaction_id and the rupee amount when the payment has no refund", async () => {
    const calls = stubFetch([
      { method: "GET", path: `/v2/payments/${PAY}/`, json: payment() },
      { method: "POST", path: `/v2/payments/${PAY}/refund/`, status: 201, json: { refund: { id: "C5c0751269", payment_id: PAY, status: "Refunded", refund_amount: "499.00", total_amount: "499.00" }, success: true } },
    ]);
    const r = await instamojoProvider.refund({ gatewayPaymentId: PAY, amountPaise: 49900, reason: "Class cancelled", idempotencyKey: KEY });
    expect(r).toEqual({ gatewayRefundId: "C5c0751269" });
    // The OAuth token request is a POST too, and comes first.
    const body = new URLSearchParams(calls.find((c) => c.method === "POST" && c.path.endsWith("/refund/"))!.body);
    expect(body.get("transaction_id")).toBe(KEY);
    expect(body.get("refund_amount")).toBe("499.00");
    expect(body.get("type")).toBe("TAN");
  });

  it("a retry finds its own case and never posts a second refund", async () => {
    const calls = stubFetch([
      { method: "GET", path: `/v2/payments/${PAY}/`, json: payment(["https://api.instamojo.com/v2/resolutioncenter/cases/C5c0751269/"]) },
      { method: "GET", path: "/v2/resolutioncenter/cases/C5c0751269/", json: { id: "C5c0751269", resolution_status: null, refund_amount: "499.00", transaction_id: KEY } },
    ]);
    await expect(instamojoProvider.refund({ gatewayPaymentId: PAY, amountPaise: 49900, reason: "x", idempotencyKey: KEY })).resolves.toEqual({ gatewayRefundId: "C5c0751269" });
    expect(calls.some((c) => c.method === "POST" && c.path.endsWith("/refund/"))).toBe(false);
  });

  it("refuses when someone else's refund already exists on the payment", async () => {
    const calls = stubFetch([
      { method: "GET", path: `/v2/payments/${PAY}/`, json: payment([{ id: "C0a2233225" }]) },
      { method: "GET", path: "/v2/resolutioncenter/cases/C0a2233225/", json: { id: "C0a2233225", resolution_status: "FINI_CONC", refund_amount: "100.00", transaction_id: "other" } },
    ]);
    await expect(instamojoProvider.refund({ gatewayPaymentId: PAY, amountPaise: 49900, reason: "x", idempotencyKey: KEY })).rejects.toThrow(/already_has_a_refund/);
    expect(calls.some((c) => c.method === "POST" && c.path.endsWith("/refund/"))).toBe(false);
  });

  it("payout is refused and moves nothing", async () => {
    await expect(instamojoProvider.payout({ gatewayPaymentId: PAY, gatewayAccountRef: "x", amountPaise: 1, reference: "r" })).rejects.toBeInstanceOf(PaymentGatewayNotConfiguredError);
  });
});

describe("reconciliation and self-check", () => {
  it("summarises a paid, refunded request in their vocabulary", () => {
    const row = summariseInstamojoRequest(REQ, { amount: "499.00" },
      [{ id: PAY, status: true, amount: "499.00" }],
      new Map([[PAY, [{ id: "C5c0751269", resolution_status: "FINI_CONC", refund_amount: "499.00" }]]]));
    expect(row).toEqual({ gatewayOrderId: REQ, status: "refunded", amountPaise: 49900, refundedPaise: 49900 });
    expect(summariseInstamojoRequest(REQ, { amount: "499.00" }, [], new Map()).status).toBe("created");
    expect(() => summariseInstamojoRequest(REQ, { amount: "x" }, [], new Map())).toThrow();
  });

  it("settlementReport throws on a bad date rather than returning []", async () => {
    await expect(instamojoProvider.settlementReport("yesterday")).rejects.toThrow();
  });

  it("selfCheck passes on a token plus a 404 read, and fails on rejected keys", async () => {
    stubFetch([]);
    await expect(instamojoProvider.selfCheck!()).resolves.toMatchObject({ passed: true, mode: "test" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "invalid_client" }), { status: 401 })));
    resetInstamojoStateForTests();
    await expect(instamojoProvider.selfCheck!()).resolves.toMatchObject({ passed: false });
    delete process.env.INSTAMOJO_PRIVATE_SALT;
    await expect(instamojoProvider.selfCheck!()).resolves.toMatchObject({ passed: false });
  });
});
