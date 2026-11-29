import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callRpc } from "./rpc";
import { MockStore, type Row } from "./store";
import { LEARNER_REFUND_DEFAULT_REASON } from "./documents";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  264 — THE MOCK'S COPY OF FOUR MONEY RULES THAT LIVE IN POSTGRES
 * ═══════════════════════════════════════════════════════════════════════
 *  1. GST only while `enableTaxOnInvoices` (and every ancestor) is on for
 *     everybody; a credit note follows its invoice.
 *  2. The financial year is read on the Indian calendar: 00:30 IST on
 *     1 April is the new year, though it is still 31 March in UTC.
 *  3. A learner or payer is quoted and paid only for a situation that is
 *     TRUE, at the amount the policy computes; any other amount or code is
 *     refused. Staff keep their discretion, with a reason.
 *  4. The quote subtracts refunds already pending or paid, and the
 *     learner's refund is keyed, so a second submit is the same refund.
 *  5. Withdrawing gives up the seat, whatever comes back — ₹0 included.
 *
 *  ⚠️  THE MOCK, NOT POSTGRES. `pglite/refundPolicyAndTax264.test.ts` drives
 *      the same rules through the real functions as the real roles, and
 *      migration 264's PROOFS 1–3 drive them on apply. The last block pins
 *      the mock's sentences to the SQL's text.
 */

const ADMIN = "00000000-0000-4000-8000-000000264a01";
const P1 = "00000000-0000-4000-8000-000000264b01";
const P2 = "00000000-0000-4000-8000-000000264b02";
const P3 = "00000000-0000-4000-8000-000000264b03";
const P4 = "00000000-0000-4000-8000-000000264b04";
const P5 = "00000000-0000-4000-8000-000000264b05";
const LEARNER = "00000000-0000-4000-8000-000000264c01";
const LEARNER2 = "00000000-0000-4000-8000-000000264c02";
const STRANGER = "00000000-0000-4000-8000-000000264c03";

const S_PART = "11111111-1111-4111-8111-000000264001";
const S_ZERO = "11111111-1111-4111-8111-000000264002";
const S_DONE = "11111111-1111-4111-8111-000000264003";
const S_MOVED = "11111111-1111-4111-8111-000000264004";
const S_CANCELLED = "11111111-1111-4111-8111-000000264005";

const O_PART = "33333333-3333-4333-8333-000000264001";
const O_LIFT = "33333333-3333-4333-8333-000000264002";
const O_ZERO = "33333333-3333-4333-8333-000000264003";
const O_DONE = "33333333-3333-4333-8333-000000264004";
const O_MOVED = "33333333-3333-4333-8333-000000264005";
const O_CANCELLED = "33333333-3333-4333-8333-000000264006";
const O_NOCLASS = "33333333-3333-4333-8333-000000264007";

const AMOUNT = 100000;
/** Standard at 72 hours is the 48–168 band: refund_bps_mid = 5000. */
const PART_DUE = 50000;
const HOUR = 3_600_000;
const at = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();

let store: MockStore;

const rpc = (name: string, params: Record<string, unknown>, uid: string | null = null) =>
  callRpc(store, name, params, uid);
const quote = (uid: string | null, order: string, situation: string) =>
  rpc("compute_refund", { p_order_id: order, p_situation: situation }, uid);
const forSituation = (uid: string | null, order: string, situation: string, reason: string | null = null) =>
  rpc("request_refund_for_situation", { p_order_id: order, p_situation: situation, p_reason: reason }, uid);
const requestRefund = (uid: string | null, order: string, amount: number, reason: string | null, code: string | null) =>
  rpc("request_refund", { p_order_id: order, p_amount_paise: amount, p_reason: reason, p_reason_code: code }, uid);

const refundsOf = (order: string) => store.rows("refunds").filter((r) => r.order_id === order);
const seat = (session: string, user: string) =>
  store.rows("session_participants").find((p) => p.session_id === session && p.user_id === user)?.seat_status;

function setFlag(key: string, rollout: "all" | "none", parent: string | null = null): void {
  const rows = store.rows("feature_flags");
  const existing = rows.find((f) => f.key === key);
  const patch = { enabled: rollout === "all", rollout, parent_key: parent };
  if (existing) { Object.assign(existing, patch); return; }
  rows.push({
    key, description: `test: ${key}`, label: key, category: "money", risk_level: "high",
    lifecycle: "beta", is_guardrail: false, is_connected: true,
    learner_enabled: null, mentor_enabled: null, anonymous_enabled: null, ...patch,
  } satisfies Row);
}

