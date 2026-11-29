/**
 * ═══════════════════════════════════════════════════════════════════════
 *  263 ON REAL POSTGRES, AS THE ROLES THAT ACTUALLY CALL IT
 * ═══════════════════════════════════════════════════════════════════════
 *  Migration 263's own proofs run as the migration owner. These run each
 *  call as its real caller, one transaction per statement as the bridge
 *  does per request:
 *
 *    service_role   issues the invoice (the webhook path): IN/<yyyy>/<7>,
 *                   at most 16 characters, idempotent
 *    authenticated  the learner refunds with no reason, a blank one and a
 *                   typed one; the neutral sentence lands on the refund,
 *                   the credit note (CN/…) and the audit row
 *    authenticated  a stranger is refused; staff are refused without a
 *                   reason under every code, and accepted with one
 *    service_role   a blank reason with no user is still REASON_REQUIRED
 *    owner          the keyed primitive twice is one refund
 *
 *  ⚠️  264 CHANGED WHAT A LEARNER MAY ASK FOR, AND THESE CASES WITH IT.
 *      They used to refund 10,000 and 5,000 paise of a 99,900 order under
 *      `policy_withdrawal` and `non_delivery` with no class at all — which
 *      is exactly the defect 264 closes: a learner's refund is now the
 *      amount the policy computes for a situation that is TRUE. These
 *      orders are not against a class and have no frozen terms, so a
 *      withdrawal is the most generous terms, 99,900, and nothing else is
 *      accepted; `non_delivery` cannot be shown for a payment with no class
 *      (its default sentence is asserted in refundPolicyAndTax264.test.ts,
 *      on a class that really was called off). The reason rules themselves
 *      are 263's, unchanged. Each learner case gets its own order because a
 *      second withdrawal of the same order is now the same refund.
 *
 *      And 264 ships GST off: the webhook's invoice carries no rate or SAC
 *      while `enableTaxOnInvoices` is off, which is the default here.
 *
 *  ⚠️  WHAT THIS CANNOT SHOW: grants. The harness re-grants EXECUTE on every
 *      function after the migrations, so `document_number`'s revoke is
 *      asserted by 263's PROOF 1 at apply time and by `qa:anon-surface`,
 *      not here.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

const id = (n: number) => `f2630000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const U = { LEARNER: id(1), PARTNER: id(2), STRANGER: id(3), GRANTER: id(4), ADMIN: id(5) } as const;
/** No reason given. */
const ORDER = id(100);
/** A blank reason. */
const ORDER_BLANK = id(101);
/** A typed reason. */
const ORDER_TYPED = id(102);
/** Staff and the keyed primitive. */
const ORDER_STAFF = id(103);
const ALL_ORDERS = [ORDER, ORDER_BLANK, ORDER_TYPED, ORDER_STAFF];
const DOMAIN = "docnum263-test.invalid";
const PAID = 99900;

const WITHDRAWN = "Withdrawn from the class";

const service: SessionContext = { role: "service_role", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });
const BOOT_MS = 240_000;

type Outcome = { rows: Record<string, unknown>[]; error: null } | { rows: null; error: string };

async function run(ctx: SessionContext, text: string, params: unknown[] = []): Promise<Outcome> {
  try {
    const { rows } = await withSession(ctx, (sql) => sql.query<Record<string, unknown>>(text, params));
    return { rows, error: null };
  } catch (e) {
    return { rows: null, error: String((e as { message?: string }).message ?? e) };
  }
}

/** As the superuser, for fixtures and for reading what RLS would hide. */
async function owner(text: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
  const { rows } = await withSession(service, async (sql) => {
    await sql.exec("reset role");
    return sql.query<Record<string, unknown>>(text, params);
  });
  return rows;
}

const json = (v: unknown): Record<string, unknown> =>
  (typeof v === "string" ? JSON.parse(v) : v) as Record<string, unknown>;

const requestRefund = (ctx: SessionContext, order: string, amount: number, reason: string | null, code: string | null) =>
  run(ctx, "select public.request_refund($1::uuid, $2::int, $3::text, $4::text) as r", [order, amount, reason, code]);

async function refundRow(refundId: string) {
  const [refund] = await owner("select * from public.refunds where id = $1::uuid", [refundId]);
  const [note] = await owner("select * from public.credit_notes where refund_id = $1::uuid", [refundId]);
  const audit = await owner(
    "select reason from public.audit_log where action = 'refund.queued' and metadata->>'refund_id' = $1",
    [refundId],
  );
  return { refund: refund!, note, audit };
}

