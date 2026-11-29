/**
 * ═══════════════════════════════════════════════════════════════════════
 *  264 ON REAL POSTGRES, AS THE ROLES THAT ACTUALLY CALL IT
 * ═══════════════════════════════════════════════════════════════════════
 *  Migration 264's own proofs run as the migration owner. These run each
 *  call as its real caller, one transaction per statement, as the bridge
 *  does per request:
 *
 *    owner          the Indian financial year turns at 18:30 UTC on 31 March
 *    service_role   the webhook issues an invoice: no GST while the switch
 *                   is off (the shipped default), an exact split while on;
 *                   a credit note follows its invoice
 *    authenticated  the learner is refused every situation that is not
 *                   true, every staff code and every amount the policy did
 *                   not compute; is paid the policy's amount ONCE however
 *                   often they ask; gives up the seat with ₹0 back; is paid
 *                   in full for a real postponement and a real cancellation
 *    authenticated  a stranger is refused; staff keep their discretion
 *
 *  ⚠️  THE FLAGS ARE SHARED WITH EVERY OTHER FILE IN THIS WORKER'S DATABASE.
 *      `enableRefundPolicies` is put on `listed` with per-user overrides for
 *      these learners only, and the tax switch is flipped inside one test
 *      and restored in `finally`. Both rollouts are restored in afterAll.
 *
 *  ⚠️  WHAT THIS CANNOT SHOW: grants (the harness re-grants EXECUTE on every
 *      function, so 264's revokes are asserted by its PROOF 1 at apply time
 *      and by `qa:anon-surface`), and concurrency (PGlite has one
 *      connection; the order-row lock is reasoned, not raced).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

const id = (n: number) => `f2640000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const U = {
  LEARNER: id(1), LEARNER2: id(2), STRANGER: id(3), GRANTER: id(4), ADMIN: id(5),
  P1: id(11), P2: id(12), P3: id(13), P4: id(14), P5: id(15),
} as const;
const S = { PART: id(101), ZERO: id(102), DONE: id(103), MOVED: id(104), CANCELLED: id(105) } as const;
const O = {
  PART: id(201), LIFT: id(202), ZERO: id(203), DONE: id(204), MOVED: id(205), CANCELLED: id(206),
  TAX_OFF: id(207), TAX_ON: id(208),
} as const;
const DOMAIN = "refund264-test.invalid";
const AMOUNT = 100000;

const service: SessionContext = { role: "service_role", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });
const BOOT_MS = 300_000;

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

/** The JSON a single-function call returned, or the error it raised. */
async function call(ctx: SessionContext, text: string, params: unknown[] = []) {
  const r = await run(ctx, text, params);
  return { data: r.rows ? json(r.rows[0]!.r) : null, error: r.error };
}

const quote = (who: string, order: string, situation: string) =>
  call(as(who), "select public.compute_refund($1::uuid, $2::text) as r", [order, situation]);
const forSituation = (who: string, order: string, situation: string, reason: string | null = null) =>
  call(as(who), "select public.request_refund_for_situation($1::uuid, $2::text, $3::text) as r", [order, situation, reason]);
const requestRefund = (ctx: SessionContext, order: string, amount: number, reason: string | null, code: string | null) =>
  call(ctx, "select public.request_refund($1::uuid, $2::int, $3::text, $4::text) as r", [order, amount, reason, code]);

const refundsOn = (order: string) =>
  owner("select * from public.refunds where order_id = $1::uuid order by created_at", [order]);
const seatOf = async (session: string, user: string) =>
  (await owner("select seat_status from public.session_participants where session_id = $1::uuid and user_id = $2::uuid",
    [session, user]))[0]?.seat_status;

/** What the tier frozen on PART pays at 72 hours, read from the policy in force. */
let partTier = "standard";
let zeroTier = "strict";
let partDue = 0;
let previousRefundPoliciesRollout = "none";