beforeEach(() => {
  store = new MockStore(false, true);
  const push = (table: string, rows: Row[]) => store.rows(table).push(...rows);

  push("profiles", [
    { id: ADMIN, full_name: "Staff Admin", email: "admin@staff.local", is_internal: true },
    ...[P1, P2, P3, P4, P5].map((id, i) => ({ id, full_name: `Partner ${i + 1}` })),
    { id: LEARNER, full_name: "Ravi Learner" },
    { id: LEARNER2, full_name: "Priya Learner" },
    { id: STRANGER, full_name: "Passer By" },
  ]);
  push("role_memberships", [
    { user_id: ADMIN, role: "admin", status: "active" },
    ...[P1, P2, P3, P4, P5].map((id) => ({ user_id: id, role: "mentor", status: "active" })),
    { user_id: LEARNER, role: "learner", status: "active" },
    { user_id: LEARNER2, role: "learner", status: "active" },
    { user_id: STRANGER, role: "learner", status: "active" },
  ]);
  push("admin_profiles", [{ user_id: ADMIN, granted_by: ADMIN, scopes: ["finance"] }]);

  const session = (id: string, mentor: string, status: string, hours: number): Row => ({
    id, mentor_id: mentor, title: `264 ${id.slice(-3)}`, status, vertical_key: "bpsc",
    price_paise: AMOUNT, timezone: "Asia/Kolkata", capacity: 10, scheduled_at: at(hours),
  });
  push("sessions", [
    session(S_PART, P1, "scheduled", 72),
    session(S_ZERO, P2, "scheduled", 72),
    { ...session(S_DONE, P3, "completed", -3), completed_at: at(-2) },
    session(S_MOVED, P4, "scheduled", 240),
    { ...session(S_CANCELLED, P5, "cancelled", 120), cancelled_by: P5, cancelled_at: at(0) },
  ]);
  push("session_participants", [
    { session_id: S_PART, user_id: LEARNER, seat_status: "confirmed", attended: false },
    { session_id: S_PART, user_id: LEARNER2, seat_status: "confirmed", attended: false },
    { session_id: S_ZERO, user_id: LEARNER, seat_status: "confirmed", attended: false },
    { session_id: S_DONE, user_id: LEARNER, seat_status: "confirmed", attended: true },
    { session_id: S_MOVED, user_id: LEARNER, seat_status: "confirmed", attended: false },
    { session_id: S_CANCELLED, user_id: LEARNER, seat_status: "released", attended: false },
  ]);
  push("session_schedule_changes", [
    { id: "chg-264", session_id: S_MOVED, changed_by: P4, kind: "reschedule",
      old_starts_at: at(72), new_starts_at: at(240), reason: "moved after booking",
      notice_hours: 72, late: false, created_at: at(0) },
  ]);

  const order = (id: string, sessionId: string | null, learner: string, mentor: string, amount = AMOUNT): Row => ({
    id, session_id: sessionId, learner_id: learner, payer_user_id: learner, mentor_id: mentor,
    gateway_order_id: `gw_${id.slice(-4)}`, gateway: "mock", amount_paise: amount,
    platform_fee_paise: 0, mentor_amount_paise: amount, status: "paid_held", refunded_paise: 0,
    paid_at: at(-1), created_at: at(-1),
  });
  push("payment_orders", [
    order(O_PART, S_PART, LEARNER, P1), order(O_LIFT, S_PART, LEARNER2, P1),
    order(O_ZERO, S_ZERO, LEARNER, P2), order(O_DONE, S_DONE, LEARNER, P3),
    order(O_MOVED, S_MOVED, LEARNER, P4), order(O_CANCELLED, S_CANCELLED, LEARNER, P5),
    order(O_NOCLASS, null, LEARNER, P1, 99900),
  ]);

  push("refund_policies", [
    { id: "pol-flex", tier: "flexible", label: "Flexible", description: "", far_hours: 168, near_hours: 48,
      refund_bps_far: 10000, refund_bps_mid: 10000, refund_bps_near: 5000, refund_bps_no_show: 0,
      non_delivery_bps: 10000, version: 1, effective_from: "2026-04-01", effective_to: null },
    { id: "pol-std", tier: "standard", label: "Standard", description: "", far_hours: 168, near_hours: 48,
      refund_bps_far: 10000, refund_bps_mid: 5000, refund_bps_near: 0, refund_bps_no_show: 0,
      non_delivery_bps: 10000, version: 1, effective_from: "2026-04-01", effective_to: null },
    { id: "pol-strict", tier: "strict", label: "Strict", description: "", far_hours: 168, near_hours: 48,
      refund_bps_far: 5000, refund_bps_mid: 0, refund_bps_near: 0, refund_bps_no_show: 0,
      non_delivery_bps: 10000, version: 1, effective_from: "2026-04-01", effective_to: null },
  ]);
  const frozen = (orderId: string, tier: string, policy: string): Row =>
    ({ order_id: orderId, tier, policy_id: policy, acknowledged_at: at(-1), created_at: at(-1) });
  push("order_refund_policy", [
    frozen(O_PART, "standard", "pol-std"), frozen(O_LIFT, "standard", "pol-std"),
    frozen(O_ZERO, "strict", "pol-strict"), frozen(O_DONE, "standard", "pol-std"),
    frozen(O_MOVED, "standard", "pol-std"), frozen(O_CANCELLED, "standard", "pol-std"),
  ]);

  push("tax_rates", [
    { id: "r264", kind: "gst", code: "999293", label: "GST", rate_bps: 1800,
      threshold_paise: null, effective_from: "2020-04-01", effective_to: null },
  ]);
  push("tax_identity", [{ id: true, gstin: "29AAAAA0000A1Z5" }]);

  // Refund tiers on, as the tier arithmetic below expects.
  setFlag("enableRefundPolicies", "all");
});

