import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./rpc";
import { MockStore, type Row } from "./store";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  STORE CREDIT AS A REFUND RAIL (159), AND WITHDRAWING LATE (161)
 * ═══════════════════════════════════════════════════════════════════════
 *  The economics: a card refund does not return the gateway's fee, and with
 *  commission at 0 bps every cash refund is a straight loss. Credit moves no
 *  money through the gateway at all.
 *
 *  The rules that stop that being a way to keep people's money are what
 *  these test. In order of how much damage getting them wrong would do:
 *  the non-delivery guard, then double-spend, then idempotency.
 */

const LEARNER = "00000000-0000-0000-0000-0000000000c1";
const OTHER = "00000000-0000-0000-0000-0000000000c2";
const MENTOR = "00000000-0000-0000-0000-0000000000b1";
const FINANCE = "00000000-0000-0000-0000-0000000000a1";
const NOBODY = "00000000-0000-0000-0000-0000000000a9";

const SESSION = "11111111-1111-4111-8111-00000000000a";
const ORDER = "33333333-3333-4333-8333-00000000000a";
const REFUND = "44444444-4444-4444-8444-00000000000a";

let store: MockStore;

const seedRefund = (over: Record<string, unknown> = {}) => {
  store.rows("refunds").push({
    id: REFUND, order_id: ORDER, gateway_refund_id: null,
    amount_paise: 20000, reason: "learner withdrew in good time",
    status: "pending", reason_code: "policy_withdrawal",
    requested_by: LEARNER, created_at: "2026-08-01T00:00:00.000Z", processed_at: null,
    ...over,
  });
};

const balance = async (user = LEARNER) =>
  Number((await callRpc(store, "credit_balance", { p_user_id: user }, user)).data);

beforeEach(() => {
  store = new MockStore();
  store.rows("profiles").push(
    { id: LEARNER, full_name: "Arjun Das" },
    { id: OTHER, full_name: "Someone Else" },
    { id: MENTOR, full_name: "Anita Qualifier" },
    { id: FINANCE, full_name: "Finance Staff", is_internal: true },
    { id: NOBODY, full_name: "No Scope", is_internal: true },
  );
  store.rows("admin_profiles").push(
    { user_id: FINANCE, scopes: ["finance", "platform"] },
    { user_id: NOBODY, scopes: ["verification"] },
  );
  store.rows("role_memberships").push(
    { user_id: LEARNER, role: "learner", status: "active" },
    { user_id: FINANCE, role: "admin", status: "active" },
    { user_id: NOBODY, role: "admin", status: "active" },
  );
  store.rows("sessions").push({
    id: SESSION, mentor_id: MENTOR, title: "Answer structure", vertical_key: "bpsc",
    price_paise: 50000, status: "scheduled", capacity: 10, floor_learners: 2,
    scheduled_at: new Date(Date.now() + 10 * 86400_000).toISOString(), timezone: "Asia/Kolkata",
  });
  store.rows("payment_orders").push({
    id: ORDER, session_id: SESSION, learner_id: LEARNER, payer_user_id: null,
    mentor_id: MENTOR, gateway_order_id: "mock_order_a", gateway: "mock",
    amount_paise: 50000, refunded_paise: 0, status: "paid_held",
  });
  store.rows("refund_policy_settings").push({
    id: true, default_tier: "standard", allowed_tiers: ["flexible", "standard", "strict"],
  });
  store.rows("feature_flags").push(
    { key: "enableRefunds", enabled: true, rollout: "all", description: "" }
  );
});

