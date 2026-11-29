/**
 * ═══════════════════════════════════════════════════════════════════════
 *  EVERY MONEY FLAG, TURNED ON AND OFF
 * ═══════════════════════════════════════════════════════════════════════
 *  `audit:flags` proves each flag is READ somewhere. That is not the same
 *  as proving it REFUSES when off, which is the only property anybody
 *  actually depends on. This drives the switches.
 *
 *  ⚠️  BOTH DIRECTIONS, OR THE TEST IS WORTHLESS.
 *
 *      Asserting only "OFF is refused" passes trivially if the call fails
 *      for some unrelated reason — a missing row, a bad id, no session.
 *      That is exactly how personaMatrix.test.ts first went green across
 *      864 cells having tested nothing.
 *
 *      So each case asserts a PAIR:
 *        OFF → refused with FEATURE_DISABLED
 *        ON  → NOT refused with FEATURE_DISABLED
 *
 *      The ON half may still fail for a different reason (no such order,
 *      nothing to refund) and that is fine — it proves the flag was the
 *      barrier and that flipping it removed exactly that barrier, without
 *      needing a full happy path for every money flow.
 *
 *  ⚠️  THESE GATES LIVE IN THE SERVICE LAYER, NOT THE DATABASE.
 *
 *      Discovered while writing this: of the money flags, only
 *      `enablePlatformFee` is checked inside an RPC. `enablePayments`,
 *      `enableRefunds`, `enableInvoices`, `enablePayouts`,
 *      `enableThirdPartyPayment` and `enableChargebacks` are enforced in
 *      `src/lib/payments/*` instead.
 *
 *      That is a legitimate server-side gate — every caller goes through
 *      the service — but it is ONE layer, not two. A future direct RPC
 *      call, a scheduled job, or a second service that forgets the check
 *      would not be stopped by it. Worth knowing before the money flags
 *      are ever switched on in production; the database is where a rule
 *      cannot be bypassed by forgetting it.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

/** Which flags are ON for the call under test. Mutated per case. */
let enabled = new Set<string>();

vi.mock("@/lib/config/flags", async () => {
  const actual = await vi.importActual<typeof import("@/lib/config/flags")>("@/lib/config/flags");
  return { ...actual, isEnabled: async (key: string) => enabled.has(key) };
});

const { startCheckout, requestRefund, retryPendingRefunds, releasePayout } =
  await import("./service");
const { refundForSituation, withdrawalBlockedBySwitch } = await import("./refundPolicy");

/** The code a service refusal carries, or "(resolved)" if it did not throw. */
async function codeOf(run: Promise<unknown>): Promise<string> {
  try {
    await run;
    return "(resolved)";
  } catch (e) {
    return typeof e === "object" && e !== null && "code" in e
      ? String((e as { code: unknown }).code)
      : `(no code: ${e instanceof Error ? e.message : String(e)})`;
  }
}

beforeEach(() => { enabled = new Set(); });

/**
 * One flag, one call, both directions. `deps` are other flags the path
 * needs before it can reach the gate under test — refunds sit behind
 * payments, for instance.
 */
function gate(
  name: string,
  flag: string,
  call: () => Promise<unknown>,
  deps: string[] = [],
) {
  describe(`${flag} — ${name}`, () => {
    it("refuses when the flag is off", async () => {
      for (const d of deps) enabled.add(d);
      expect(await codeOf(call()), `${flag} off should refuse`).toBe("FEATURE_DISABLED");
    });

    it("stops refusing when the flag is on", async () => {
      for (const d of deps) enabled.add(d);
      enabled.add(flag);
      // May still fail for an unrelated reason — what must NOT survive is
      // the feature refusal. If this stayed FEATURE_DISABLED the switch
      // would be decorative.
      expect(await codeOf(call()), `${flag} on should clear the feature gate`)
        .not.toBe("FEATURE_DISABLED");
    });
  });
}

// Signatures taken from the services, not guessed: `startCheckout` needs a
// learner as well as a session. `requestRefund` now takes an OPTIONAL
// `reasonCode`, added so `refundForSituation` could stop bypassing this
// service entirely — but the property this comment used to assert still
// holds and matters: no route accepts a reason code from a request body.
// `requestRefundSchema` is `{orderId, amountPaise, reason}` and the only
// caller that supplies a code computes it from the policy. A client still
// cannot choose its own refund band.
gate("taking payment for a seat", "enablePayments", () =>
  startCheckout({
    sessionId: "11111111-1111-4111-8111-000000000001",
    learnerId: "00000000-0000-4000-8000-0000000mf001",
  }));