afterEach(() => { vi.useRealTimers(); });

describe("264 — GST only while the switch is on", () => {
  it("OFF (no flag row at all): the invoice has no rate, tax, SAC or GSTIN, and its credit note reverses none", async () => {
    const issued = await rpc("issue_invoice", { p_order_id: O_NOCLASS });
    expect(issued.error).toBeNull();
    expect(issued.data).toMatchObject({ created: true, tax_applied: false, tax_rate_bps: null, tax_amount_paise: null });
    const invoice = store.rows("invoices").find((i) => i.order_id === O_NOCLASS)!;
    expect(invoice).toMatchObject({
      amount_paise: 99900, taxable_value_paise: 99900,
      tax_rate_bps: null, tax_amount_paise: null, sac_code: null, gstin: null,
    });

    const r = await requestRefund(ADMIN, O_NOCLASS, 10000, "Goodwill after a complaint about the room", null);
    expect(r.error).toBeNull();
    expect((r.data as { tax_reversed_paise: number }).tax_reversed_paise).toBe(0);
    const note = store.rows("credit_notes").find((n) => n.refund_id === (r.data as { refund_id: string }).refund_id)!;
    expect(note).toMatchObject({ amount_paise: 10000, taxable_value_paise: 10000, tax_rate_bps: null, tax_amount_paise: null });
  });

  it("ON: an exact integer-paise split at the rate in force, and the same for its credit note", async () => {
    setFlag("enableInvoices", "all");
    setFlag("enableTaxOnInvoices", "all", "enableInvoices");
    const issued = await rpc("issue_invoice", { p_order_id: O_NOCLASS });
    expect((issued.data as { tax_applied: boolean }).tax_applied).toBe(true);
    const invoice = store.rows("invoices").find((i) => i.order_id === O_NOCLASS)!;
    expect(invoice.tax_rate_bps).toBe(1800);
    expect(invoice.taxable_value_paise).toBe(Math.floor((99900 * 10000) / 11800));   // 84661
    expect(invoice.tax_amount_paise).toBe(99900 - 84661);
    expect(invoice.sac_code).toBe("999293");
    expect(invoice.gstin).toBe("29AAAAA0000A1Z5");

    const r = await requestRefund(ADMIN, O_NOCLASS, 20000, "Goodwill after a complaint about the room", null);
    const note = store.rows("credit_notes").find((n) => n.refund_id === (r.data as { refund_id: string }).refund_id)!;
    expect(note.tax_rate_bps).toBe(1800);
    expect(note.taxable_value_paise).toBe(Math.floor((20000 * 10000) / 11800));      // 16949
    expect(Number(note.taxable_value_paise) + Number(note.tax_amount_paise)).toBe(20000);
  });

  it("a parent switched off turns GST off, whatever the child's own row says", async () => {
    setFlag("enableInvoices", "none");
    setFlag("enableTaxOnInvoices", "all", "enableInvoices");
    await rpc("issue_invoice", { p_order_id: O_NOCLASS });
    expect(store.rows("invoices").find((i) => i.order_id === O_NOCLASS)!.tax_rate_bps).toBeNull();
  });

  it("an issued invoice is not re-taxed when the switch moves", async () => {
    await rpc("issue_invoice", { p_order_id: O_NOCLASS });
    setFlag("enableInvoices", "all");
    setFlag("enableTaxOnInvoices", "all", "enableInvoices");
    const again = await rpc("issue_invoice", { p_order_id: O_NOCLASS });
    expect((again.data as { created: boolean }).created).toBe(false);
    expect(store.rows("invoices").find((i) => i.order_id === O_NOCLASS)!.tax_rate_bps).toBeNull();
  });
});