describe("the non-delivery guard — the rule that matters most", () => {
  it("REFUSES to settle a non-delivery refund as credit", async () => {
    // A learner whose class did not happen is owed money, not a voucher.
    seedRefund({ reason_code: "non_delivery" });
    const r = await callRpc(store, "settle_refund_as_credit", { p_refund_id: REFUND }, FINANCE);
    expect(r.error?.message).toContain("CASH_REQUIRED");
    expect(await balance()).toBe(0);
  });

  it("ALLOWS it when the learner asked — they may choose, we may not default", async () => {
    /**
     * The asymmetry is the whole design. Refusing somebody who would rather
     * have the credit is paternalism about their own money; defaulting them
     * into it is an unfair trade practice.
     */
    seedRefund({ reason_code: "non_delivery" });
    const r = await callRpc(store, "settle_refund_as_credit",
      { p_refund_id: REFUND, p_learner_asked: true }, FINANCE);
    expect(r.error).toBeNull();
    expect(await balance()).toBe(20000);
  });

  it("records that the LEARNER chose it, not us", async () => {
    // "They asked" has to be a claim on the record rather than an assumption.
    seedRefund({ reason_code: "non_delivery" });
    await callRpc(store, "settle_refund_as_credit",
      { p_refund_id: REFUND, p_learner_asked: true }, FINANCE);
    const refund = store.rows("refunds").find((r) => r.id === REFUND);
    expect(refund?.rail).toBe("credit");
    expect(refund?.rail_chosen_by).toBe("learner");
  });

  it("refuses chargeback and partial-delivery the same way", async () => {
    for (const code of ["chargeback", "partial_delivery"]) {
      store.rows("refunds").length = 0;
      store.rows("learner_credit_ledger").length = 0;
      seedRefund({ reason_code: code });
      const r = await callRpc(store, "settle_refund_as_credit", { p_refund_id: REFUND }, FINANCE);
      expect(r.error?.message, code).toContain("CASH_REQUIRED");
    }
  });
});

describe("settling a withdrawal as credit", () => {
  it("credits the learner and marks the refund processed without a gateway call", async () => {
    seedRefund();
    const r = await callRpc(store, "settle_refund_as_credit", { p_refund_id: REFUND }, FINANCE);
    expect(r.error).toBeNull();
    expect(await balance()).toBe(20000);

    const refund = store.rows("refunds").find((x) => x.id === REFUND);
    // Processed, not pending: it HAS been settled, in credit. Leaving it
    // pending would park it in the retry sweep forever.
    expect(refund?.status).toBe("processed");
    expect(String(refund?.gateway_refund_id)).toContain("credit_");
  });

  it("is idempotent — a retried settlement does not mint credit twice", async () => {
    // Rule 2: every money mutation is idempotent.
    seedRefund();
    await callRpc(store, "settle_refund_as_credit", { p_refund_id: REFUND }, FINANCE);
    store.rows("refunds").find((x) => x.id === REFUND)!.status = "pending";
    await callRpc(store, "settle_refund_as_credit", { p_refund_id: REFUND }, FINANCE);

    expect(await balance()).toBe(20000);
    expect(store.rows("learner_credit_ledger").filter((e) => e.kind === "refund_credit")).toHaveLength(1);
  });

  it("REFUSES a refund that is not pending", async () => {
    seedRefund({ status: "processed" });
    const r = await callRpc(store, "settle_refund_as_credit", { p_refund_id: REFUND }, FINANCE);
    expect(r.error?.message).toContain("CONFLICT");
  });

  it("REFUSES an admin without finance or platform scope", async () => {
    seedRefund();
    const r = await callRpc(store, "settle_refund_as_credit", { p_refund_id: REFUND }, NOBODY);
    expect(r.error?.message).toContain("SCOPE_REQUIRED");
  });
});

