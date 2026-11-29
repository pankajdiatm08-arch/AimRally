import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A HALF-CONFIGURED GATEWAY MUST NOT OPEN A CHECKOUT
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  THE DEFECT THIS PINS. `assertPaymentsOn` checked `enablePayments`
 *      and nothing else. In an environment with `PAYMENTS_DRY_RUN=false`,
 *      real gateway keys and no `RAZORPAY_WEBHOOK_SECRET`:
 *
 *        · a real aggregator order was created
 *        · the learner paid, with real money
 *        · `verifyWebhook` returned `valid: false` — correctly, it cannot
 *          verify a signature without the secret — and refused the capture
 *
 *      So the charge existed at the bank and nowhere in our database. The
 *      learner held no seat, appeared in no paid record, and could not even
 *      be refunded cleanly, because `compute_refund` needs a paid order to
 *      compute against and there was none.
 *
 *      Failing closed at the webhook is right. Doing it only after the
 *      money moved is worse than not doing it, because the failure becomes
 *      invisible to the person who paid.
 *
 *  ⚠️  WHY A UNIT TEST AND NOT A JOURNEY. Every journey and probe runs
 *      under `PAYMENTS_DRY_RUN=true`, which is the one configuration that
 *      is NOT dangerous — so no amount of end-to-end testing could ever
 *      have reached this branch. The dangerous state is a production
 *      misconfiguration, and the only place to assert on it is here, by
 *      constructing that environment deliberately.
 *
 *      That is also why the bug survived: `readiness.ts` had tests, and
 *      they all passed. They asserted that the function REPORTS the
 *      condition. Nothing asserted that anything ACTS on it.
 */

const ENV_KEYS = [
  "PAYMENTS_DRY_RUN",
  "PAYMENTS_GATEWAY",
  "RAZORPAY_KEY_ID",
  "RAZORPAY_KEY_SECRET",
  "RAZORPAY_WEBHOOK_SECRET",
  "CASHFREE_APP_ID",
  "CASHFREE_SECRET_KEY",
] as const;

const saved: Record<string, string | undefined> = {};

/**
 * ⚠️  THESE TWO TESTS IMPORT THE WHOLE PAYMENTS SERVICE GRAPH, AND THAT IS
 *     SLOW UNDER LOAD.
 *
 *     Alone, the file runs in ~8s. Inside the full unit suite — dozens of
 *     files transforming at once — the same two tests exceeded vitest's 5s
 *     default and failed with a timeout. Nothing was wrong with the guard:
 *     the failure was in the budget. It surfaced only in the full run,
 *     which is the one nobody re-runs file by file, and a test that goes
 *     red only under load is how a real regression gets dismissed as "the
 *     flaky one".
 *
 *     Generous on purpose: a timeout here must mean the import hung, not
 *     that the machine was busy.
 */
const STARTCHECKOUT_TIMEOUT_MS = 60_000;

beforeEach(() => {
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  // The Razorpay cases assume the default gateway; a shell value must not
  // quietly turn them into Cashfree cases.
  delete process.env.PAYMENTS_GATEWAY;
  vi.resetModules();
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  vi.resetModules();
  vi.restoreAllMocks();
});

/**
 * The readiness verdict is what the guard consumes, so the guard's
 * behaviour is fully determined by it. Reading it through a fresh module
 * graph each time matters: `PAYMENTS_DRY_RUN` is captured at import.
 */
async function verdict() {
  const mod = await import("./readiness");
  return mod.paymentsReadiness();
}

/**
 * The rule `assertPaymentsOn` applies to an implemented, recognised gateway
 * — restated independently of `refusesCheckout` so the two can disagree.
 * The gateway cases (placeholder, unknown) are pinned further down by
 * driving `startCheckout` itself.
 */
const wouldRefuse =(r: { dryRun: boolean; credentialsPresent: boolean; webhookSecretPresent: boolean }) =>
  !r.dryRun && !(r.credentialsPresent && r.webhookSecretPresent);

/**
 * ⚠️  THE PREDICATE TESTS BELOW ARE NOT ENOUGH ON THEIR OWN, AND SAYING SO
 *     MATTERS MORE THAN THE TESTS DO.
 *
 *     `wouldRefuse` re-implements the rule. Every assertion using it would
 *     still pass if somebody deleted the readiness check from
 *     `assertPaymentsOn` entirely — which is precisely the state the
 *     codebase was in before this fix, and precisely the kind of
 *     cannot-fail check this repository keeps mistaking for evidence.
 *
 *     So `startCheckout` itself is driven below, with the flag forced on and
 *     the data layer stubbed, and the refusal is asserted on the REAL
 *     function. If the guard is removed, that test fails and these do not.
 */
