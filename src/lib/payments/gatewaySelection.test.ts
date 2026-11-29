import { createHmac } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WHICH GATEWAY `payments()` HANDS BACK, FOR EVERY ENVIRONMENT THAT MATTERS
 * ═══════════════════════════════════════════════════════════════════════
 *  `PAYMENTS_DRY_RUN` is captured when provider.ts loads and `payments()`
 *  caches its first answer in a module-level `instance`, so every case
 *  re-imports a fresh module graph. Without `vi.resetModules()` the first
 *  case's provider would answer for all of them and the matrix would test
 *  one cell.
 *
 *  ⚠️  THE CASE THAT MATTERS MOST IS THE UNKNOWN VALUE. Falling back to
 *      Razorpay on a typo would charge through a gateway nobody chose, and
 *      every other cell here would still be green.
 */
const ENV_KEYS = [
  "PAYMENTS_DRY_RUN",
  "PAYMENTS_GATEWAY",
  "CASHFREE_APP_ID",
  "CASHFREE_SECRET_KEY",
] as const;

let saved: Record<string, string | undefined>;

beforeEach(() => {
  saved = {};
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  vi.resetModules();
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  vi.resetModules();
});

function setEnv(dryRun: "true" | "false", gateway: string | undefined) {
  process.env.PAYMENTS_DRY_RUN = dryRun;
  if (gateway === undefined) delete process.env.PAYMENTS_GATEWAY;
  else process.env.PAYMENTS_GATEWAY = gateway;
}

/**
 * The REAL `payments()`, for the cells that never reach an adapter: dry run
 * returns the mock and an unknown gateway throws before loading anything.
 */
async function realPayments(dryRun: "true" | "false", gateway: string | undefined) {
  setEnv(dryRun, gateway);
  const mod = await import("./index");
  return mod.payments();
}

/**
 * ⚠️  THE LIVE CELLS GO THROUGH `selectProvider` WITH A LOADER, NOT
 *     `payments()`. Its loader is a bundler `require`, which under vitest is
 *     Node's own and cannot load a .ts file ("Cannot find module
 *     './razorpay'") — so the live branch had never been executed by any unit
 *     test, Razorpay included. The rule is driven here; the name → adapter
 *     wiring it delegates to is pinned by the compiler (see LOADERS).
 */
async function selectLive(gateway: string | undefined) {
  setEnv("false", gateway);
  const mod = await import("./index");
  const { razorpayProvider } = await import("./razorpay");
  const { cashfreeProvider } = await import("./cashfree");
  const requested: string[] = [];
  const adapters = { razorpay: razorpayProvider, cashfree: cashfreeProvider };
  const provider = mod.selectProvider(false, ((g: "razorpay" | "cashfree") => {
    requested.push(g);
    return adapters[g];
  }) as Parameters<typeof mod.selectProvider>[1]);
  return { provider, requested };
}

describe("payments() — dry run wins over whichever gateway is named", () => {
  for (const gateway of [undefined, "razorpay", "cashfree", "  CashFree "]) {
    it(`dry run + PAYMENTS_GATEWAY=${JSON.stringify(gateway)} → the mock`, async () => {
      const p = await realPayments("true", gateway);
      expect(p.gateway).toBe("mock");
      expect(p.dryRun).toBe(true);
    });
  }
});