describe("spending credit", () => {
  const giveCredit = (amount: number, user = LEARNER) => {
    store.rows("learner_credit_ledger").push({
      id: `e-${Math.random()}`, user_id: user, delta_paise: amount,
      kind: "promotional", reason: "seeded for the test", created_by: FINANCE,
      expires_at: null, created_at: "2026-08-01T00:00:00.000Z",
    });
  };

  it("reduces the balance", async () => {
    giveCredit(30000);
    const r = await callRpc(store, "spend_credit", { p_order_id: ORDER, p_amount_paise: 10000 }, LEARNER);
    expect(r.error).toBeNull();
    expect(await balance()).toBe(20000);
  });

  it("REFUSES spending more than the balance", async () => {
    giveCredit(5000);
    const r = await callRpc(store, "spend_credit", { p_order_id: ORDER, p_amount_paise: 10000 }, LEARNER);
    expect(r.error?.message).toContain("INSUFFICIENT_CREDIT");
    expect(await balance()).toBe(5000);
  });

  it("cannot be double-spent, because the balance is re-read not trusted", async () => {
    /**
     * Two checkouts each seeing ₹300 and each spending ₹300 is the classic
     * double-spend. The balance is read inside the function, so the second
     * call sees the first one's entry.
     */
    giveCredit(30000);
    const first = await callRpc(store, "spend_credit", { p_order_id: ORDER, p_amount_paise: 30000 }, LEARNER);
    const second = await callRpc(store, "spend_credit", { p_order_id: ORDER, p_amount_paise: 30000 }, LEARNER);

    expect(first.error).toBeNull();
    expect(second.error?.message).toContain("INSUFFICIENT_CREDIT");
    expect(await balance()).toBe(0);
  });

  it("REFUSES spending on somebody else's order", async () => {
    giveCredit(30000, OTHER);
    const r = await callRpc(store, "spend_credit", { p_order_id: ORDER, p_amount_paise: 10000 }, OTHER);
    expect(r.error?.message).toContain("FORBIDDEN");
  });

  it("REFUSES more credit than the order is worth", async () => {
    giveCredit(100000);
    const r = await callRpc(store, "spend_credit", { p_order_id: ORDER, p_amount_paise: 60000 }, LEARNER);
    expect(r.error?.message).toContain("VALIDATION_FAILED");
  });

  it("ignores expired credit in the balance", async () => {
    store.rows("learner_credit_ledger").push({
      id: "e-old", user_id: LEARNER, delta_paise: 40000, kind: "promotional",
      reason: "lapsed", created_by: FINANCE,
      expires_at: new Date(Date.now() - 86400_000).toISOString(),
      created_at: "2026-01-01T00:00:00.000Z",
    });
    expect(await balance()).toBe(0);
  });
});

describe("a staff adjustment", () => {
  it("can add credit with a reason", async () => {
    const r = await callRpc(store, "adjust_credit",
      { p_user_id: LEARNER, p_delta_paise: 15000, p_reason: "Goodwill after a support issue" }, FINANCE);
    expect(r.error).toBeNull();
    expect(await balance()).toBe(15000);
  });

  it("REFUSES an adjustment that would go below zero", async () => {
    const r = await callRpc(store, "adjust_credit",
      { p_user_id: LEARNER, p_delta_paise: -5000, p_reason: "Trying to go negative here" }, FINANCE);
    expect(r.error?.message).toContain("VALIDATION_FAILED");
  });

  it("demands a real reason — the learner can see it", async () => {
    const r = await callRpc(store, "adjust_credit",
      { p_user_id: LEARNER, p_delta_paise: 15000, p_reason: "why" }, FINANCE);
    expect(r.error?.message).toContain("REASON_REQUIRED");
  });

  it("REFUSES a learner adjusting their own balance", async () => {
    const r = await callRpc(store, "adjust_credit",
      { p_user_id: LEARNER, p_delta_paise: 999999, p_reason: "Helping myself to some credit" }, LEARNER);
    expect(r.error?.message).toContain("SCOPE_REQUIRED");
  });
});

