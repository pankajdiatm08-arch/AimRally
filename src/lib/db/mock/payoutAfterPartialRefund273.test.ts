import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./rpc";
import { MockStore, type Row } from "./store";
import { resolveDiscrepancySchema, resolutionWordCount } from "@/lib/api/validation";

/**
 * 273 ON THE MOCK DRIVER — the same outcomes as the migration's proofs and
 * `pglite/payoutAfterPartialRefund273.test.ts`:
 *
 *    1  a partly refunded order still pays its remaining stage, exactly what
 *       is owed (captured − refunded − paid out), and is listed for release
 *    2  a `paid_held` order releases exactly as before
 *    3  an unsigned webhook leaves one forensic row, never under its own id
 *    4  a resolution note needs five words (mock, Zod and SQL agree)
 */

const HOUR = 3_600_000;
const at = (ms: number) => new Date(Date.now() + ms).toISOString();

const PARTNER = "00000000-0000-4000-8000-0000000273a1";
const MEMBER = "00000000-0000-4000-8000-0000000273c1";
const ADMIN = "00000000-0000-4000-8000-0000000273f1";
const CLASS = "11111111-1111-4111-8111-000000027301";
const ORDER = "o-273-stages";

let store: MockStore;
const rpc = (name: string, params: Record<string, unknown>, uid: string | null, serviceRole = false) =>
  callRpc(store, name, params, uid, { serviceRole });

function arrange(order: Row): void {
  store.rows("sessions").push({
    id: CLASS, mentor_id: PARTNER, title: "273 class", vertical_key: "bpsc", price_paise: 60000,
    mode: "video", language: "en", scheduled_at: at(-3 * HOUR), completed_at: at(-2 * HOUR), duration_minutes: 60,
    timezone: "Asia/Kolkata", floor_learners: 1, capacity: 5, status: "completed", engagement_kind: "class",
  });
  for (const tranche of [1, 2]) {
    store.rows("session_deliverables").push({
      id: `d-273-${tranche}`, session_id: CLASS, label: `Stage ${tranche}`, sort_order: tranche - 1,
      tranche, completed_at: null,
    });
  }
  store.rows("payout_accounts").push({ user_id: PARTNER, gateway_account_ref: "acc_273", kyc_status: "verified" });
  store.rows("payment_orders").push({
    id: ORDER, session_id: CLASS, learner_id: MEMBER, payer_user_id: MEMBER, mentor_id: PARTNER,
    gateway_order_id: "order_273t", gateway_payment_id: "pay_273t",
    amount_paise: 60000, platform_fee_paise: 0, mentor_amount_paise: 60000, ...order,
  });
}

const release = (tranche: number) => rpc("release_split_payout", { p_order_id: ORDER, p_tranche: tranche }, ADMIN);
const paidOut = () => store.rows("payouts").filter((p) => p.order_id === ORDER)
  .reduce((s, p) => s + Number(p.amount_paise), 0);
const statusOf = () => store.rows("payment_orders").find((o) => o.id === ORDER)!.status;

beforeEach(() => {
  store = new MockStore(false, true);
  store.rows("profiles").push(
    { id: PARTNER, full_name: "Anita Partner" }, { id: MEMBER, full_name: "Priya Member" },
    { id: ADMIN, full_name: "Finance Staff" },
  );
  store.rows("role_memberships").push(
    { user_id: PARTNER, role: "mentor", status: "active" }, { user_id: MEMBER, role: "learner", status: "active" },
    { user_id: ADMIN, role: "admin", status: "active" },
  );
  store.rows("admin_profiles").push({ user_id: ADMIN, scopes: ["finance"] });
});