describe("264 — the financial year is read on the Indian calendar", () => {
  it("00:30 IST on 1 April is the new year, though it is still 31 March in UTC", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-03-31T19:00:00Z"));
    await rpc("issue_invoice", { p_order_id: O_NOCLASS });
    const invoice = store.rows("invoices").find((i) => i.order_id === O_NOCLASS)!;
    expect(invoice.financial_year).toBe("2027-28");
    expect(invoice.invoice_number).toBe("IN/2728/0000001");
  });

  it("23:59:59 IST on 31 March is still the old year", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-03-31T18:29:59Z"));
    await rpc("issue_invoice", { p_order_id: O_NOCLASS });
    expect(store.rows("invoices").find((i) => i.order_id === O_NOCLASS)!.financial_year).toBe("2026-27");
  });
});

describe("264 — a learner cannot name what did not happen, an amount, or a staff code", () => {
  it("refuses every non-delivery, partial and postponement claim on a class that is going ahead, at both doors", async () => {
    for (const situation of ["mentor_cancelled", "pool_not_filled", "mentor_no_show", "not_held",
                             "platform_cancelled", "partial_delivery", "schedule_postponed"]) {
      expect((await quote(LEARNER, O_PART, situation)).error?.message, situation).toMatch(/^CONFLICT/);
      expect((await forSituation(LEARNER, O_PART, situation)).error?.message, situation).toMatch(/^CONFLICT/);
    }
    expect(refundsOf(O_PART)).toHaveLength(0);
    expect(seat(S_PART, LEARNER)).toBe("confirmed");
  });

  it("still quotes a partner's hypothetical 'if I cancel' — no money moves through a quote", async () => {
    const q = await quote(P1, O_PART, "mentor_cancelled");
    expect(q.error).toBeNull();
    expect((q.data as { refund_paise: number }).refund_paise).toBe(AMOUNT);
  });

  it("refuses a no-show claim from a learner who was there", async () => {
    expect((await quote(LEARNER, O_DONE, "learner_no_show")).error?.message).toMatch(/you were at this class/);
  });

  it("closes the old door: no staff code, no chosen amount, no wrong situation", async () => {
    expect((await requestRefund(LEARNER, O_PART, AMOUNT, null, "non_delivery")).error?.message).toMatch(/^CONFLICT/);
    for (const code of [null, "admin_discretion", "chargeback", "mentor_goodwill", "institution_discretion"]) {
      const r = await requestRefund(LEARNER, O_PART, 1000, "I would like my money back please", code);
      expect(r.error?.message, String(code)).toMatch(/^FORBIDDEN/);
    }
    for (const amount of [AMOUNT, PART_DUE - 1, PART_DUE + 1, 1]) {
      const r = await requestRefund(LEARNER, O_PART, amount, null, "policy_withdrawal");
      expect(r.error?.message, String(amount)).toMatch(/^CONFLICT: a learner's refund is set by the policy/);
    }
    expect(refundsOf(O_PART)).toHaveLength(0);
  });

  it("refuses 'withdraw after a reschedule' on a class never moved, and leaves the seat alone", async () => {
    const r = await rpc("respond_to_schedule_change", { p_session_id: S_PART, p_response: "withdrawn" }, LEARNER);
    expect(r.error?.message).toMatch(/this class has not been moved since you booked it/);
    expect(seat(S_PART, LEARNER)).toBe("confirmed");
    expect(refundsOf(O_PART)).toHaveLength(0);
  });

  it("refuses a stranger at every door", async () => {
    expect((await forSituation(STRANGER, O_PART, "learner_withdrawal")).error?.message).toMatch(/^FORBIDDEN/);
    expect((await requestRefund(STRANGER, O_PART, PART_DUE, null, "policy_withdrawal")).error?.message).toMatch(/^FORBIDDEN/);
  });

  it("refuses a request with no caller at all", async () => {
    expect((await forSituation(null, O_PART, "learner_withdrawal")).error?.message).toMatch(/^FORBIDDEN/);
  });
});

describe("264 — the policy's amount, once, and the seat goes with it", () => {
  it("pays the tier's figure and releases the seat; a second submit by either door is the same refund", async () => {
    const q = await quote(LEARNER, O_PART, "learner_withdrawal");
    expect(q.data).toMatchObject({ refund_paise: PART_DUE, tier_consulted: true });

    const first = await forSituation(LEARNER, O_PART, "learner_withdrawal");
    expect(first.error).toBeNull();
    expect(first.data).toMatchObject({
      amount_paise: PART_DUE, reason_code: "policy_withdrawal", reason: "Withdrawn from the class",
      seat_released: true, duplicate: false,
    });
    expect(seat(S_PART, LEARNER)).toBe("released");

    const id = (first.data as { refund_id: string }).refund_id;
    expect((await forSituation(LEARNER, O_PART, "learner_withdrawal", "a second click")).data)
      .toMatchObject({ duplicate: true, refund_id: id });
    expect((await requestRefund(LEARNER, O_PART, PART_DUE, null, "policy_withdrawal")).data)
      .toMatchObject({ duplicate: true, refund_id: id });

    expect(refundsOf(O_PART)).toHaveLength(1);
    expect(refundsOf(O_PART)[0]).toMatchObject({
      amount_paise: PART_DUE, intent_key: "learner:policy_withdrawal:1",
      requested_by: LEARNER, payee_user_id: LEARNER, status: "pending",
    });

    // The quote now subtracts the pending refund.
    expect((await quote(LEARNER, O_PART, "learner_withdrawal")).data)
      .toMatchObject({ refund_paise: 0, already_refunded_paise: PART_DUE });

    expect(store.rows("audit_log").filter((a) => a.action === "refund.requested_for_situation"
      && a.entity_id === O_PART)).toHaveLength(1);
  });

  it("a failed refund opens a second attempt under a new key, and only then", async () => {
    const first = await forSituation(LEARNER, O_PART, "learner_withdrawal");
    const row = store.rows("refunds").find((r) => r.id === (first.data as { refund_id: string }).refund_id)!;
    row.status = "failed";   // the gateway gave up for good (138: exhausted)
    const second = await forSituation(LEARNER, O_PART, "learner_withdrawal");
    expect(second.data).toMatchObject({ duplicate: false, amount_paise: PART_DUE });
    expect(store.rows("refunds").find((r) => r.id === (second.data as { refund_id: string }).refund_id)!.intent_key)
      .toBe("learner:policy_withdrawal:2");
  });

  it("with refund tiers off, pays the most generous terms — and the old door must ask for exactly that", async () => {
    setFlag("enableRefundPolicies", "none");
    expect((await requestRefund(LEARNER2, O_LIFT, PART_DUE, null, "policy_withdrawal")).error?.message).toMatch(/^CONFLICT/);
    const lifted = await forSituation(LEARNER2, O_LIFT, "learner_withdrawal");
    expect(lifted.data).toMatchObject({ amount_paise: AMOUNT, basis: "this withdrawal is refunded in full" });
  });

  it("₹0 back still gives up the seat, writes no refund, and saying it twice says so", async () => {
    expect((await quote(LEARNER, O_ZERO, "learner_withdrawal")).data).toMatchObject({ refund_paise: 0 });
    const r = await forSituation(LEARNER, O_ZERO, "learner_withdrawal");
    expect(r.error).toBeNull();
    expect(r.data).toMatchObject({ refund_id: null, amount_paise: 0, seat_released: true });
    expect(refundsOf(O_ZERO)).toHaveLength(0);
    expect(seat(S_ZERO, LEARNER)).toBe("released");
    expect((await forSituation(LEARNER, O_ZERO, "learner_withdrawal")).data)
      .toMatchObject({ already_withdrawn: true, amount_paise: 0 });
  });

  it("a class that ran has nothing to refund and no seat to give up — a clear refusal", async () => {
    const r = await forSituation(LEARNER, O_DONE, "learner_withdrawal");
    expect(r.error?.message).toMatch(/^CONFLICT: no refund is due, and there is no seat to give up/);
    expect(seat(S_DONE, LEARNER)).toBe("confirmed");
  });

  it("a real postponement is refunded in full once", async () => {
    expect((await quote(LEARNER, O_MOVED, "schedule_postponed")).data)
      .toMatchObject({ refund_paise: AMOUNT, reason_code: "non_delivery" });
    const r = await rpc("respond_to_schedule_change", { p_session_id: S_MOVED, p_response: "withdrawn" }, LEARNER);
    expect(r.error).toBeNull();
    expect((r.data as { refund_paise: number }).refund_paise).toBe(AMOUNT);
    expect((await quote(LEARNER, O_MOVED, "schedule_postponed")).data).toMatchObject({ refund_paise: 0 });
  });

  it("a real cancellation is refunded in full once, whoever asks first — and a withdrawal from it is the same thing", async () => {
    const r = await forSituation(LEARNER, O_CANCELLED, "mentor_cancelled");
    expect(r.data).toMatchObject({
      amount_paise: AMOUNT, reason_code: "non_delivery",
      reason: "Refund requested: the class did not go ahead as booked",
    });
    await rpc("auto_refund_session", { p_session_id: S_CANCELLED });
    expect(refundsOf(O_CANCELLED).reduce((s, x) => s + Number(x.amount_paise), 0)).toBe(AMOUNT);
    expect((await forSituation(LEARNER, O_CANCELLED, "learner_withdrawal")).data).toMatchObject({ duplicate: true });
  });

  it("a withdrawal, then a cancellation: the sweep pays what is left, never more", async () => {
    await forSituation(LEARNER, O_PART, "learner_withdrawal");
    const s = store.rows("sessions").find((x) => x.id === S_PART)!;
    s.status = "cancelled";
    s.cancelled_by = P1;
    await rpc("auto_refund_session", { p_session_id: S_PART });
    expect(refundsOf(O_PART).reduce((t, x) => t + Number(x.amount_paise), 0)).toBe(AMOUNT);
    expect((await forSituation(LEARNER, O_PART, "mentor_cancelled")).error?.message).toMatch(/^CONFLICT: no refund is due/);
  });

  it("staff keep their discretion, with a reason", async () => {
    expect((await requestRefund(ADMIN, O_DONE, 5000, " ", null)).error?.message).toContain("REASON_REQUIRED");
    const ok = await requestRefund(ADMIN, O_DONE, 5000, "Goodwill after a complaint about the room", null);
    expect(ok.error).toBeNull();
    expect(refundsOf(O_DONE)[0]).toMatchObject({ reason_code: "admin_discretion", requested_by: ADMIN, amount_paise: 5000 });
  });

  it("moves no money before the signed webhook", async () => {
    await forSituation(LEARNER, O_PART, "learner_withdrawal");
    await forSituation(LEARNER, O_CANCELLED, "mentor_cancelled");
    for (const id of [O_PART, O_CANCELLED]) {
      const o = store.rows("payment_orders").find((x) => x.id === id)!;
      expect(o).toMatchObject({ refunded_paise: 0, status: "paid_held" });
    }
  });
});

describe("264 — the mock's words are the SQL's words", () => {
  const MIGRATIONS = join(process.cwd(), "supabase", "migrations");
  const m264 = (() => {
    const file = readdirSync(MIGRATIONS).find((f) => f.startsWith("264_"));
    if (!file) throw new Error("migration 264 is missing");
    return readFileSync(join(MIGRATIONS, file), "utf8");
  })();
  const body = (name: string) => {
    const start = m264.indexOf(`function public.${name}(`);
    if (start < 0) throw new Error(`264 does not define ${name}`);
    const open = m264.indexOf("$$", start);
    return m264.slice(open + 2, m264.indexOf("$$", open + 2));
  };

  it("the learner's default reasons are 263's three sentences, unchanged", () => {
    const sql = new Map([...body("request_refund_for_situation").matchAll(/when '([a-z_]+)'\s+then '([^']+)'/g)]
      .map((m): [string, string] => [m[1]!, m[2]!]));
    expect(sql).toEqual(new Map(LEARNER_REFUND_DEFAULT_REASON));
  });

  it("the tiers-off lift says what the app's quoteRefund says", () => {
    const app = readFileSync(join(process.cwd(), "src", "lib", "payments", "refundPolicy.ts"), "utf8");
    expect(body("learner_refund_quote")).toContain("'this withdrawal is refunded in full'");
    expect(app).toContain('"this withdrawal is refunded in full"');
  });

  it("the intent key is learner:<code>:<attempt>", () => {
    expect(body("learner_refund_key")).toContain("'learner:' || p_code || ':'");
  });
});
