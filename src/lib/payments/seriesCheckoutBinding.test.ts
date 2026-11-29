import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A SERIES CHECKOUT SENDS ONLY UNPAID OCCURRENCES TO THE GATEWAY — AND
 *  GIVES A TEST-MODE BINDING WAY TO THE LIVE ONE, AS ONE CLASS DOES (233)
 * ═══════════════════════════════════════════════════════════════════════
 *  Found beside the single-class case on Supabase QA, 10 Oct 2026:
 *   · a PAID occurrence with no binding asked Razorpay for a new order and
 *     then failed the whole series at `attach_gateway_order`;
 *   · an UNPAID occurrence bound in dry run was handed to the live sheet as
 *     `mock_order_…`, which Razorpay refuses — forever, since this is
 *     idempotent. 233 fixed that for one class only.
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
  vi.doUnmock("@/lib/sessions/service");
  vi.doUnmock("./index");
});

type Occ = { id: string; status: string; binding: string | null };

async function seriesCheckoutWith(dryRun: boolean, occurrences: Occ[]) {
  process.env.PAYMENTS_DRY_RUN = dryRun ? "true" : "false";
  process.env.PAYMENTS_GATEWAY = "razorpay";
  process.env.RAZORPAY_KEY_ID = "rzp_test_abc";
  process.env.RAZORPAY_KEY_SECRET = "secret";
  process.env.RAZORPAY_WEBHOOK_SECRET = "whsec";

  const byId = new Map(occurrences.map((o) => [o.id, { ...o }]));
  const gatewayCalls: string[] = [];
  const attached: string[] = [];
  let n = 0;

  vi.doMock("@/lib/config/flags", () => ({ isEnabled: async () => true, invalidateConfigCache: () => {} }));
  vi.doMock("@/lib/sessions/service", () => ({
    enrol: async () => undefined,
    remainingOccurrences: (xs: unknown[]) => xs,
  }));
  vi.doMock("@/lib/db", async () => {
    const actual = await vi.importActual<typeof import("@/lib/db/types")>("@/lib/db/types");
    return {
      ...actual,
      store: () => ({
        community: { seriesSummary: async () => ({ id: "ser-1", pricePaise: 300000 }) },
        sessions: {
          listBySeries: async () => occurrences.map((o) => ({ id: o.id, title: `Class ${o.id}` })),
          hasSeatRow: async () => true,
        },
        payments: {
          createOrder: async (sessionId: string) => ({
            orderId: `ord-${sessionId}`, amountPaise: 100000, status: byId.get(sessionId)!.status, created: false,
          }),
          order: async (orderId: string) => {
            const o = byId.get(orderId.slice(4))!;
            return { id: orderId, amountPaise: 100000, status: o.status, gatewayOrderId: o.binding };
          },
          attachGatewayOrder: async (orderId: string, gatewayOrderId: string) => {
            attached.push(`${orderId}:${gatewayOrderId}`);
            byId.get(orderId.slice(4))!.binding = gatewayOrderId;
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
      dryRun,
      createOrder: async ({ orderId }: { orderId: string }) => {
        gatewayCalls.push(orderId);
        n++;
        return { gatewayOrderId: dryRun ? `mock_order_${n}` : `order_LIVE${n}`, amountPaise: 100000, publicKey: "rzp_test_abc" };
      },
    }),
  }));

  const { startSeriesCheckout } = await import("./service");
  const result = await startSeriesCheckout({ seriesId: "ser-1", learnerId: "u-1" });
  return { result, gatewayCalls, attached };
}

describe("series checkout and the gateway", () => {
  it("a paid occurrence with NO binding is marked paid and never sent to the gateway", async () => {
    const { result, gatewayCalls } = await seriesCheckoutWith(false, [
      { id: "a", status: "paid_held", binding: null },
      { id: "b", status: "created", binding: null },
    ]);
    expect(gatewayCalls).toEqual(["ord-b"]);
    expect(result.orders.map((o) => [o.sessionId, o.alreadyPaid])).toEqual([["a", true], ["b", false]]);
    expect(result.amountPaise).toBe(100000); // only what is still payable
  });

  it("an UNPAID occurrence bound in dry run gets a REAL order when live (233, for series)", async () => {
    const { result, gatewayCalls, attached } = await seriesCheckoutWith(false, [
      { id: "a", status: "attempted", binding: "mock_order_old" },
    ]);
    expect(gatewayCalls).toEqual(["ord-a"]);
    expect(attached).toEqual(["ord-a:order_LIVE1"]);
    expect(result.orders[0]!.gatewayOrderId).toBe("order_LIVE1");
  });

  it("a PAID occurrence bound in dry run is left alone — no new order for money already held", async () => {
    const { result, gatewayCalls } = await seriesCheckoutWith(false, [
      { id: "a", status: "paid_held", binding: "mock_order_old" },
      { id: "b", status: "attempted", binding: "order_KEEP" },
    ]);
    expect(gatewayCalls).toEqual([]);
    expect(result.orders.map((o) => o.alreadyPaid)).toEqual([true, false]);
    expect(result.orders[1]!.gatewayOrderId).toBe("order_KEEP"); // a live binding is still reused
  });

  it("in dry run a mock binding is still reused — nothing changes there", async () => {
    const { result, gatewayCalls } = await seriesCheckoutWith(true, [
      { id: "a", status: "attempted", binding: "mock_order_old" },
    ]);
    expect(gatewayCalls).toEqual([]);
    expect(result.orders[0]!.gatewayOrderId).toBe("mock_order_old");
  });
});
