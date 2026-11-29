import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./rpc";
import { MockStore, type Row } from "./store";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  263 — A LEARNER'S REFUND REASON IS OPTIONAL; STAFF STILL SAY WHY
 * ═══════════════════════════════════════════════════════════════════════
 *  "Never block someone getting their money back." The order's own learner
 *  or payer may refund with no reason; a neutral sentence for the reason
 *  code is stored on the refund, the credit note (the line the invoice
 *  page renders) and the audit row. Staff discretion is still justified in
 *  the audit row (rule 6), so an admin's blank reason is refused under
 *  every code.
 *
 *  ⚠️  264 TIGHTENED WHAT A LEARNER MAY ASK FOR, AND THESE CASES WITH IT.
 *      They used to take 20,000 or 5,000 of a 60,000 order under any of the
 *      three codes, on a class that was going ahead — exactly the defect
 *      264 closes. A learner's refund is now the amount the policy computes
 *      for a situation that is TRUE: here, nothing was frozen on the order,
 *      so a withdrawal is the most generous terms (the whole 60,000); the
 *      non-delivery sentence is shown on a class that really was called
 *      off, and the partial-delivery one on a class whose partner left. A
 *      second withdrawal of an order is the same refund, so each reason
 *      variant gets its own order. The reason rules are 263's, unchanged.
 *
 *  ⚠️  THE MOCK, NOT POSTGRES. `pglite/refundReasonAndDocumentNumbers263`
 *      drives the same rules through the real functions as the real roles,
 *      and migration 263's PROOF 2 drives them on apply.
 */

const ADMIN = "00000000-0000-4000-8000-000000263a01";
const MENTOR = "00000000-0000-4000-8000-000000263b01";
const LEARNER = "00000000-0000-4000-8000-000000263c01";
const PARENT = "00000000-0000-4000-8000-000000263c02";
const STRANGER = "00000000-0000-4000-8000-000000263c03";
const SESSION = "11111111-1111-4111-8111-000000000263";
const CANCELLED = "11111111-1111-4111-8111-000000002631";
/** A class whose partner left; a replacement is being sought (130). */
const REPLACED = "11111111-1111-4111-8111-000000002632";
/** Paid by the learner themself, with an invoice. */
const O_SELF = "33333333-3333-4333-8333-000000000263";
/** The learner's seat, paid by a parent. */
const O_PARENT = "33333333-3333-4333-8333-000000002632";
/** On a class the partner cancelled — refunded by the keyed sweep. */
const O_CANCELLED = "33333333-3333-4333-8333-000000002633";
/** On the class being covered by a replacement. */
const O_REPLACED = "33333333-3333-4333-8333-000000002634";
/** Three more of the learner's own orders, one per reason variant. */
const O_EMPTY = "33333333-3333-4333-8333-000000002635";
const O_SPACES = "33333333-3333-4333-8333-000000002636";
const O_SHORT = "33333333-3333-4333-8333-000000002637";
const O_TYPED = "33333333-3333-4333-8333-000000002638";
const PAID = 60000;

const WITHDRAWN = "Withdrawn from the class";
const NOT_AHEAD = "Refund requested: the class did not go ahead as booked";
const PART_MISSING = "Refund requested: part of the class was not delivered";

let store: MockStore;

const rpc = (name: string, params: Record<string, unknown>, uid: string | null) =>
  callRpc(store, name, params, uid);

const refund = (uid: string | null, orderId: string, amount: number, reason: unknown, code: string | null) =>
  rpc("request_refund", { p_order_id: orderId, p_amount_paise: amount, p_reason: reason, p_reason_code: code }, uid);

const refundsOf = (orderId: string) => store.rows("refunds").filter((r) => r.order_id === orderId);