beforeAll(async () => {
  await withSession(service, async (sql) => {
    await sql.exec("reset role");

    // Pick the tiers by what they actually pay at 72 hours, as the migration's proof does.
    const { rows: policies } = await sql.query<Record<string, number | string>>(
      `select tier, far_hours, near_hours, refund_bps_far, refund_bps_mid, refund_bps_near
         from public.refund_policies where effective_to is null`,
    );
    const at72 = (p: Record<string, number | string>) =>
      72 >= Number(p.far_hours) ? Number(p.refund_bps_far)
        : 72 >= Number(p.near_hours) ? Number(p.refund_bps_mid) : Number(p.refund_bps_near);
    const part = policies.find((p) => at72(p) > 0 && at72(p) < 10000);
    const zero = policies.find((p) => at72(p) === 0);
    if (!part || !zero) throw new Error("no tier returns part, or nothing, at 72 hours");
    partTier = String(part.tier);
    zeroTier = String(zero.tier);
    partDue = Math.floor((AMOUNT * at72(part)) / 10000);

    const { rows: tracks } = await sql.query<{ key: string }>(
      `select key from public.verticals where enabled and key <> 'general' order by key limit 1`,
    );
    const track = tracks[0]?.key;
    if (!track) throw new Error("no enabled track to hang a class from");

    for (const [name, uid] of Object.entries(U)) {
      await sql.query(
        `insert into auth.users (id, email, raw_user_meta_data)
         values ($1::uuid, $2, jsonb_build_object('full_name', $3::text)) on conflict (id) do nothing`,
        [uid, `${name.toLowerCase()}@${DOMAIN}`, `R264 ${name}`],
      );
      await sql.query(
        `insert into public.profiles (id, full_name) values ($1::uuid, $2) on conflict (id) do nothing`,
        [uid, `R264 ${name}`],
      );
    }
    for (const uid of [U.LEARNER, U.LEARNER2, U.STRANGER]) {
      await sql.query(
        `insert into public.role_memberships (user_id, role, status) values ($1::uuid, 'learner', 'active')
         on conflict (user_id, role) do update set status = 'active'`,
        [uid],
      );
    }
    for (const uid of [U.P1, U.P2, U.P3, U.P4, U.P5]) {
      await sql.query(
        `insert into public.role_memberships (user_id, role, status) values ($1::uuid, 'mentor', 'active')
         on conflict (user_id, role) do update set status = 'active'`,
        [uid],
      );
      await sql.query(`insert into public.mentor_profiles (user_id, verified_title) values ($1, 'R264 qualifier')
                       on conflict (user_id) do nothing`, [uid]);
      await sql.query(
        `insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class)
         values ($1, $2, 'R264 qualifier', 'document')`,
        [uid, track],
      );
    }

    // Staff the way 005's trg_admin_internal_only demands — not by switching it off.
    await sql.query(
      `insert into public.admin_email_domains (domain, note) values ($1, '264 pglite test') on conflict (domain) do nothing`,
      [DOMAIN],
    );
    for (const uid of [U.GRANTER, U.ADMIN]) {
      await sql.query(`update public.profiles set email = $2, is_internal = true where id = $1::uuid`,
        [uid, `${uid.slice(-4)}@${DOMAIN}`]);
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

    // Classes, all ahead when the orders are paid. One partner each, so no
    // commitment limit is involved.
    await sql.query(
      `insert into public.sessions
         (id, mentor_id, title, vertical_key, price_paise, mode, language,
          scheduled_at, duration_minutes, timezone, floor_learners, capacity, status)
       values ($1::uuid,  $6::uuid,  'R264 part back',    $11, $12, 'video', 'en', now() + interval '72 hours', 60, 'Asia/Kolkata', 1, 10, 'scheduled'),
              ($2::uuid,  $7::uuid,  'R264 nothing back', $11, $12, 'video', 'en', now() + interval '72 hours', 60, 'Asia/Kolkata', 1, 10, 'scheduled'),
              ($3::uuid,  $8::uuid,  'R264 ran',          $11, $12, 'video', 'en', now() + interval '1 day',    60, 'Asia/Kolkata', 1, 10, 'scheduled'),
              ($4::uuid,  $9::uuid,  'R264 moved',        $11, $12, 'video', 'en', now() + interval '10 days',  60, 'Asia/Kolkata', 1, 10, 'scheduled'),
              ($5::uuid,  $10::uuid, 'R264 called off',   $11, $12, 'video', 'en', now() + interval '5 days',   60, 'Asia/Kolkata', 1, 10, 'scheduled')`,
      [S.PART, S.ZERO, S.DONE, S.MOVED, S.CANCELLED, U.P1, U.P2, U.P3, U.P4, U.P5, track, AMOUNT],
    );
    await sql.query(
      `insert into public.session_participants (session_id, user_id, seat_status) values
         ($1::uuid, $6::uuid, 'confirmed'), ($1::uuid, $7::uuid, 'confirmed'),
         ($2::uuid, $6::uuid, 'confirmed'), ($3::uuid, $6::uuid, 'confirmed'),
         ($4::uuid, $6::uuid, 'confirmed'), ($5::uuid, $6::uuid, 'confirmed')`,
      [S.PART, S.ZERO, S.DONE, S.MOVED, S.CANCELLED, U.LEARNER, U.LEARNER2],
    );

    const orders: [string, string, string, string][] = [
      [O.PART, S.PART, U.LEARNER, U.P1], [O.LIFT, S.PART, U.LEARNER2, U.P1],
      [O.ZERO, S.ZERO, U.LEARNER, U.P2], [O.DONE, S.DONE, U.LEARNER, U.P3],
      [O.MOVED, S.MOVED, U.LEARNER, U.P4], [O.CANCELLED, S.CANCELLED, U.LEARNER, U.P5],
    ];
    for (const [order, session, learner, partner] of orders) {
      await sql.query(
        `insert into public.payment_orders
           (id, session_id, learner_id, payer_user_id, mentor_id, gateway_order_id, gateway,
            amount_paise, platform_fee_paise, mentor_amount_paise, status, paid_at)
         values ($1::uuid, $2::uuid, $3::uuid, $3::uuid, $4::uuid, $5, 'razorpay', $6, 0, $6, 'paid_held', now() - interval '1 hour')`,
        [order, session, learner, partner, `order_r264_${order.slice(-3)}`, AMOUNT],
      );
    }
    // Two session-less orders for the invoices (186 lets them through).
    for (const order of [O.TAX_OFF, O.TAX_ON]) {
      await sql.query(
        `insert into public.payment_orders
           (id, session_id, learner_id, payer_user_id, mentor_id, gateway_order_id, gateway,
            amount_paise, platform_fee_paise, mentor_amount_paise, status, paid_at)
         values ($1::uuid, null, $2::uuid, $2::uuid, $3::uuid, $4, 'razorpay', 99900, 0, 99900, 'paid_held', now())`,
        [order, U.LEARNER, U.P1, `order_r264_${order.slice(-3)}`],
      );
    }

    const frozen: [string, string][] = [
      [O.PART, partTier], [O.LIFT, partTier], [O.ZERO, zeroTier], [O.DONE, "standard"],
      [O.MOVED, "standard"], [O.CANCELLED, "standard"],
    ];
    for (const [order, tier] of frozen) {
      await sql.query(
        `insert into public.order_refund_policy (order_id, tier, policy_id)
         select $1::uuid, $2::text, (public.current_refund_policy($2::text)).id`,
        [order, tier],
      );
    }

    // It ran, and the learner was there.
    await sql.query(`update public.sessions set scheduled_at = now() - interval '3 hours' where id = $1::uuid`, [S.DONE]);
    await sql.query(`update public.sessions set status = 'live' where id = $1::uuid`, [S.DONE]);
    await sql.query(`update public.sessions set status = 'completed', completed_at = now() - interval '2 hours' where id = $1::uuid`, [S.DONE]);
    await sql.query(`update public.session_participants set attended = true where session_id = $1::uuid and user_id = $2::uuid`,
      [S.DONE, U.LEARNER]);
    // Its partner moved it after the learner paid.
    await sql.query(
      `insert into public.session_schedule_changes
         (session_id, changed_by, kind, old_starts_at, new_starts_at, reason, notice_hours, late)
       values ($1::uuid, $2::uuid, 'reschedule', now() + interval '3 days', now() + interval '10 days',
               'R264: moved after booking', 71, false)`,
      [S.MOVED, U.P4],
    );
    // Its partner called it off.
    await sql.query(
      `update public.sessions set status = 'cancelled', cancelled_at = now(), cancelled_by = $2::uuid,
              cancelled_reason = 'R264: called off by its partner' where id = $1::uuid`,
      [S.CANCELLED, U.P5],
    );

    // Refund tiers ON for LEARNER, OFF for LEARNER2, nobody else affected.
    const { rows: flag } = await sql.query<{ rollout: string }>(
      `select rollout from public.feature_flags where key = 'enableRefundPolicies'`,
    );
    previousRefundPoliciesRollout = flag[0]?.rollout ?? "none";
    await sql.query(`update public.feature_flags set rollout = 'listed' where key = 'enableRefundPolicies'`);
    for (const [uid, on] of [[U.LEARNER, true], [U.LEARNER2, false]] as const) {
      await sql.query(
        `insert into public.feature_flag_user_overrides (flag_key, user_id, enabled, reason, updated_by)
         values ('enableRefundPolicies', $1::uuid, $2, '264 pglite test', $3::uuid)
         on conflict (flag_key, user_id) do update set enabled = excluded.enabled`,
        [uid, on, U.ADMIN],
      );
    }
  });
}, BOOT_MS);

afterAll(async () => {
  await owner(`update public.feature_flags set rollout = $1 where key = 'enableRefundPolicies'`,
    [previousRefundPoliciesRollout]);
}, BOOT_MS);

describe("264 — the financial year is read on the Indian calendar", () => {
  it("turns at 18:30 UTC on 31 March, the instant 1 April begins in India", async () => {
    const [r] = await owner(
      `select public.indian_financial_year_at(timestamptz '2027-03-31 18:29:59+00') as before_,
              public.indian_financial_year_at(timestamptz '2027-03-31 18:30:00+00') as at_,
              public.indian_financial_year_at(timestamptz '2027-03-31 19:00:00+00') as after_,
              public.financial_year_of((timestamptz '2027-03-31 19:00:00+00' at time zone 'UTC')::date) as utc_reading`,
    );
    expect(r).toEqual({ before_: "2026-27", at_: "2027-28", after_: "2027-28", utc_reading: "2026-27" });
  }, BOOT_MS);
});

describe("264 — an invoice carries GST only while the switch is on", () => {
  /** Run `fn` with the tax switch (and its ancestors) in a given state, then put them back. */
  async function withTax<T>(on: boolean, fn: () => Promise<T>): Promise<T> {
    const before = await owner(
      `select key, rollout from public.feature_flags where key in ('enableTaxOnInvoices', 'enableInvoices')`,
    );
    try {
      await owner(`update public.feature_flags set rollout = 'all' where key = 'enableInvoices'`);
      await owner(`update public.feature_flags set rollout = $1 where key = 'enableTaxOnInvoices'`, [on ? "all" : "none"]);
      return await fn();
    } finally {
      for (const row of before) {
        await owner(`update public.feature_flags set rollout = $2 where key = $1`, [row.key, row.rollout]);
      }
    }
  }

  it("OFF: the webhook's invoice has no rate, tax, SAC or GSTIN, and its credit note reverses none", async () => {
    await withTax(false, async () => {
      const [state] = await owner("select public.tax_on_invoices_in_force() as on_");
      expect(state!.on_).toBe(false);

      const issued = await call(service, "select public.issue_invoice($1::uuid) as r", [O.TAX_OFF]);
      expect(issued.error).toBeNull();
      expect(issued.data).toMatchObject({ created: true, tax_applied: false, tax_rate_bps: null, tax_amount_paise: null });

      const [invoice] = await owner("select * from public.invoices where order_id = $1::uuid", [O.TAX_OFF]);
      expect(invoice).toMatchObject({
        amount_paise: 99900, taxable_value_paise: 99900,
        tax_rate_bps: null, tax_amount_paise: null, sac_code: null, gstin: null,
      });
      const [fy] = await owner("select public.indian_financial_year_at(now()) as fy");
      expect(invoice!.financial_year).toBe(fy!.fy);
      expect(String(invoice!.invoice_number)).toMatch(/^IN\/\d{4}\/\d{7}$/);

      // Staff refund with a reason: its credit note follows the untaxed invoice.
      const refund = await requestRefund(as(U.ADMIN), O.TAX_OFF, 10000, "Goodwill after a complaint about the room", null);
      expect(refund.error).toBeNull();
      expect(refund.data!.tax_reversed_paise).toBe(0);
      const [note] = await owner("select * from public.credit_notes where refund_id = $1::uuid", [refund.data!.refund_id]);
      expect(note).toMatchObject({ amount_paise: 10000, taxable_value_paise: 10000, tax_rate_bps: null, tax_amount_paise: null });
    });
  }, BOOT_MS);

  it("ON: the invoice is taxed at the rate in force, taxable + tax = total in integer paise, and so is its credit note", async () => {
    await withTax(true, async () => {
      const [state] = await owner("select public.tax_on_invoices_in_force() as on_");
      expect(state!.on_).toBe(true);
      const [identity] = await owner("select gstin from public.tax_identity where id");

      const issued = await call(service, "select public.issue_invoice($1::uuid) as r", [O.TAX_ON]);
      expect(issued.error).toBeNull();
      expect(issued.data!.tax_applied).toBe(true);

      const [rate] = await owner(
        "select rate_bps, code from public.current_tax_rate('gst', (now() at time zone 'Asia/Kolkata')::date)",
      );
      const bps = Number(rate?.rate_bps ?? 0);
      const [invoice] = await owner("select * from public.invoices where order_id = $1::uuid", [O.TAX_ON]);
      expect(invoice!.tax_rate_bps).toBe(bps);
      expect(invoice!.taxable_value_paise).toBe(Math.floor((99900 * 10000) / (10000 + bps)));
      expect(Number(invoice!.taxable_value_paise) + Number(invoice!.tax_amount_paise)).toBe(99900);
      expect(invoice!.sac_code).toBe(rate?.code ?? null);
      // Whatever the registration says — printed only because tax is on.
      expect(invoice!.gstin).toBe(identity?.gstin ?? null);

      const refund = await requestRefund(as(U.ADMIN), O.TAX_ON, 20000, "Goodwill after a complaint about the room", null);
      expect(refund.error).toBeNull();
      const [note] = await owner("select * from public.credit_notes where refund_id = $1::uuid", [refund.data!.refund_id]);
      expect(note!.tax_rate_bps).toBe(bps);
      expect(note!.taxable_value_paise).toBe(Math.floor((20000 * 10000) / (10000 + bps)));
      expect(Number(note!.taxable_value_paise) + Number(note!.tax_amount_paise)).toBe(20000);

      // A parent switched off turns the child off, whatever its own row says.
      await owner(`update public.feature_flags set rollout = 'none' where key = 'enableInvoices'`);
      const [child] = await owner("select public.tax_on_invoices_in_force() as on_");
      expect(child!.on_).toBe(false);
    });
  }, BOOT_MS);
});

describe("264 — a learner cannot name what did not happen, an amount, or a staff code", () => {
  it("refuses every non-delivery, partial and postponement claim on a class that is going ahead", async () => {
    for (const situation of ["mentor_cancelled", "pool_not_filled", "mentor_no_show", "not_held",
                             "platform_cancelled", "partial_delivery", "schedule_postponed"]) {
      const q = await quote(U.LEARNER, O.PART, situation);
      expect(q.error, situation).toMatch(/CONFLICT/);
      const r = await forSituation(U.LEARNER, O.PART, situation);
      expect(r.error, situation).toMatch(/CONFLICT/);
    }
    expect(await refundsOn(O.PART)).toHaveLength(0);
  }, BOOT_MS);

  it("refuses a no-show claim from a learner who was there", async () => {
    const q = await quote(U.LEARNER, O.DONE, "learner_no_show");
    expect(q.error).toMatch(/CONFLICT: you were at this class/);
  }, BOOT_MS);

  it("closes the old door: no staff code, no chosen amount, no wrong situation", async () => {
    const wrong = await requestRefund(as(U.LEARNER), O.PART, AMOUNT, null, "non_delivery");
    expect(wrong.error).toMatch(/CONFLICT/);
    for (const code of [null, "admin_discretion", "chargeback", "mentor_goodwill", "institution_discretion"]) {
      const r = await requestRefund(as(U.LEARNER), O.PART, 1000, "I would like my money back please", code);
      expect(r.error, String(code)).toMatch(/FORBIDDEN/);
    }
    for (const amount of [AMOUNT, partDue - 1, partDue + 1, 1]) {
      const r = await requestRefund(as(U.LEARNER), O.PART, amount, null, "policy_withdrawal");
      expect(r.error, String(amount)).toMatch(/CONFLICT: a learner's refund is set by the policy/);
    }
    expect(await refundsOn(O.PART)).toHaveLength(0);
  }, BOOT_MS);

  it("refuses 'withdraw after a reschedule' on a class that was never moved, and leaves the seat", async () => {
    const r = await call(as(U.LEARNER), "select public.respond_to_schedule_change($1::uuid, 'withdrawn') as r", [S.PART]);
    expect(r.error).toMatch(/CONFLICT: this class has not been moved since you booked it/);
    expect(await seatOf(S.PART, U.LEARNER)).toBe("confirmed");
  }, BOOT_MS);

  it("still refuses a stranger at every door", async () => {
    expect((await forSituation(U.STRANGER, O.PART, "learner_withdrawal")).error).toMatch(/FORBIDDEN/);
    expect((await requestRefund(as(U.STRANGER), O.PART, partDue, null, "policy_withdrawal")).error).toMatch(/FORBIDDEN/);
    expect((await quote(U.STRANGER, O.PART, "learner_withdrawal")).error).toMatch(/FORBIDDEN/);
  }, BOOT_MS);
});

describe("264 — the policy's amount, once, and the seat goes with it", () => {
  it("pays the tier's figure, releases the seat, and a second submit by either door is the same refund", async () => {
    const q = await quote(U.LEARNER, O.PART, "learner_withdrawal");
    expect(q.data).toMatchObject({ refund_paise: partDue, tier_consulted: true });

    const first = await forSituation(U.LEARNER, O.PART, "learner_withdrawal");
    expect(first.error).toBeNull();
    expect(first.data).toMatchObject({
      amount_paise: partDue, reason_code: "policy_withdrawal", reason: "Withdrawn from the class",
      seat_released: true, duplicate: false,
    });
    expect(await seatOf(S.PART, U.LEARNER)).toBe("released");

    const again = await forSituation(U.LEARNER, O.PART, "learner_withdrawal", "a second click");
    expect(again.data).toMatchObject({ duplicate: true, refund_id: first.data!.refund_id });
    const oldDoor = await requestRefund(as(U.LEARNER), O.PART, partDue, null, "policy_withdrawal");
    expect(oldDoor.data).toMatchObject({ duplicate: true, refund_id: first.data!.refund_id });

    const rows = await refundsOn(O.PART);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      amount_paise: partDue, intent_key: "learner:policy_withdrawal:1",
      requested_by: U.LEARNER, payee_user_id: U.LEARNER, status: "pending",
    });

    // The quote now knows the pending refund: nothing more under the policy.
    const after = await quote(U.LEARNER, O.PART, "learner_withdrawal");
    expect(after.data).toMatchObject({ refund_paise: 0, already_refunded_paise: partDue });

    const audit = await owner(
      `select metadata from public.audit_log where action = 'refund.requested_for_situation' and entity_id = $1`,
      [O.PART],
    );
    expect(audit).toHaveLength(1);
  }, BOOT_MS);

  it("with refund tiers off for the learner, pays the most generous terms — and the old door must ask for exactly that", async () => {
    const tier = await requestRefund(as(U.LEARNER2), O.LIFT, partDue, null, "policy_withdrawal");
    expect(tier.error).toMatch(/CONFLICT/);
    const lifted = await forSituation(U.LEARNER2, O.LIFT, "learner_withdrawal");
    expect(lifted.data).toMatchObject({ amount_paise: AMOUNT, basis: "this withdrawal is refunded in full" });
  }, BOOT_MS);

  it("₹0 back still gives up the seat, writes no refund, and saying it twice says so", async () => {
    const q = await quote(U.LEARNER, O.ZERO, "learner_withdrawal");
    expect(q.data!.refund_paise).toBe(0);

    const r = await forSituation(U.LEARNER, O.ZERO, "learner_withdrawal");
    expect(r.error).toBeNull();
    expect(r.data).toMatchObject({ refund_id: null, amount_paise: 0, seat_released: true });
    expect(await refundsOn(O.ZERO)).toHaveLength(0);
    expect(await seatOf(S.ZERO, U.LEARNER)).toBe("released");

    const again = await forSituation(U.LEARNER, O.ZERO, "learner_withdrawal");
    expect(again.data).toMatchObject({ already_withdrawn: true, amount_paise: 0 });
  }, BOOT_MS);

  it("a class that ran has nothing to refund and no seat to give up — a clear refusal", async () => {
    const r = await forSituation(U.LEARNER, O.DONE, "learner_withdrawal");
    expect(r.error).toMatch(/CONFLICT: no refund is due, and there is no seat to give up/);
    expect(await seatOf(S.DONE, U.LEARNER)).toBe("confirmed");
  }, BOOT_MS);

  it("a real postponement is refunded in full once", async () => {
    expect((await quote(U.LEARNER, O.MOVED, "schedule_postponed")).data).toMatchObject({
      refund_paise: AMOUNT, reason_code: "non_delivery",
    });
    const r = await call(as(U.LEARNER), "select public.respond_to_schedule_change($1::uuid, 'withdrawn') as r", [S.MOVED]);
    expect(r.error).toBeNull();
    expect(r.data!.refund_paise).toBe(AMOUNT);
    expect((await quote(U.LEARNER, O.MOVED, "schedule_postponed")).data!.refund_paise).toBe(0);
  }, BOOT_MS);

  it("a real cancellation is refunded in full once, whoever asks first, the learner or the sweep", async () => {
    const r = await forSituation(U.LEARNER, O.CANCELLED, "mentor_cancelled");
    expect(r.error).toBeNull();
    expect(r.data).toMatchObject({ amount_paise: AMOUNT, reason_code: "non_delivery" });

    const sweep = await call(service, "select public.auto_refund_session($1::uuid) as r", [S.CANCELLED]);
    expect(sweep.error).toBeNull();
    const rows = await refundsOn(O.CANCELLED);
    expect(rows.reduce((s, x) => s + Number(x.amount_paise), 0)).toBe(AMOUNT);

    const again = await forSituation(U.LEARNER, O.CANCELLED, "mentor_cancelled");
    expect(again.data).toMatchObject({ duplicate: true });
  }, BOOT_MS);

  it("staff keep their discretion, with a reason", async () => {
    const blank = await requestRefund(as(U.ADMIN), O.DONE, 5000, " ", null);
    expect(blank.error).toMatch(/REASON_REQUIRED/);
    const ok = await requestRefund(as(U.ADMIN), O.DONE, 5000, "Goodwill after a complaint about the room", null);
    expect(ok.error).toBeNull();
    const [row] = await owner("select * from public.refunds where id = $1::uuid", [ok.data!.refund_id]);
    expect(row).toMatchObject({ reason_code: "admin_discretion", requested_by: U.ADMIN, amount_paise: 5000 });
  }, BOOT_MS);

  it("moves no money before the signed webhook", async () => {
    const rows = await owner(
      `select id, refunded_paise, status from public.payment_orders where id = any($1::uuid[])`,
      [[O.PART, O.LIFT, O.ZERO, O.DONE, O.MOVED, O.CANCELLED]],
    );
    for (const r of rows) expect(r).toMatchObject({ refunded_paise: 0, status: "paid_held" });
  }, BOOT_MS);
});