beforeAll(async () => {
  await withSession(service, async (sql) => {
    await sql.exec("reset role");
    for (const [name, uid] of Object.entries(U)) {
      await sql.query(
        `insert into auth.users (id, email, raw_user_meta_data)
         values ($1::uuid, $2, jsonb_build_object('full_name', $3::text)) on conflict (id) do nothing`,
        [uid, `${name.toLowerCase()}@${DOMAIN}`, `D263 ${name}`],
      );
      await sql.query(
        `insert into public.profiles (id, full_name) values ($1::uuid, $2) on conflict (id) do nothing`,
        [uid, `D263 ${name}`],
      );
    }
    await sql.query(
      `insert into public.role_memberships (user_id, role, status) values ($1::uuid, 'learner', 'active'), ($2::uuid, 'learner', 'active')
       on conflict (user_id, role) do update set status = 'active'`,
      [U.LEARNER, U.STRANGER],
    );

    // Staff the way 005's trg_admin_internal_only demands — not by switching it off.
    await sql.query(
      `insert into public.admin_email_domains (domain, note) values ($1, '263 pglite test') on conflict (domain) do nothing`,
      [DOMAIN],
    );
    for (const uid of [U.GRANTER, U.ADMIN]) {
      await sql.query(
        `update public.profiles set email = $2, is_internal = true where id = $1::uuid`,
        [uid, `${uid.slice(-4)}@${DOMAIN}`],
      );
    }
    await sql.query(
      `insert into public.role_memberships (user_id, role, status, granted_by) values ($1::uuid, 'admin', 'active', $2::uuid)
       on conflict (user_id, role) do update set status = 'active', granted_by = excluded.granted_by`,
      [U.ADMIN, U.GRANTER],
    );
    await sql.query(
      `insert into public.admin_profiles (user_id, granted_by, scopes) values ($1::uuid, $2::uuid, array['finance']::text[])
       on conflict (user_id) do update set scopes = excluded.scopes, granted_by = excluded.granted_by`,
      [U.ADMIN, U.GRANTER],
    );

    // Captured, held orders against no class (186 lets session-less orders through).
    for (const order of ALL_ORDERS) {
      await sql.query(
        `insert into public.payment_orders
           (id, session_id, learner_id, payer_user_id, mentor_id, gateway_order_id, gateway,
            amount_paise, platform_fee_paise, mentor_amount_paise, status, paid_at)
         values ($1::uuid, null, $2::uuid, $2::uuid, $3::uuid, $4, 'razorpay',
                 $5, 0, $5, 'paid_held', now())`,
        [order, U.LEARNER, U.PARTNER, `order_d263_test_${order.slice(-3)}`, PAID],
      );
    }
  });
}, BOOT_MS);

describe("263 — document numbers, on real Postgres", () => {
  it("document_number spells IN/ and CN/ within 16 characters and refuses a 17th", async () => {
    const [r] = await owner(
      `select public.document_number('invoice', '2026-27', 1) as a,
              public.document_number('credit_note', '2026-27', 10000000) as b`,
    );
    expect(r).toEqual({ a: "IN/2627/0000001", b: "CN/2627/10000000" });

    const tooLong = await run(service, "select public.document_number('invoice', '2026-27', 100000000)");
    expect(tooLong.error).toMatch(/VALIDATION_FAILED/);
  }, BOOT_MS);

  it("the webhook path issues IN/<yyyy>/<7 digits>, and a second call is the same invoice", async () => {
    const first = await run(service, "select public.issue_invoice($1::uuid) as r", [ORDER]);
    expect(first.error).toBeNull();
    const issued = json(first.rows![0]!.r);
    expect(issued.created).toBe(true);

    const [invoice] = await owner("select * from public.invoices where order_id = $1::uuid", [ORDER]);
    const label = String(invoice!.invoice_number);
    expect(label).toMatch(/^IN\/\d{4}\/\d{7}$/);
    expect(label.length).toBeLessThanOrEqual(16);
    expect(issued.invoice_number).toBe(label);

    // 264: GST ships off, so the invoice carries no rate, tax or SAC and the
    // whole amount is its value. (refundPolicyAndTax264 covers it switched on.)
    expect(invoice!.tax_rate_bps).toBeNull();
    expect(invoice!.tax_amount_paise).toBeNull();
    expect(invoice!.sac_code).toBeNull();
    expect(Number(invoice!.taxable_value_paise)).toBe(PAID);

    const again = await run(service, "select public.issue_invoice($1::uuid) as r", [ORDER]);
    expect(json(again.rows![0]!.r)).toMatchObject({ created: false, invoice_id: invoice!.id });

    // The other orders are invoiced too, so their refunds write credit notes.
    for (const order of [ORDER_BLANK, ORDER_TYPED, ORDER_STAFF]) {
      const r = await run(service, "select public.issue_invoice($1::uuid) as r", [order]);
      expect(r.error).toBeNull();
    }
  }, BOOT_MS);
});