describe("which rail is offered — every permutation", () => {
  const setGrant = (over: Record<string, unknown>) => {
    store.rows("refund_grants").push({
      id: `g-${Math.random()}`, scope: "platform", subject_id: null,
      can_initiate: true, can_set_policy: false,
      allowed_tiers: null, default_refund_rail: null, allow_learner_rail_choice: null,
      set_by: FINANCE, reason: "seeded for the test", ...over,
    });
  };
  const rail = async (reasonCode = "policy_withdrawal") => {
    const r = await callRpc(store, "resolve_refund_rail",
      { p_learner_id: LEARNER, p_mentor_id: MENTOR, p_reason_code: reasonCode }, LEARNER);
    return (r.data as Row[])[0]!;
  };

  it("defaults to cash when nobody has said otherwise", async () => {
    // The safe default is the one that cannot become a complaint.
    const r = await rail();
    expect(r.default_rail).toBe("cash");
    expect(r.decided_by).toBe("platform");
  });

  it("cash + no choice = cash only", async () => {
    setGrant({ default_refund_rail: "cash", allow_learner_rail_choice: false });
    const r = await rail();
    expect([r.default_rail, r.learner_may_choose]).toEqual(["cash", false]);
  });

  it("credit + choice = credit by default, cash if they ask", async () => {
    // The combination a single three-value enum could not express.
    setGrant({ default_refund_rail: "credit", allow_learner_rail_choice: true });
    const r = await rail();
    expect([r.default_rail, r.learner_may_choose]).toEqual(["credit", true]);
  });

  it("credit + no choice = credit only, for withdrawals", async () => {
    setGrant({ default_refund_rail: "credit", allow_learner_rail_choice: false });
    const r = await rail();
    expect([r.default_rail, r.learner_may_choose]).toEqual(["credit", false]);
  });

  it("a mentor's own setting beats the platform", async () => {
    setGrant({ default_refund_rail: "credit", allow_learner_rail_choice: false });
    store.rows("refund_grants").push({
      id: "g-mentor", scope: "mentor", subject_id: MENTOR,
      can_initiate: true, can_set_policy: false, allowed_tiers: null,
      default_refund_rail: "cash", allow_learner_rail_choice: true,
      set_by: FINANCE, reason: "this partner refunds in money",
    });
    const r = await rail();
    expect(r.default_rail).toBe("cash");
    expect(String(r.decided_by)).toContain("mentor:");
  });

  it("FORCES cash and the choice ON for non-delivery, whatever the setting", async () => {
    // Neither half of this may be configured away.
    setGrant({ default_refund_rail: "credit", allow_learner_rail_choice: false });
    const r = await rail("non_delivery");
    expect(r.default_rail).toBe("cash");
    expect(r.learner_may_choose).toBe(true);
  });
});

describe("withdrawing from a class that has begun (161)", () => {
  const quote = async () => {
    const r = await callRpc(store, "compute_refund",
      { p_order_id: ORDER, p_situation: "learner_withdrawal" }, LEARNER);
    return r.data as Record<string, unknown>;
  };

  it("pays nothing once the class is COMPLETED", async () => {
    store.rows("sessions")[0]!.status = "completed";
    expect(Number((await quote()).refund_paise)).toBe(0);
  });

  it("pays nothing once the class is LIVE — the gap 161 closed", async () => {
    // Before 161 this fell through to the near band: 50% back, mid-class.
    store.rows("sessions")[0]!.status = "live";
    expect(Number((await quote()).refund_paise)).toBe(0);
  });

  it("STILL pays for a class past its time that was never opened", async () => {
    /**
     * The expensive inverse mistake, and the reason this rule keys on status
     * rather than the clock. A class nobody ran is a no-show or a not-held,
     * and both owe 100% — testing the clock would have zeroed every one.
     */
    const session = store.rows("sessions")[0]!;
    session.status = "scheduled";
    session.scheduled_at = new Date(Date.now() - 3 * 86400_000).toISOString();

    const nonDelivery = await callRpc(store, "compute_refund",
      { p_order_id: ORDER, p_situation: "mentor_no_show" }, LEARNER);
    expect(Number((nonDelivery.data as Record<string, unknown>).refund_paise)).toBe(50000);
  });
});

/**
 * 163. THE EXPIRY SWEEP MUST NOT TAKE MONEY.
 *
 * Both bugs below shipped in 159 and neither could be caught by reading it.
 * They surfaced the first time the sweep actually ran, because no
 * CRON_SECRET had ever been set in any environment, so the endpoint had
 * always failed closed.
 *
 * The shared root cause is worth naming: 159 decided "have I already
 * expired this?" by looking for a row that RESEMBLED what it would have
 * written. Rule 2 keys every money mutation on an id. A resemblance is not
 * an id, and both failures below are what that costs.
 */