beforeEach(async () => {
  store = new MockStore(false, true);
  const push = (table: string, rows: Row[]) => store.rows(table).push(...rows);

  push("profiles", [
    { id: ADMIN, full_name: "Staff Admin", email: "admin@staff.local", is_internal: true },
    { id: MENTOR, full_name: "Anita Qualifier" },
    { id: LEARNER, full_name: "Ravi Learner" },
    { id: PARENT, full_name: "Ravi's Parent" },
    { id: STRANGER, full_name: "Passer By" },
  ]);
  push("role_memberships", [
    { user_id: ADMIN, role: "admin", status: "active" },
    { user_id: MENTOR, role: "mentor", status: "active" },
    { user_id: LEARNER, role: "learner", status: "active" },
    { user_id: STRANGER, role: "learner", status: "active" },
  ]);
  const ahead = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
  push("sessions", [
    { id: SESSION, mentor_id: MENTOR, title: "BPSC intensive", status: "scheduled",
      vertical_key: "bpsc", price_paise: PAID, timezone: "Asia/Kolkata", capacity: 10,
      scheduled_at: ahead(10) },
    { id: CANCELLED, mentor_id: MENTOR, title: "Called off", status: "cancelled",
      vertical_key: "bpsc", price_paise: PAID, timezone: "Asia/Kolkata", capacity: 10,
      scheduled_at: ahead(3), cancelled_by: MENTOR },
    { id: REPLACED, mentor_id: MENTOR, title: "Being covered", status: "scheduled",
      vertical_key: "bpsc", price_paise: PAID, timezone: "Asia/Kolkata", capacity: 10,
      scheduled_at: ahead(5) },
  ]);
  push("session_replacements", [
    { id: "rep-263", session_id: REPLACED, original_mentor_id: MENTOR, status: "seeking",
      expires_at: ahead(2), reason: "the partner had to step away" },
  ]);
  const order = (id: string, session: string, payer: string): Row => ({
    id, session_id: session, learner_id: LEARNER, payer_user_id: payer, mentor_id: MENTOR,
    gateway_order_id: `gw_${id.slice(-4)}`, gateway: "mock", amount_paise: PAID,
    platform_fee_paise: 0, mentor_amount_paise: PAID, status: "paid_held", refunded_paise: 0,
  });
  push("payment_orders", [
    order(O_SELF, SESSION, LEARNER),
    order(O_PARENT, SESSION + "-p", PARENT),
    order(O_CANCELLED, CANCELLED, LEARNER),
    order(O_REPLACED, REPLACED, LEARNER),
    order(O_EMPTY, SESSION, LEARNER),
    order(O_SPACES, SESSION, LEARNER),
    order(O_SHORT, SESSION, LEARNER),
    order(O_TYPED, SESSION, LEARNER),
  ]);
  push("tax_rates", [
    { id: "r263", kind: "gst", code: "999293", label: "GST", rate_bps: 1800,
      threshold_paise: null, effective_from: "2020-04-01", effective_to: null },
  ]);
  push("tax_identity", [{ id: true, gstin: null }]);

  // Every order is invoiced, so every refund also writes a credit note.
  for (const id of [O_SELF, O_PARENT, O_CANCELLED, O_REPLACED, O_EMPTY, O_SPACES, O_SHORT, O_TYPED]) {
    const issued = await rpc("issue_invoice", { p_order_id: id }, null);
    expect(issued.error).toBeNull();
  }
});

describe("263 — the order's own learner or payer may leave without explaining", () => {
  it("no reason: succeeds, and the refund, credit note and audit row all carry the neutral sentence", async () => {
    const r = await refund(LEARNER, O_SELF, PAID, null, "policy_withdrawal");
    expect(r.error).toBeNull();
    const data = r.data as { refund_id: string; credit_note: string; reason: string; amount_paise: number };
    expect(data.reason).toBe(WITHDRAWN);
    expect(data.amount_paise).toBe(PAID);

    const row = store.rows("refunds").find((x) => x.id === data.refund_id)!;
    expect(row.reason).toBe(WITHDRAWN);
    expect(row.amount_paise).toBe(PAID);
    expect(row.reason_code).toBe("policy_withdrawal");

    // The line the invoice page renders under "Credit notes against this invoice".
    const note = store.rows("credit_notes").find((n) => n.refund_id === data.refund_id)!;
    expect(note.reason).toBe(WITHDRAWN);
    expect(note.note_number).toBe(data.credit_note);
    expect(String(note.note_number)).toMatch(/^CN\/\d{4}\/\d{7}$/);

    const audit = store.rows("audit_log").find(
      (a) => a.action === "refund.queued" && (a.metadata as { refund_id?: string })?.refund_id === data.refund_id,
    );
    expect(audit?.reason).toBe(WITHDRAWN);
  });

  it("treats empty, whitespace-only and too-short reasons as no reason", async () => {
    for (const [order, given] of [[O_EMPTY, ""], [O_SPACES, "   "], [O_SHORT, "no"]] as const) {
      const r = await refund(LEARNER, order, PAID, given, "policy_withdrawal");
      expect(r.error, JSON.stringify(given)).toBeNull();
      expect((r.data as { reason: string }).reason, JSON.stringify(given)).toBe(WITHDRAWN);
    }
  });

  it("stores a reason that was given, as given", async () => {
    const r = await refund(LEARNER, O_TYPED, PAID, "The date no longer works for me", "policy_withdrawal");
    expect(r.error).toBeNull();
    const id = (r.data as { refund_id: string }).refund_id;
    expect(store.rows("refunds").find((x) => x.id === id)!.reason).toBe("The date no longer works for me");
    expect(store.rows("credit_notes").find((n) => n.refund_id === id)!.reason).toBe("The date no longer works for me");
  });

  it("derives the sentence from the reason code the policy computed, for what really happened", async () => {
    const a = await refund(LEARNER, O_CANCELLED, PAID, null, "non_delivery");
    const b = await refund(LEARNER, O_REPLACED, PAID, null, "partial_delivery");
    expect(a.error).toBeNull();
    expect(b.error).toBeNull();
    expect((a.data as { reason: string }).reason).toBe(NOT_AHEAD);
    expect((b.data as { reason: string }).reason).toBe(PART_MISSING);
  });

  it("lets the PAYER leave without explaining too, and still pays the payer", async () => {
    const r = await refund(PARENT, O_PARENT, PAID, undefined, "policy_withdrawal");
    expect(r.error).toBeNull();
    const row = refundsOf(O_PARENT)[0]!;
    expect(row.reason).toBe(WITHDRAWN);
    expect(row.payee_user_id).toBe(PARENT);
  });

  it("still refuses a stranger, reason or not", async () => {
    const r = await refund(STRANGER, O_SELF, 5000, null, "policy_withdrawal");
    expect(r.error?.message).toBe("FORBIDDEN");
    expect(refundsOf(O_SELF)).toHaveLength(0);
  });

  it("264: refuses a learner who names no code — that would be staff discretion, reason or not", async () => {
    for (const reason of [null, "Please refund me"]) {
      const r = await refund(LEARNER, O_SELF, 5000, reason, null);
      expect(r.error?.message, String(reason)).toMatch(/^FORBIDDEN/);
    }
    expect(refundsOf(O_SELF)).toHaveLength(0);
  });
});