describe("263 — the learner's own refund needs no reason", () => {
  it("with no reason: succeeds, and refund, credit note and audit row carry the neutral sentence", async () => {
    const r = await requestRefund(as(U.LEARNER), ORDER, PAID, null, "policy_withdrawal");
    expect(r.error).toBeNull();
    const data = json(r.rows![0]!.r);
    expect(data.reason).toBe(WITHDRAWN);

    const { refund, note, audit } = await refundRow(String(data.refund_id));
    expect(refund.reason).toBe(WITHDRAWN);
    expect(refund.amount_paise).toBe(PAID);
    expect(refund.reason_code).toBe("policy_withdrawal");
    expect(refund.requested_by).toBe(U.LEARNER);
    expect(note?.reason).toBe(WITHDRAWN);
    expect(String(note?.note_number)).toMatch(/^CN\/\d{4}\/\d{7}$/);
    expect(data.credit_note).toBe(note?.note_number);
    expect(audit.map((a) => a.reason)).toEqual([WITHDRAWN]);
  }, BOOT_MS);

  it("treats a blank reason as none", async () => {
    const r = await requestRefund(as(U.LEARNER), ORDER_BLANK, PAID, "   ", "policy_withdrawal");
    expect(r.error).toBeNull();
    expect(json(r.rows![0]!.r).reason).toBe(WITHDRAWN);
  }, BOOT_MS);

  it("keeps a reason that was given", async () => {
    const r = await requestRefund(as(U.LEARNER), ORDER_TYPED, PAID, "The date no longer works for me", "policy_withdrawal");
    expect(r.error).toBeNull();
    const { refund, note } = await refundRow(String(json(r.rows![0]!.r).refund_id));
    expect(refund.reason).toBe("The date no longer works for me");
    expect(note?.reason).toBe("The date no longer works for me");
  }, BOOT_MS);

  it("still refuses a stranger", async () => {
    const r = await requestRefund(as(U.STRANGER), ORDER_STAFF, 5000, null, "policy_withdrawal");
    expect(r.error).toMatch(/FORBIDDEN/);
  }, BOOT_MS);

  it("264: refuses a learner who names no code — that would be staff discretion", async () => {
    const r = await requestRefund(as(U.LEARNER), ORDER_STAFF, 5000, "Please refund me", null);
    expect(r.error).toMatch(/FORBIDDEN/);
  }, BOOT_MS);
});

describe("263 — staff and the service role must still say why", () => {
  it("refuses an admin's blank reason under every code, and accepts the same admin with one", async () => {
    for (const code of [null, "admin_discretion", "policy_withdrawal", "non_delivery", "partial_delivery", "chargeback"]) {
      const r = await requestRefund(as(U.ADMIN), ORDER_STAFF, 5000, " ", code);
      expect(r.error, String(code)).toMatch(/REASON_REQUIRED/);
    }
    const ok = await requestRefund(as(U.ADMIN), ORDER_STAFF, 5000, "Goodwill after a complaint about the room", null);
    expect(ok.error).toBeNull();
    const { refund } = await refundRow(String(json(ok.rows![0]!.r).refund_id));
    expect(refund.reason_code).toBe("admin_discretion");
    expect(refund.requested_by).toBe(U.ADMIN);
  }, BOOT_MS);

  it("gives a call with no user no default either", async () => {
    const r = await requestRefund(service, ORDER_STAFF, 5000, null, "policy_withdrawal");
    expect(r.error).toMatch(/REASON_REQUIRED/);
  }, BOOT_MS);
});

describe("263 — idempotency, and no money before the webhook", () => {
  it("the same key twice through the primitive is one refund and one credit note", async () => {
    const call = () => owner(
      `select public.queue_refund_intent_internal($1::uuid, 5000, '263 keyed refund', 'non_delivery', null, 'd263-test-key') as r`,
      [ORDER_STAFF],
    );
    const a = json((await call())[0]!.r);
    const b = json((await call())[0]!.r);
    expect(a.duplicate).toBe(false);
    expect(b).toMatchObject({ duplicate: true, refund_id: a.refund_id, credit_note: a.credit_note });

    const [count] = await owner(
      "select count(*)::int n from public.refunds where order_id = $1::uuid and intent_key = 'd263-test-key'", [ORDER_STAFF],
    );
    expect(count!.n).toBe(1);
  }, BOOT_MS);

  it("264: a second reasonless withdrawal is the SAME refund, and the order's money has not moved", async () => {
    const r = await requestRefund(as(U.LEARNER), ORDER, PAID, null, "policy_withdrawal");
    expect(r.error).toBeNull();
    expect(json(r.rows![0]!.r).duplicate).toBe(true);
    const [n] = await owner("select count(*)::int n from public.refunds where order_id = $1::uuid", [ORDER]);
    expect(n!.n).toBe(1);

    const [order] = await owner("select refunded_paise, status from public.payment_orders where id = $1::uuid", [ORDER]);
    expect(order).toEqual({ refunded_paise: 0, status: "paid_held" });
  }, BOOT_MS);

  it("credit notes against these invoices form one consecutive run of CN/ numbers", async () => {
    const notes = await owner(
      `select c.number, c.note_number from public.credit_notes c
         join public.invoices i on i.id = c.invoice_id where i.order_id = any($1::uuid[]) order by c.number`,
      [ALL_ORDERS],
    );
    expect(notes.length).toBeGreaterThanOrEqual(4);
    const numbers = notes.map((n) => Number(n.number));
    expect(numbers).toEqual(numbers.map((_, i) => numbers[0]! + i));
    for (const n of notes) expect(String(n.note_number)).toMatch(/^CN\/\d{4}\/\d{7}$/);
  }, BOOT_MS);
});