describe("273 (1) — a partly refunded order still pays what is owed", () => {
  it("pays stage 2 exactly 30000 after 10000 paid and 20000 refunded, releases, and moves nothing after", async () => {
    arrange({ status: "partially_refunded", refunded_paise: 20000 });
    store.rows("payouts").push({
      id: "p-273-1", mentor_id: PARTNER, session_id: CLASS, order_id: ORDER, amount_paise: 10000,
      tranche: 1, status: "paid", created_at: at(-HOUR),
    });

    const listed = await rpc("admin_releasable_orders", { p_limit: 200 }, ADMIN);
    expect(listed.error).toBeNull();
    expect((listed.data as { order_id: string }[]).map((r) => r.order_id)).toContain(ORDER);

    const two = await release(2);
    expect(two.error).toBeNull();
    expect(two.data).toMatchObject({ amount_paise: 30000, mentor_id: PARTNER });
    expect(paidOut()).toBe(40000);
    expect(statusOf()).toBe("released");

    expect((await release(2)).error).not.toBeNull();
    expect(paidOut()).toBe(40000);
  });

  it("keeps partially_refunded on a non-final stage", async () => {
    arrange({ status: "partially_refunded", refunded_paise: 20000 });
    const one = await release(1);
    expect(one.error).toBeNull();
    expect(one.data).toMatchObject({ amount_paise: 30000 });
    expect(statusOf()).toBe("partially_refunded");
    const two = await release(2);
    expect(two.data).toMatchObject({ amount_paise: 10000 });
    expect(paidOut()).toBe(40000);
    expect(statusOf()).toBe("released");
  });
});

describe("273 (2) — a paid_held order is unchanged", () => {
  it("stage 1 of 60000 pays 30000 and stays held; stage 2 pays the rest", async () => {
    arrange({ status: "paid_held", refunded_paise: 0 });
    expect((await release(1)).data).toMatchObject({ amount_paise: 30000 });
    expect(statusOf()).toBe("paid_held");
    expect((await release(2)).data).toMatchObject({ amount_paise: 30000 });
    expect(statusOf()).toBe("released");
    expect(paidOut()).toBe(60000);
  });
});

describe("273 (3) — an unsigned webhook leaves a durable record", () => {
  it("writes one forensic row under rejected:<id>:<uuid>, no payload, and leaves the id free", async () => {
    const r = await rpc("record_rejected_payment_event",
      { p_external_event_id: "evt_273m", p_event_type: "payment.captured", p_reason: "signature invalid" }, null, true);
    expect(r.error).toBeNull();
    expect(r.data).toMatchObject({ recorded: true, moved_money: false });
    const rows = store.rows("payment_events").filter((e) => String(e.external_event_id).startsWith("rejected:evt_273m:"));
    expect(rows).toHaveLength(1);
    expect(String(rows[0]!.external_event_id)).toMatch(/^rejected:evt_273m:[0-9a-f-]{36}$/);
    expect(rows[0]).toMatchObject({ signature_valid: false, order_id: null, amount_paise: null, payload: {} });
    expect(store.rows("payment_events").some((e) => e.external_event_id === "evt_273m")).toBe(false);
  });
});

describe("273 (4) — a resolution note must say what was checked", () => {
  const id = "33333333-3333-4333-8333-000000027301";

  it("refuses two-, four- and padded-word notes in the mock and in Zod; five words pass", async () => {
    for (const note of ["Looks fine", "checked it all fine", "   ok   ok   ", "ok ... -- !! ??"]) {
      const r = await rpc("resolve_discrepancy", { p_id: id, p_resolution: note }, ADMIN);
      expect(r.error?.message, note).toMatch(/^REASON_REQUIRED/);
      expect(resolveDiscrepancySchema.safeParse({ id, resolution: note }).success, note).toBe(false);
    }
    const good = "Checked the gateway statement; order captured.";
    expect(resolutionWordCount(good)).toBe(6);
    expect((await rpc("resolve_discrepancy", { p_id: id, p_resolution: good }, ADMIN)).error?.message).toMatch(/^NOT_FOUND/);
    expect(resolveDiscrepancySchema.safeParse({ id, resolution: good }).success).toBe(true);
  });
});
