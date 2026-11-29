import { describe, expect, it } from "vitest";
import { paymentGatewayRepo } from "../repositories/paymentGateway";
import type { Client } from "../repositories/support";
import { MockQuery } from "./query";
import { callRpc } from "./rpc";
import { MockStore } from "./store";

/**
 * 285 on the mock driver. `startCheckout` reads the console's provider
 * setting before every checkout and REFUSES when the read fails (rule 7), so
 * a mock without the table would refuse every checkout on the default local
 * driver. The shipped state is "no console choice": PAYMENTS_GATEWAY decides.
 */
const repo = (store: MockStore) =>
  paymentGatewayRepo(async () => ({
    from: (t: string) => new MockQuery(store, t),
    rpc: (name: string, params: Record<string, unknown>) => callRpc(store, name, params, null),
  }) as unknown as Client);

describe("285 on the mock driver", () => {
  it("the provider setting is readable on a fresh store, and names no provider", async () => {
    await expect(repo(new MockStore(false, true)).settings()).resolves.toMatchObject({ activeGateway: null });
  });

  it("no provider has a recorded check on a fresh store", async () => {
    await expect(repo(new MockStore(false, true)).latestChecks()).resolves.toEqual({});
  });

  it("a recorded check is the newest for its provider", async () => {
    const store = new MockStore(false, true);
    const r = repo(store);
    await r.recordCheck({ actorId: "00000000-0000-0000-0000-000000000285", gateway: "cashfree", mode: "test", passed: false, detail: "keys refused" });
    await r.recordCheck({ actorId: "00000000-0000-0000-0000-000000000285", gateway: "cashfree", mode: "test", passed: true, detail: "ok" });
    const latest = await r.latestChecks();
    expect(latest.cashfree).toMatchObject({ passed: true, mode: "test" });
    expect(store.rows("audit_log").filter((a) => a.action === "payment_gateway.checked")).toHaveLength(2);
  });

  it("switching without platform scope is refused and changes nothing", async () => {
    const store = new MockStore(false, true);
    await expect(repo(store).setActive("cashfree", "moving providers")).rejects.toBeTruthy();
    await expect(repo(store).settings()).resolves.toMatchObject({ activeGateway: null });
  });
});
