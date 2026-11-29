import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `PAYMENTS_DRY_RUN` is read at module load, so each case re-imports the
 * module with the environment it wants. `vi.resetModules()` between tests
 * is what makes that honest rather than sticky.
 */
const ENV_KEYS = [
  "PAYMENTS_DRY_RUN",
  "PAYMENTS_GATEWAY",
  "RAZORPAY_KEY_ID",
  "RAZORPAY_KEY_SECRET",
  "RAZORPAY_WEBHOOK_SECRET",
  "CASHFREE_APP_ID",
  "CASHFREE_SECRET_KEY",
  "NEXT_PUBLIC_APP_ENV",
  // NODE_ENV is deliberately absent: TypeScript types it read-only, and
  // nothing here needs to change it.
] as const;

let saved: Record<string, string | undefined>;

beforeEach(() => {
  saved = {};
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  // Every case below that does not name a gateway is about Razorpay, the
  // default — a PAYMENTS_GATEWAY left in the shell must not change that.
  delete process.env.PAYMENTS_GATEWAY;
  vi.resetModules();
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  vi.resetModules();
});

async function readiness() {
  const mod = await import("./readiness");
  return mod.paymentsReadiness();
}

describe("payments readiness tells an operator what is actually in force", () => {
  it("reports dry run as the reason when it is set, even with full credentials", async () => {
    /*
     * Order matters. Telling somebody running a deliberate dry run that
     * their credentials are missing sends them hunting a problem they do
     * not have.
     */
    process.env.PAYMENTS_DRY_RUN = "true";
    process.env.RAZORPAY_KEY_ID = "rzp_test_abc";
    process.env.RAZORPAY_KEY_SECRET = "secret";
    process.env.RAZORPAY_WEBHOOK_SECRET = "whsec";

    const r = await readiness();
    expect(r.dryRun).toBe(true);
    expect(r.blockedBy).toMatch(/PAYMENTS_DRY_RUN/);
    expect(r.credentialsPresent).toBe(true);
  });

  it("names the missing credentials once dry run is off", async () => {
    process.env.PAYMENTS_DRY_RUN = "false";
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;

    const r = await readiness();
    expect(r.credentialsPresent).toBe(false);
    expect(r.blockedBy).toMatch(/RAZORPAY_KEY_ID/);
  });

  it("treats a missing webhook secret as blocking, not cosmetic", async () => {
    /*
     * Without it a capture notification cannot be verified, so accepting
     * one would mean trusting an unsigned claim that money arrived. That
     * is not a degraded mode, it is the wrong answer (rule 7).
     */
    process.env.PAYMENTS_DRY_RUN = "false";
    process.env.RAZORPAY_KEY_ID = "rzp_live_abc";
    process.env.RAZORPAY_KEY_SECRET = "secret";
    delete process.env.RAZORPAY_WEBHOOK_SECRET;

    const r = await readiness();
    expect(r.webhookSecretPresent).toBe(false);
    expect(r.blockedBy).toMatch(/WEBHOOK_SECRET/);
  });

  it("reports nothing blocking only when everything is in place", async () => {
    process.env.PAYMENTS_DRY_RUN = "false";
    process.env.RAZORPAY_KEY_ID = "rzp_live_abc";
    process.env.RAZORPAY_KEY_SECRET = "secret";
    process.env.RAZORPAY_WEBHOOK_SECRET = "whsec";

    const r = await readiness();
    expect(r.blockedBy).toBeNull();
    expect(r.dryRun).toBe(false);
  });

  it("treats a blank credential as absent, not present", async () => {
    // An env var set to "" is how a half-filled deploy config looks, and
    // truthiness on a whitespace string would call it configured.
    process.env.PAYMENTS_DRY_RUN = "false";
    process.env.RAZORPAY_KEY_ID = "   ";
    process.env.RAZORPAY_KEY_SECRET = "";

    const r = await readiness();
    expect(r.credentialsPresent).toBe(false);
  });

  it("NEVER returns any part of a credential", async () => {
    /*
     * Rule 9. This payload goes to an admin browser; a "first four
     * characters so you can check" is how a key reaches a screenshot.
     */
    process.env.PAYMENTS_DRY_RUN = "false";
    process.env.RAZORPAY_KEY_ID = "rzp_live_SENTINELKEY";
    process.env.RAZORPAY_KEY_SECRET = "SENTINELSECRET";
    process.env.RAZORPAY_WEBHOOK_SECRET = "SENTINELHOOK";

    const serialised = JSON.stringify(await readiness());
    expect(serialised).not.toContain("SENTINEL");
    expect(serialised).not.toContain("rzp_live");
  });

  it("names Razorpay as the gateway when PAYMENTS_GATEWAY is unset", async () => {
    process.env.PAYMENTS_DRY_RUN = "false";
    process.env.RAZORPAY_KEY_ID = "rzp_live_abc";
    process.env.RAZORPAY_KEY_SECRET = "secret";
    process.env.RAZORPAY_WEBHOOK_SECRET = "whsec";

    const r = await readiness();
    expect(r.gateway).toBe("razorpay");
    expect(r.gatewayImplemented).toBe(true);
  });

  it("reports the Cashfree placeholder as NOT READY even with every credential present", async () => {
    /*
     * The whole point of the placeholder. Keys can be pasted in an
     * afternoon; an adapter cannot. Readiness must not mistake the first for
     * the second, or an admin could switch on live payments over code that
     * refuses every call.
     */
    process.env.PAYMENTS_DRY_RUN = "false";
    process.env.PAYMENTS_GATEWAY = "cashfree";
    process.env.CASHFREE_APP_ID = "cf_app";
    process.env.CASHFREE_SECRET_KEY = "cf_secret";

    const r = await readiness();
    expect(r.gateway).toBe("cashfree");
    expect(r.gatewayImplemented).toBe(false);
    expect(r.credentialsPresent).toBe(true);
    expect(r.blockedBy).toMatch(/placeholder/);

    const { refusesCheckout } = await import("./readiness");
    expect(refusesCheckout(r)).toBe(true);
  });

  it("reads Cashfree's credentials, not Razorpay's, once Cashfree is selected", async () => {
    // Razorpay keys left over from before a switch must not make the new
    // gateway look configured.
    process.env.PAYMENTS_DRY_RUN = "false";
    process.env.PAYMENTS_GATEWAY = "cashfree";
    process.env.RAZORPAY_KEY_ID = "rzp_live_abc";
    process.env.RAZORPAY_KEY_SECRET = "secret";
    process.env.RAZORPAY_WEBHOOK_SECRET = "whsec";
    delete process.env.CASHFREE_APP_ID;
    delete process.env.CASHFREE_SECRET_KEY;

    const r = await readiness();
    expect(r.credentialsPresent).toBe(false);
    expect(r.webhookSecretPresent).toBe(false);
  });

  it("keeps dry run as the reason under Cashfree, and warns what turning it off would do", async () => {
    process.env.PAYMENTS_DRY_RUN = "true";
    process.env.PAYMENTS_GATEWAY = "cashfree";

    const r = await readiness();
    expect(r.blockedBy).toMatch(/^PAYMENTS_DRY_RUN is set/);
    expect(r.blockedBy).toMatch(/placeholder/);

    // QA must keep working with Cashfree selected: the mock moves the money.
    const { refusesCheckout } = await import("./readiness");
    expect(refusesCheckout(r)).toBe(false);
  });

  it("reports an unrecognised gateway without throwing, and refuses even a dry run", async () => {
    /*
     * The admin console reads this. A throw would take the console down at
     * the moment it is needed; a refusal limited to live mode would let
     * `payments()` throw a bare 500 at a learner in QA.
     */
    process.env.PAYMENTS_DRY_RUN = "true";
    process.env.PAYMENTS_GATEWAY = "cashfre-SENTINELGW";

    const r = await readiness();
    expect(r.gateway).toBeNull();
    expect(r.blockedBy).toMatch(/not a recognised gateway/);
    // The raw value is an env var and goes to the server log, not a browser.
    expect(JSON.stringify(r)).not.toContain("SENTINELGW");

    const { refusesCheckout } = await import("./readiness");
    expect(refusesCheckout(r)).toBe(true);
  });

  it("NEVER returns any part of a Cashfree credential either", async () => {
    process.env.PAYMENTS_DRY_RUN = "false";
    process.env.PAYMENTS_GATEWAY = "cashfree";
    process.env.CASHFREE_APP_ID = "SENTINELAPP";
    process.env.CASHFREE_SECRET_KEY = "SENTINELSECRET";

    expect(JSON.stringify(await readiness())).not.toContain("SENTINEL");
  });

  it("lists live-money flags without sweeping in internal accounting", async () => {
    const { LIVE_MONEY_FLAGS } = await import("./readiness");

    expect(LIVE_MONEY_FLAGS).toContain("enablePayments");
    expect(LIVE_MONEY_FLAGS).toContain("enablePayouts");
    expect(LIVE_MONEY_FLAGS).toContain("enableTdsDeductions");
    /*
     * Reconciliation reconciles against the MOCK provider and is useful
     * with no gateway at all — labelling it "blocked by Razorpay" would be
     * the same lie in the other direction.
     */
    expect(LIVE_MONEY_FLAGS).not.toContain("enableReconciliation");
    expect(LIVE_MONEY_FLAGS).not.toContain("enableRefundPolicies");
    expect(LIVE_MONEY_FLAGS).not.toContain("enableInvoices");
    expect(LIVE_MONEY_FLAGS).not.toContain("enableEscrow");
    expect(LIVE_MONEY_FLAGS).not.toContain("enableInternationalPayments");
  });
});