describe("credit expiry (163)", () => {
  const CREDIT_A = "55555555-5555-4555-8555-000000000001";
  const CREDIT_B = "55555555-5555-4555-8555-000000000002";

  /**
   * ⚠️  AS THE SERVICE ROLE, because that is the only caller 159 grants it
   *     to — not even an admin holds it. These four tests originally called
   *     it with a bare `null` uid and passed, because the mock had no check
   *     at all where Postgres has `auth.jwt()->>'role' = 'service_role'`. A
   *     divergence in the permissive direction is the kind that only shows
   *     up in production.
   */
  const sweep = async () =>
    Number((await callRpc(store, "expire_lapsed_credit", {}, null, { serviceRole: true })).data);

  const expiries = () =>
    store.rows("learner_credit_ledger").filter((e) => e.kind === "expiry");

  beforeEach(() => {
    const yesterday = new Date(Date.now() - 86_400_000).toISOString();
    const nextMonth = new Date(Date.now() + 30 * 86_400_000).toISOString();
    store.rows("learner_credit_ledger").push(
      {
        id: CREDIT_A, user_id: LEARNER, delta_paise: 30000, kind: "refund",
        // ⚠️  A REFUND ID ON THE SOURCE ROW IS WHAT BROKE POSTGRES. The 159
        //     guard compared it against the null it wrote on the expiry
        //     entry: `null = uuid` is NULL, never true, so every sweep
        //     expired this row again.
        source_refund_id: REFUND, source_order_id: ORDER,
        reason: "Refunded to credit", expires_at: yesterday,
        created_at: "2026-07-01T00:00:00.000Z",
      },
      {
        id: CREDIT_B, user_id: LEARNER, delta_paise: 50000, kind: "refund",
        source_refund_id: null, source_order_id: null,
        reason: "Still good", expires_at: nextMonth,
        created_at: "2026-08-01T00:00:00.000Z",
      },
    );
  });

  it("refuses anybody who is not the service role — including finance staff", async () => {
    // A batch that writes to a money ledger is not something a person holds.
    for (const who of [null, LEARNER, FINANCE]) {
      const r = await callRpc(store, "expire_lapsed_credit", {}, who);
      expect(r.error, `caller ${who ?? "anonymous"} must be refused`).toBeTruthy();
    }
    expect(store.rows("learner_credit_ledger").filter((e) => e.kind === "expiry")).toHaveLength(0);
  });

  it("a lapsed entry is unspendable BEFORE any sweep runs", async () => {
    // The sweep is bookkeeping, not enforcement. If the balance depended on
    // it, expired credit would be spendable until cron next fired.
    expect(await balance()).toBe(50000);
  });

  it("does not touch the balance — the bug that took 300 rupees twice", async () => {
    expect(await sweep()).toBe(1);
    expect(await balance()).toBe(50000);
  });

  it("writes an entry rather than deleting one", async () => {
    await sweep();
    expect(expiries()).toHaveLength(1);
    expect(Number(expiries()[0]!.delta_paise)).toBe(-30000);
    // The original stays. A learner asking where the credit went needs both
    // lines, not a balance that quietly shrank.
    expect(store.rows("learner_credit_ledger").some((e) => e.id === CREDIT_A)).toBe(true);
  });

  it("names the entry it expires, so a second sweep cannot repeat it", async () => {
    await sweep();
    expect(expiries()[0]!.expires_entry_id).toBe(CREDIT_A);

    // Ten sweeps, because the endpoint is documented "safe to run as often
    // as you like" and the 159 version drained the balance on every one.
    for (let i = 0; i < 10; i++) expect(await sweep()).toBe(0);

    expect(expiries()).toHaveLength(1);
    expect(await balance()).toBe(50000);
  });

  it("expires the live entry too, once it lapses", async () => {
    await sweep();
    store.rows("learner_credit_ledger").find((e) => e.id === CREDIT_B)!.expires_at =
      new Date(Date.now() - 1000).toISOString();

    expect(await sweep()).toBe(1);
    expect(expiries()).toHaveLength(2);
    expect(await balance()).toBe(0);
  });
});