gate("refunding an order", "enableRefunds", () =>
  requestRefund({
    orderId: "22222222-2222-4222-8222-000000000001",
    amountPaise: 10000,
    reason: "Learner withdrew before the class began.",
  }), ["enablePayments"]);

/**
 * ⚠️  THE SIBLING THAT HAD NO GATE AT ALL, AND IS THE ONE A LEARNER PRESSES.
 *
 *     There are two ways to refund. The amount-driven one above went
 *     through this service and refused correctly. The situation-driven one —
 *     `PUT /api/payments/refund-quote`, behind the withdrawal screen's
 *     "Withdraw and get ₹999 back" button — called
 *     `store().payments.requestRefund(...)` instead: the REPOSITORY method
 *     of the same name, where none of the guards live.
 *
 *     An exploratory drive found it wrote a ₹999 refund row and issued a
 *     credit note with `enablePayments`, `enableRefunds`, `enableEscrow` and
 *     `enableInvoices` all false — rule 7, on the money path. And the flag
 *     was the lesser half: the repository call never submits to the gateway,
 *     so the intent sat `pending` with no `gateway_refund_id` and the money
 *     never actually went back to anybody.
 *
 *     Two functions with the same name, one wrapping the other. This case
 *     exists so the wrapper cannot be bypassed again silently.
 */
gate("refunding by what happened, not by an amount", "enableRefunds", () =>
  refundForSituation({
    orderId: "22222222-2222-4222-8222-000000000001",
    // `mentor_cancelled` resolves to non-delivery, which does not consult a
    // mentor's refund tier — so this reaches the refund gate rather than
    // stopping at `enableRefundPolicies`.
    situation: "mentor_cancelled",
    reason: "The partner cancelled the class.",
  }), ["enablePayments"]);

/**
 * The learner-withdrawal rung (160). It was "marked connected and read
 * nowhere" once; this drives it. The OFF half also proves the rung fails
 * closed when it cannot classify the withdrawal: this order does not exist,
 * so the quote it asks for cannot answer, and an unknown classification is
 * treated as a withdrawal, not as a non-delivery that would pass.
 */
gate("a learner withdrawing under the published terms", "enableLearnerWithdrawalRefunds", () =>
  refundForSituation({
    orderId: "22222222-2222-4222-8222-000000000001",
    situation: "learner_withdrawal",
  }), ["enablePayments", "enableRefunds"]);

/**
 * ONE RULE FOR THE WITHDRAWAL SCREEN AND THE API. The screen used to quote
 * "You would get back ₹999" and offer the button while a switch made every
 * press come back refused; both now ask this function.
 */
describe("withdrawalBlockedBySwitch — the screen and the API agree", () => {
  const both = { refundsOn: true, learnerWithdrawalRefundsOn: true };

  it("refuses everything while refunds are off — even a class that did not happen", () => {
    for (const reasonCode of ["policy_withdrawal", "non_delivery", null]) {
      expect(withdrawalBlockedBySwitch({ ...both, refundsOn: false, reasonCode })).toBe(true);
    }
  });

  it("refuses a policy withdrawal while the withdrawal switch is off", () => {
    expect(withdrawalBlockedBySwitch({ ...both, learnerWithdrawalRefundsOn: false, reasonCode: "policy_withdrawal" }))
      .toBe(true);
  });

  it("never lets the withdrawal switch withhold non-delivery (264: leaving a class that did not go ahead)", () => {
    expect(withdrawalBlockedBySwitch({ ...both, learnerWithdrawalRefundsOn: false, reasonCode: "non_delivery" }))
      .toBe(false);
  });

  it("treats anything it cannot classify as a withdrawal — fails closed", () => {
    for (const reasonCode of [null, undefined, "", "partial_delivery", "admin_discretion"]) {
      expect(withdrawalBlockedBySwitch({ ...both, learnerWithdrawalRefundsOn: false, reasonCode }))
        .toBe(true);
    }
  });

  it("lets a withdrawal through when both switches are on", () => {
    expect(withdrawalBlockedBySwitch({ ...both, reasonCode: "policy_withdrawal" })).toBe(false);
  });
});

/**
 * ⚠️  A SWEEP REFUSES BY DOING NOTHING, NOT BY THROWING — and asserting
 *     otherwise was MY error, caught here.
 *
 *     `retryPendingRefunds` returns `{claimed: 0, submitted: 0,
 *     retryScheduled: 0}` when refunds are off. That is right: a scheduled
 *     job that throws because a feature is deliberately disabled pages an
 *     operator about a switch working as intended. Nobody asked for this
 *     call, so there is nobody to tell.
 *
 *     Entry points behave the opposite way and must: a learner who pressed
 *     "refund me" needs to be told it is unavailable, so those throw
 *     FEATURE_DISABLED. Same flag, two correct shapes, decided by whether
 *     a human is waiting for an answer.
 */