describe("live selection — which adapter is asked for", () => {
  it("unset → Razorpay, so adding the variable changes nothing for an existing deploy", async () => {
    const { provider, requested } = await selectLive(undefined);
    expect(requested).toEqual(["razorpay"]);
    expect(provider.gateway).toBe("razorpay");
    expect(provider.dryRun).toBe(false);
  });

  it("blank → Razorpay, the way a half-filled deploy config looks", async () => {
    expect((await selectLive("   ")).requested).toEqual(["razorpay"]);
  });

  it("razorpay, spelled any case → Razorpay", async () => {
    expect((await selectLive("razorpay")).requested).toEqual(["razorpay"]);
    vi.resetModules();
    expect((await selectLive(" RazorPay ")).requested).toEqual(["razorpay"]);
  });

  it("dry run still wins when the loader is live-capable — nothing is loaded at all", async () => {
    setEnv("true", "cashfree");
    const mod = await import("./index");
    const requested: string[] = [];
    const p = mod.selectProvider(true, ((g: string) => {
      requested.push(g);
      throw new Error("a dry run must not load an adapter");
    }) as Parameters<typeof mod.selectProvider>[1]);
    expect(p.gateway).toBe("mock");
    expect(requested).toEqual([]);
  });

  it("cashfree → the placeholder, which refuses to create an order", async () => {
    const { provider: p, requested } = await selectLive("cashfree");
    expect(requested).toEqual(["cashfree"]);
    expect(p.gateway).toBe("cashfree");
    expect(p.dryRun).toBe(false);

    const { PaymentGatewayNotConfiguredError } = await import("./provider");
    const attempt = p.createOrder({ orderId: "o-1", amountPaise: 9900, learnerId: "u-1" });
    await expect(attempt).rejects.toBeInstanceOf(PaymentGatewayNotConfiguredError);
    await expect(attempt).rejects.toMatchObject({
      code: "PAYMENTS_NOT_CONFIGURED",
      gateway: "cashfree",
      operation: "createOrder",
    });
  });

  it("cashfree → a webhook is never valid, even one signed with the configured secret", async () => {
    /*
     * The tempting placeholder is "verify against CASHFREE_SECRET_KEY and
     * see". There is no implemented scheme to verify against, so a body
     * signed every way we can think of must still be refused.
     */
    process.env.CASHFREE_SECRET_KEY = "cf-secret";
    const { provider: p } = await selectLive("cashfree");

    const body = JSON.stringify({ type: "PAYMENT_SUCCESS_WEBHOOK", data: { order: { order_id: "o-1" } } });
    const hex = createHmac("sha256", "cf-secret").update(body).digest("hex");
    const b64 = createHmac("sha256", "cf-secret").update(body).digest("base64");

    for (const signature of [hex, b64, null, ""]) {
      const verdict = p.verifyWebhook(body, signature);
      expect(verdict.valid).toBe(false);
      expect(verdict.externalEventId).toBe("");
      expect(verdict.gatewayOrderId).toBeNull();
    }
  });
});

describe("payments() — an unrecognised gateway fails closed", () => {
  for (const dryRun of ["false", "true"] as const) {
    it(`throws rather than falling back to Razorpay (PAYMENTS_DRY_RUN=${dryRun})`, async () => {
      /*
       * Dry run is not exempt, deliberately: QA runs dry, and a typo that
       * passes there is a typo that first fails on a real learner's checkout.
       */
      setEnv(dryRun, "cashfre");
      const mod = await import("./index");
      const { PaymentGatewayNotConfiguredError } = await import("./provider");

      expect(() => mod.payments()).toThrow(PaymentGatewayNotConfiguredError);
      expect(() => mod.payments()).toThrow(/PAYMENTS_GATEWAY="cashfre" is not a recognised gateway/);
      // Not cached as a success either: it refuses on every call.
      expect(() => mod.payments()).toThrow(/not a recognised gateway/);
    });
  }

  it("`mock` cannot be named — only PAYMENTS_DRY_RUN chooses the mock", async () => {
    setEnv("false", "mock");
    const mod = await import("./index");
    expect(() => mod.payments()).toThrow(/not a recognised gateway/);
  });

  it("the refusal carries the code that maps to a learner-safe 503", async () => {
    setEnv("false", "paypal");
    const mod = await import("./index");
    let caught: unknown;
    try { mod.payments(); } catch (e) { caught = e; }
    expect(caught).toMatchObject({ code: "PAYMENTS_NOT_CONFIGURED", operation: "select" });
  });
});

describe("the Cashfree placeholder refuses every money method", () => {
  it("refund, payout and settlementReport all reject with the not-configured error", async () => {
    const { cashfreeProvider } = await import("./cashfree");

    await expect(cashfreeProvider.refund({
      gatewayPaymentId: "pay_x", amountPaise: 100, reason: "test", idempotencyKey: "r-1",
    })).rejects.toMatchObject({ code: "PAYMENTS_NOT_CONFIGURED", operation: "refund" });

    await expect(cashfreeProvider.payout({
      gatewayPaymentId: "pay_x", gatewayAccountRef: "acc_x", amountPaise: 100, reference: "p-1",
    })).rejects.toMatchObject({ code: "PAYMENTS_NOT_CONFIGURED", operation: "payout" });

    /*
     * Must reject, never resolve to []. Reconciliation reads an empty report
     * as "the gateway has no record of anything" and raises a phantom_order
     * for every live order we hold.
     */
    await expect(cashfreeProvider.settlementReport("2026-10-01"))
      .rejects.toMatchObject({ code: "PAYMENTS_NOT_CONFIGURED", operation: "settlementReport" });
  });
});