async function startCheckoutWithStubs() {
  vi.doMock("@/lib/config/flags", () => ({
    isEnabled: async () => true,
    invalidateConfigCache: () => {},
  }));

  /*
   * If the guard is absent, execution reaches `createOrder`. Throwing a
   * recognisable sentinel there makes "the guard did not stop it" a visibly
   * different failure from "the guard refused", rather than both arriving
   * as an unhelpful generic error.
   */
  const REACHED = "REACHED_THE_GATEWAY__GUARD_DID_NOT_FIRE";
  vi.doMock("@/lib/db", async () => {
    const actual = await vi.importActual<typeof import("@/lib/db")>("@/lib/db");
    return {
      ...actual,
      store: () => ({
        payments: {
          createOrder: async () => {
            throw new Error(REACHED);
          },
        },
        // 285: the shipped state — no console choice, so PAYMENTS_GATEWAY decides.
        paymentGateway: { settings: async () => ({ activeGateway: null, updatedAt: null }) },
      }),
      serviceStore: () => ({}),
    };
  });

  const { startCheckout } = await import("./service");
  return {
    REACHED,
    run: () => startCheckout({ sessionId: "s-1", learnerId: "u-1" }),
  };
}

describe("the checkout readiness guard", () => {
  it("REFUSES when live but the webhook secret is missing — the defect", async () => {
    process.env.PAYMENTS_DRY_RUN = "false";
    process.env.RAZORPAY_KEY_ID = "rzp_live_abc";
    process.env.RAZORPAY_KEY_SECRET = "secret";
    delete process.env.RAZORPAY_WEBHOOK_SECRET;

    const r = await verdict();
    expect(r.dryRun).toBe(false);
    expect(r.webhookSecretPresent).toBe(false);
    expect(wouldRefuse(r)).toBe(true);
  });

  it("REFUSES when live but the gateway keys are missing", async () => {
    process.env.PAYMENTS_DRY_RUN = "false";
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
    process.env.RAZORPAY_WEBHOOK_SECRET = "whsec";

    expect(wouldRefuse(await verdict())).toBe(true);
  });

  /*
   * The inverse assertions. Without these the guard could be `return false`
   * for everything and the two above would still pass — and a guard that
   * refuses every checkout would be caught in production rather than here.
   */
  it("ALLOWS a dry run with nothing configured — local and QA must keep working", async () => {
    process.env.PAYMENTS_DRY_RUN = "true";
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
    delete process.env.RAZORPAY_WEBHOOK_SECRET;

    const r = await verdict();
    expect(r.dryRun).toBe(true);
    // `blockedBy` is populated under dry run, and MUST NOT be read as a
    // refusal — mistaking it for one would break every local checkout.
    expect(r.blockedBy).toMatch(/PAYMENTS_DRY_RUN/);
    expect(wouldRefuse(r)).toBe(false);
  });

  it("ALLOWS a fully configured live environment", async () => {
    process.env.PAYMENTS_DRY_RUN = "false";
    process.env.RAZORPAY_KEY_ID = "rzp_live_abc";
    process.env.RAZORPAY_KEY_SECRET = "secret";
    process.env.RAZORPAY_WEBHOOK_SECRET = "whsec";

    const r = await verdict();
    expect(r.blockedBy).toBeNull();
    expect(wouldRefuse(r)).toBe(false);
  });

  /**
   * The guard and the reporter must agree. If `blockedBy` is non-null for a
   * non-dry-run reason, the checkout must refuse — otherwise the admin
   * console shows a sentence explaining that money cannot move while the
   * checkout happily moves it, which is the disagreement that caused this.
   */
  it("never disagrees with what the admin console is told", async () => {
    process.env.PAYMENTS_DRY_RUN = "false";
    process.env.RAZORPAY_KEY_ID = "rzp_live_abc";
    process.env.RAZORPAY_KEY_SECRET = "secret";
    delete process.env.RAZORPAY_WEBHOOK_SECRET;

    const r = await verdict();
    expect(r.blockedBy).not.toBeNull();
    expect(wouldRefuse(r)).toBe(true);
  });

  /**
   * The assertion that actually pins the fix. Everything above tests the
   * rule; this tests that the code applies it.
   */
  it("startCheckout itself refuses, and never reaches the gateway", async () => {
    process.env.PAYMENTS_DRY_RUN = "false";
    process.env.RAZORPAY_KEY_ID = "rzp_live_abc";
    process.env.RAZORPAY_KEY_SECRET = "secret";
    delete process.env.RAZORPAY_WEBHOOK_SECRET;

    const { REACHED, run } = await startCheckoutWithStubs();

    await expect(run()).rejects.toMatchObject({ code: "PAYMENTS_NOT_CONFIGURED" });
    // And not because the stub happened to throw: order creation is the
    // first thing past the guard, so reaching it means no guard fired.
    await expect(run()).rejects.not.toThrow(REACHED);
  }, STARTCHECKOUT_TIMEOUT_MS);

  it("startCheckout proceeds past the guard under a dry run", async () => {
    process.env.PAYMENTS_DRY_RUN = "true";
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
    delete process.env.RAZORPAY_WEBHOOK_SECRET;

    const { REACHED, run } = await startCheckoutWithStubs();

    /*
     * The inverse, and the one that stops this fix from becoming an outage.
     * Reaching the stubbed `createOrder` is the PASSING result here: it
     * proves the guard let a legitimate dry-run checkout through. A guard
     * that refused everything would satisfy every other test in this file.
     */
    await expect(run()).rejects.toThrow(REACHED);
  }, STARTCHECKOUT_TIMEOUT_MS);

  /**
   * ⚠️  A FULLY CREDENTIALED PLACEHOLDER MUST STILL REFUSE, AND BEFORE AN
   *     ORDER EXISTS.
   *
   *     The adapter would throw on `createOrder` anyway, so no money could
   *     move — but by then `create_payment_order` has run and a seat is held
   *     for a payment that cannot happen. Refusing at the guard is the
   *     difference between "nothing happened" and "something half happened".
   */
  it("startCheckout refuses on the Cashfree placeholder, credentials or not", async () => {
    process.env.PAYMENTS_DRY_RUN = "false";
    process.env.PAYMENTS_GATEWAY = "cashfree";
    process.env.CASHFREE_APP_ID = "cf_app";
    process.env.CASHFREE_SECRET_KEY = "cf_secret";

    const { REACHED, run } = await startCheckoutWithStubs();

    await expect(run()).rejects.toMatchObject({ code: "PAYMENTS_NOT_CONFIGURED" });
    await expect(run()).rejects.not.toThrow(REACHED);
  }, STARTCHECKOUT_TIMEOUT_MS);

  it("startCheckout proceeds under a dry run with Cashfree selected — QA can rehearse the switch", async () => {
    process.env.PAYMENTS_DRY_RUN = "true";
    process.env.PAYMENTS_GATEWAY = "cashfree";

    const { REACHED, run } = await startCheckoutWithStubs();
    await expect(run()).rejects.toThrow(REACHED);
  }, STARTCHECKOUT_TIMEOUT_MS);

  it("startCheckout refuses an unrecognised gateway even in dry run, with the learner-safe code", async () => {
    process.env.PAYMENTS_DRY_RUN = "true";
    process.env.PAYMENTS_GATEWAY = "cashfre";

    const { REACHED, run } = await startCheckoutWithStubs();

    await expect(run()).rejects.toMatchObject({ code: "PAYMENTS_NOT_CONFIGURED" });
    await expect(run()).rejects.not.toThrow(REACHED);
  }, STARTCHECKOUT_TIMEOUT_MS);

  /**
   * `assertPaymentsOn` logs `blockedBy`, which names environment variables.
   * It must never reach the learner: a checkout page telling a stranger
   * which of our secrets is absent is a different defect from this one.
   */
  it("keeps the environment-variable names out of the learner-facing message", async () => {
    const { CODE_STATUS } = await import("@/lib/api/codes");
    const { humanise } = await import("@/lib/api/response");

    expect(CODE_STATUS.PAYMENTS_NOT_CONFIGURED).toBe(503);

    const shown = humanise("PAYMENTS_NOT_CONFIGURED");
    expect(shown).not.toMatch(/RAZORPAY|WEBHOOK_SECRET|KEY_ID|DRY_RUN|env/i);
    // And it must state the one fact that stops a learner retrying a card.
    expect(shown).toMatch(/nothing has been charged/i);
  });
});