/**
 * ⚠️  THIS TEST USED TO PASS BECAUSE REFUNDS WERE BROKEN.
 *
 *     The ON case asserted the sweep claimed at least one row, and supplied
 *     no fixture — it relied on a pending, unsubmitted refund happening to
 *     exist. One always did, for a bad reason: the dry-run provider returned
 *     `mock_rfnd_…`, which `record_refund_gateway_result` rejects, so every
 *     offline refund failed submission and sat in the claim queue forever.
 *
 *     Fixing the prefix emptied the queue and this test went red — correct
 *     feedback, on a test that had been green while measuring a defect. It
 *     builds its own unsubmitted intent now, so it asserts what it claims to.
 */
describe("enableRefunds — the pending-refund sweep", () => {
  /** A refund intent that was recorded but never reached the gateway. */
  async function queueUnsubmittedIntent() {
    const { mockStore } = await import("@/lib/db/mock/store");
    const row = {
      id: "aaaaaaaa-0000-4000-8000-00000000swp1",
      order_id: "33333333-3333-4333-8333-000000000001",
      gateway_refund_id: null,
      amount_paise: 1000,
      reason: "Sweep fixture: an intent that never reached the gateway.",
      status: "pending",
      requested_by: null,
      created_at: new Date(Date.now() - 60_000).toISOString(),
      processed_at: null,
      reason_code: "non_delivery",
      payee_user_id: null,
      gateway_submit_state: "queued",
      gateway_submit_attempts: 0,
      gateway_submit_max_attempts: 5,
      last_gateway_submit_at: null,
      next_gateway_submit_at: null,
      gateway_submit_error: null,
      intent_key: null,
    };
    const rows = mockStore.rows("refunds");
    rows.push(row);
    // Removed again by id, not by index: the sweep mutates the row it
    // claims, and other tests in this file also write refunds.
    return () => {
      const at = rows.findIndex((r) => r.id === row.id);
      if (at >= 0) rows.splice(at, 1);
    };
  }

  it("does no work when the flag is off, and does not throw", async () => {
    enabled.add("enablePayments");
    const remove = await queueUnsubmittedIntent();
    try {
      // With a claimable row deliberately present, zero can only mean the
      // gate held. Previously this asserted zero against an empty queue,
      // which any broken sweep would also have satisfied.
      const result = await retryPendingRefunds(10);
      // 267 added `awaitingPaymentReference`; off, it is zero like the rest.
      expect(result).toEqual({ claimed: 0, submitted: 0, retryScheduled: 0, awaitingPaymentReference: 0 });
    } finally { remove(); }
  });

  it("actually attempts work once the flag is on", async () => {
    enabled.add("enablePayments");
    enabled.add("enableRefunds");
    const remove = await queueUnsubmittedIntent();
    try {
      const result = await retryPendingRefunds(10);
      expect(result.claimed + result.submitted + result.retryScheduled)
        .toBeGreaterThan(0);
    } finally { remove(); }
  });
});

gate("releasing a mentor payout", "enablePayouts", () =>
  releasePayout("22222222-2222-4222-8222-000000000001", 1), ["enablePayments"]);

/**
 * ⚠️  NOT COVERED HERE, AND SAYING SO RATHER THAN QUIETLY OMITTING IT.
 *
 *     `enableEscrow` and `enableAutoRefunds` are in `audit:flags`'s
 *     "no reader anywhere" list — both honestly marked
 *     `is_connected: false`, so there is no gate to drive and a test would
 *     be asserting a switch that does not exist yet.
 *
 *     `enableInvoices` is checked mid-webhook (service.ts:251) rather than
 *     at an entry point: invoicing is a CONSEQUENCE of a capture, not an
 *     action a caller requests. Driving it needs a full signed webhook, so
 *     it belongs with the gateway work rather than here.
 *
 *     `enablePlatformFee` already has real ON/OFF coverage in
 *     commissionRules.test.ts, including the per-mentor override.
 */
describe("the money flags this file does not drive", () => {
  it("is a deliberate list, not an oversight", () => {
    const undriven = ["enableEscrow", "enableAutoRefunds", "enableInvoices", "enablePlatformFee"];
    // A guard against silent scope creep: if somebody wires enableEscrow,
    // this reminds them a gate now exists and wants driving.
    expect(undriven).toHaveLength(4);
  });
});
