import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  233 — A TEST-MODE BINDING IS NOT HANDED TO THE LIVE GATEWAY
 * ═══════════════════════════════════════════════════════════════════════
 *  Found on the Supabase QA project on 4 Oct 2026: a learner whose unpaid
 *  order was bound in dry run (`mock_order_…`) was given that id again after
 *  the switch to the live gateway, which Razorpay's sheet refuses — forever,
 *  because checkout is idempotent. `startCheckout` is driven for real here,
 *  with the flag, the data layer and the gateway stubbed.
 */
const ENV_KEYS = ["PAYMENTS_DRY_RUN", "PAYMENTS_GATEWAY", "RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET"];
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  vi.resetModules();
  for (const k of ENV_KEYS) saved[k] = process.env[k];
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  vi.doUnmock("@/lib/config/flags");
  vi.doUnmock("@/lib/db");
  vi.doUnmock("./index");
});

async function checkoutWith(opts: { dryRun: boolean; existing: string | null; status?: string }) {
  process.env.PAYMENTS_DRY_RUN = opts.dryRun ? "true" : "false";
  process.env.PAYMENTS_GATEWAY = "razorpay";
  process.env.RAZORPAY_KEY_ID = "rzp_test_abc";
  process.env.RAZORPAY_KEY_SECRET = "secret";
  process.env.RAZORPAY_WEBHOOK_SECRET = "whsec";

  let binding = opts.existing;
  const gatewayCalls: string[] = [];
  const attached: string[] = [];

  vi.doMock("@/lib/config/flags", () => ({ isEnabled: async () => true, invalidateConfigCache: () => {} }));
  // NOT `importActual("@/lib/db")`: that loads the whole mock store — every
  // CSV table — once per test (after `resetModules`), ~2 s alone and past the
  // 20 s timeout under the full suite, which then leaked the abandoned import
  // into the next test's mocks. `DataError` and the types are all the service
  // needs from the real module, and they live in `./types`.
  vi.doMock("@/lib/db", async () => {
    const actual = await vi.importActual<typeof import("@/lib/db/types")>("@/lib/db/types");
    return {
      ...actual,
      store: () => ({
        payments: {
          createOrder: async () => ({ orderId: "ord-1", amountPaise: 129900, status: opts.status ?? "attempted", created: false }),
          order: async () => ({ id: "ord-1", amountPaise: 129900, gatewayOrderId: binding }),
          attachGatewayOrder: async (_id: string, gatewayOrderId: string) => {
            attached.push(gatewayOrderId);
            binding = gatewayOrderId;
          },
        },
        refundPolicies: { freezeForOrder: async () => undefined },
        // 285: the shipped state — no console choice, so PAYMENTS_GATEWAY decides.
        paymentGateway: { settings: async () => ({ activeGateway: null, updatedAt: null }) },
      }),
      serviceStore: () => ({}),
    };
  });
  vi.doMock("./index", () => ({
    payments: () => ({
      dryRun: opts.dryRun,
      createOrder: async ({ orderId }: { orderId: string }) => {
        gatewayCalls.push(orderId);
        return opts.dryRun
          ? { gatewayOrderId: "mock_order_fresh", amountPaise: 129900, publicKey: "mock_key" }
          : { gatewayOrderId: "order_LIVE1", amountPaise: 129900, publicKey: "rzp_test_abc" };
      },
    }),
  }));

  const { startCheckout } = await import("./service");
  const outcome = await startCheckout({ sessionId: "s-1", learnerId: "u-1" }).then(
    (result) => ({ result, error: null as null | { code?: string; message: string } }),
    (e: { code?: string; message: string }) => ({ result: null, error: e }),
  );
  if (outcome.error && !opts.status) throw outcome.error;
  return { result: outcome.result!, error: outcome.error, gatewayCalls, attached };
}

describe("233 — checkout after a switch from dry run to the live gateway", () => {
  it("does NOT reuse a mock binding when live: it creates a real order and binds it", async () => {
    const { result, gatewayCalls, attached } = await checkoutWith({ dryRun: false, existing: "mock_order_60d71949376f499298d9" });
    expect(gatewayCalls).toEqual(["ord-1"]);
    expect(attached).toEqual(["order_LIVE1"]);
    expect(result.gatewayOrderId).toBe("order_LIVE1");
    expect(result.dryRun).toBe(false);
  });

  it("still reuses a LIVE binding — idempotency is untouched (no second gateway order)", async () => {
    const { result, gatewayCalls, attached } = await checkoutWith({ dryRun: false, existing: "order_EXISTING" });
    expect(gatewayCalls).toEqual([]);
    expect(attached).toEqual([]);
    expect(result.gatewayOrderId).toBe("order_EXISTING");
  });

  it("still reuses a mock binding in dry run — nothing changes there", async () => {
    const { result, gatewayCalls } = await checkoutWith({ dryRun: true, existing: "mock_order_abc" });
    expect(gatewayCalls).toEqual([]);
    expect(result.gatewayOrderId).toBe("mock_order_abc");
  });
});

/*
 * Found on Supabase QA, 10 Oct 2026: `create_payment_order` answers a seat
 * already paid for with that PAID order. With a test-mode binding the branch
 * above asked Razorpay for a NEW order for it; with a live one it handed back
 * a pay sheet for a seat that was already the learner's.
 */
describe("a paid order never reaches the gateway again", () => {
  it.each([
    ["paid_held", /this seat is already paid for/],
    ["released", /this seat is already paid for/],
    ["refunded", /settled and cannot be paid again/],
    ["partially_refunded", /settled and cannot be paid again/],
    ["charged_back", /settled and cannot be paid again/],
  ])(
    "%s with a test-mode binding, live: refused before any gateway call", async (status, said) => {
      const { error, gatewayCalls, attached } = await checkoutWith({ dryRun: false, existing: "mock_order_60d71949", status });
      expect(error?.code).toBe("CONFLICT");
      expect(error?.message).toMatch(said);
      // Never 267's ₹0 text, which means "every part is free", not "paid".
      expect(error?.message).not.toMatch(/nothing left to pay for/);
      expect(gatewayCalls).toEqual([]);
      expect(attached).toEqual([]);
    });

  it("paid with a LIVE binding: refused, so no sheet opens over a seat already theirs", async () => {
    const { error, gatewayCalls } = await checkoutWith({ dryRun: false, existing: "order_PAID", status: "paid_held" });
    expect(error?.code).toBe("CONFLICT");
    expect(gatewayCalls).toEqual([]);
  });

  it("a FAILED order is still payable — the learner may try again", async () => {
    const { result, error, gatewayCalls } = await checkoutWith({ dryRun: false, existing: "mock_order_x", status: "failed" });
    expect(error).toBeNull();
    expect(gatewayCalls).toEqual(["ord-1"]);
    expect(result.gatewayOrderId).toBe("order_LIVE1");
  });
});