describe("263 — staff must still say why (rule 6)", () => {
  it("refuses an admin's blank reason under EVERY code, the learner codes included", async () => {
    for (const code of [null, "admin_discretion", "policy_withdrawal", "non_delivery", "partial_delivery", "chargeback"]) {
      for (const given of [null, "", "   ", "ok"]) {
        const r = await refund(ADMIN, O_SELF, 5000, given, code);
        expect(r.error?.message, `${code} ${JSON.stringify(given)}`).toContain("REASON_REQUIRED");
      }
    }
    expect(refundsOf(O_SELF)).toHaveLength(0);
    expect(store.rows("credit_notes").filter((n) => n.refund_id)).toHaveLength(0);
  });

  it("accepts the same admin with a reason, so the refusals above were the reason", async () => {
    const r = await refund(ADMIN, O_SELF, 5000, "Goodwill after a complaint about the room", null);
    expect(r.error).toBeNull();
    const row = refundsOf(O_SELF)[0]!;
    expect(row.reason).toBe("Goodwill after a complaint about the room");
    expect(row.reason_code).toBe("admin_discretion");
  });

  it("gives a call with no user nothing either", async () => {
    // The mock refuses an anonymous caller outright; Postgres lets the
    // service role through and then refuses the blank reason. Either way,
    // no reasonless refund is written.
    const r = await refund(null, O_SELF, 5000, null, "policy_withdrawal");
    expect(r.error).not.toBeNull();
    expect(refundsOf(O_SELF)).toHaveLength(0);
  });
});

describe("263/264 — amounts and idempotency", () => {
  it("the same external key twice is ONE refund", async () => {
    const first = await rpc("auto_refund_session", { p_session_id: CANCELLED }, null);
    const second = await rpc("auto_refund_session", { p_session_id: CANCELLED }, null);
    expect(first.error).toBeNull();
    expect(second.error).toBeNull();
    expect((first.data as { refunded: number }).refunded).toBe(1);
    expect((second.data as { refunded: number }).refunded).toBe(0);

    const keyed = refundsOf(O_CANCELLED);
    expect(keyed).toHaveLength(1);
    expect(keyed[0]!.intent_key).toBe(`non_delivery:${CANCELLED}`);
    expect(keyed[0]!.amount_paise).toBe(PAID);
    expect(store.rows("credit_notes").filter((n) => n.refund_id === keyed[0]!.id)).toHaveLength(1);
  });

  it("264: a reasonless refund is the policy's amount, and asking again is the SAME refund", async () => {
    const full = await refund(LEARNER, O_SELF, PAID, null, "policy_withdrawal");
    expect(full.error).toBeNull();
    expect((full.data as { amount_paise: number }).amount_paise).toBe(PAID);

    // A second click: the same refund, not a second one and not an error.
    const again = await refund(LEARNER, O_SELF, PAID, null, "policy_withdrawal");
    expect(again.error).toBeNull();
    expect(again.data).toMatchObject({ duplicate: true, refund_id: (full.data as { refund_id: string }).refund_id });
    expect(refundsOf(O_SELF)).toHaveLength(1);

    // Only the signed webhook moves money.
    expect(store.rows("payment_orders").find((o) => o.id === O_SELF)!.refunded_paise).toBe(0);
  });

  it("splits a credit note exactly in integer paise (no tax while the switch is off)", async () => {
    const r = await refund(ADMIN, O_SELF, 20000, "Goodwill after a complaint about the room", null);
    const note = store.rows("credit_notes").find((n) => n.refund_id === (r.data as { refund_id: string }).refund_id)!;
    expect(Number(note.taxable_value_paise) + Number(note.tax_amount_paise ?? 0)).toBe(20000);
    expect(Number.isInteger(note.taxable_value_paise)).toBe(true);
  });
});
