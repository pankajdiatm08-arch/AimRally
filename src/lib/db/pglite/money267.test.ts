/**
 * ═══════════════════════════════════════════════════════════════════════
 *  267 ON REAL POSTGRES, AS THE ROLES THAT ACTUALLY CALL IT
 * ═══════════════════════════════════════════════════════════════════════
 *  The migration's proofs run as its owner and switch identities by claim.
 *  These run each statement as the real `authenticated` role (or the
 *  service role), in its own transaction, as the bridge does per request:
 *
 *    1  a learner's lapsed place is taken again while free and refused by
 *       name once filled; a late capture seats nobody twice
 *    2  three stages: stage 1 to A, the class handed to B, stages 2-3 to B,
 *       released by real finance staff; the total is what was paid
 *    3/8 offers close when the sweep expires a pool and inside a direct accept
 *    5  finance staff set, change and restore the platform refund row
 *    6  a refund with no payment id is parked, listed for finance, left
 *       alone by the sweep, and queued again when the id arrives
 *    7  the same payment twice is a duplicate; a second payment is refunded
 *       against itself and never touches the order's books
 *
 *  ⚠️  WHAT THIS CANNOT SHOW: grants. The harness re-grants EXECUTE on every
 *     function after the migrations (CLAUDE.md), so the revokes are asserted
 *     by 267's PROOF 1 at apply time and by `qa:anon-surface` on QA.
 */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

const service: SessionContext = { role: "service_role", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });
const BOOT_MS = 300_000;
const TRACK = "bpsc";
const DOMAIN = "money267-test.invalid";

type Outcome = { rows: Record<string, unknown>[]; error: null } | { rows: null; error: string };

async function run(ctx: SessionContext, text: string, params: unknown[] = []): Promise<Outcome> {
  try {
    const { rows } = await withSession(ctx, (sql) => sql.query<Record<string, unknown>>(text, params));
    return { rows, error: null };
  } catch (e) {
    return { rows: null, error: String((e as { message?: string }).message ?? e) };
  }
}

async function owner(text: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
  const { rows } = await withSession(service, async (sql) => {
    await sql.exec("reset role");
    return sql.query<Record<string, unknown>>(text, params);
  });
  return rows;
}

const json = (v: unknown): Record<string, unknown> =>
  (typeof v === "string" ? JSON.parse(v) : v) as Record<string, unknown>;
function value(o: Outcome): Record<string, unknown> {
  if (o.error !== null) throw new Error(`expected success, got: ${o.error}`);
  return json(o.rows[0]!.r);
}

async function person(role: "learner" | "mentor"): Promise<string> {
  const uid = randomUUID();
  await owner(`insert into auth.users (id) values ($1::uuid) on conflict (id) do nothing`, [uid]);
  await owner(`insert into public.profiles (id, full_name) values ($1::uuid, $2)
               on conflict (id) do update set full_name = excluded.full_name`, [uid, `267 ${uid.slice(0, 4)}`]);
  await owner(`insert into public.role_memberships (user_id, role, status) values ($1::uuid, $2, 'active')
               on conflict (user_id, role) do nothing`, [uid, role]);
  return uid;
}

let FINANCE = "";

beforeAll(async () => {
  await owner(`update public.verticals set enabled = true where key in ($1, 'general')`, [TRACK]);
  await owner(`update public.feature_flags set rollout = 'none' where key = 'enablePoolPartnerChoice'`);
  // Staff the way 005's trigger demands — not by switching it off.
  const granter = randomUUID();
  FINANCE = randomUUID();
  for (const [uid, name] of [[granter, "granter"], [FINANCE, "finance"]] as const) {
    await owner(`insert into auth.users (id) values ($1::uuid) on conflict (id) do nothing`, [uid]);
    await owner(`insert into public.profiles (id, full_name) values ($1::uuid, $2) on conflict (id) do nothing`, [uid, `267 ${name}`]);
  }
  await owner(`insert into public.admin_email_domains (domain, note) values ($1, '267 pglite test') on conflict (domain) do nothing`, [DOMAIN]);
  for (const uid of [granter, FINANCE]) {
    await owner(`update public.profiles set email = $2, is_internal = true where id = $1::uuid`, [uid, `${uid.slice(-4)}@${DOMAIN}`]);
  }
  await owner(`insert into public.role_memberships (user_id, role, status, granted_by) values ($1::uuid, 'admin', 'active', $2::uuid)
               on conflict (user_id, role) do update set status = 'active', granted_by = excluded.granted_by`, [FINANCE, granter]);
  await owner(`insert into public.admin_profiles (user_id, granted_by, scopes) values ($1::uuid, $2::uuid, array['finance']::text[])
               on conflict (user_id) do update set scopes = excluded.scopes, granted_by = excluded.granted_by`, [FINANCE, granter]);
}, BOOT_MS);

async function oneSeatClass(partner: string, opts: { price?: number; capacity?: number; inDays?: number } = {}): Promise<string> {
  return String((await owner(
    `insert into public.sessions (mentor_id, title, vertical_key, price_paise, mode, language, scheduled_at,
                                  duration_minutes, timezone, floor_learners, capacity, status)
     values ($1::uuid, '267 bridge class', $2, $3, 'video', 'en', now() + make_interval(days => $4::int),
             60, 'Asia/Kolkata', 1, $5, 'scheduled') returning id`,
    [partner, TRACK, opts.price ?? 10000, opts.inDays ?? 7, opts.capacity ?? 1]))[0]!.id);
}

const capture = (eventId: string, gatewayOrderId: string | null, paymentId: string, type = "payment.captured", amount = 10000) =>
  run(service, `select public.record_payment_event($1, $2, $3, $4, true, $5::jsonb) as r`,
    [eventId, gatewayOrderId, type, amount,
     JSON.stringify({ payload: { payment: { entity: { id: paymentId } } } })]);

const tag = () => randomUUID().replace(/-/g, "").slice(0, 12);

describe("267 (1) — a lapsed hold is not a seat", () => {
  it("re-takes a free lapsed place, refuses one a stranger bought, and a late capture seats nobody twice", async () => {
    const partner = await person("mentor");
    const member = await person("learner");
    const stranger = await person("learner");
    const k = await oneSeatClass(partner);
    await owner(`insert into public.session_participants (session_id, user_id, seat_status, reserved_until)
                 values ($1::uuid, $2::uuid, 'reserved', now() - interval '1 minute')`, [k, member]);

    const first = value(await run(as(member), "select public.create_payment_order($1::uuid, 0) as r", [k]));
    expect(first.seat_retaken).toBe(true);

    await owner(`update public.session_participants set reserved_until = now() - interval '1 minute'
                 where session_id = $1::uuid and user_id = $2::uuid`, [k, member]);
    expect(value(await run(as(stranger), "select public.create_payment_order($1::uuid, 0) as r", [k])).created).toBe(true);

    const refused = await run(as(member), "select public.create_payment_order($1::uuid, 0) as r", [k]);
    expect(refused.error).toMatch(/SEAT_HOLD_LAPSED/);

    const t = tag();
    await owner(`update public.payment_orders set gateway_order_id = $2 where id = $1::uuid`, [String(first.order_id), `order_267m${t}`]);
    const late = value(await capture(`evt_267m${t}`, `order_267m${t}`, `pay_267m${t}`));
    expect(late.seated).toBe(false);
    const confirmed = await owner(
      `select count(*)::int as n from public.session_participants where session_id = $1::uuid and seat_status = 'confirmed'`, [k]);
    expect(Number(confirmed[0]!.n)).toBe(0);
    const order = (await owner(`select status, unseated_at from public.payment_orders where id = $1::uuid`, [String(first.order_id)]))[0]!;
    expect(order.status).toBe("paid_held");
    expect(order.unseated_at).not.toBeNull();
  }, BOOT_MS);
});

describe("267 (2) — the remaining stages pay whoever teaches them", () => {
  it("pays stage 1 to A and stages 2-3 to B after the handover, 30001 of 30001", async () => {
    const a = await person("mentor");
    const b = await person("mentor");
    const learner = await person("learner");
    const t = tag();
    for (const [uid, ref] of [[a, `acc_267a${t}`], [b, `acc_267b${t}`]] as const) {
      await owner(`insert into public.payout_accounts (user_id, gateway_account_ref, kyc_status) values ($1::uuid, $2, 'verified')`, [uid, ref]);
    }
    const k = await oneSeatClass(a, { price: 30001, capacity: 5, inDays: 1 });
    for (const n of [1, 2, 3]) {
      await owner(`insert into public.session_deliverables (session_id, label, sort_order, tranche) values ($1::uuid, $2, $3, $4)`,
        [k, `267 stage ${n}`, n - 1, n]);
    }
    const o = String((await owner(
      `insert into public.payment_orders (session_id, learner_id, payer_user_id, mentor_id, gateway_order_id, gateway_payment_id,
                                          gateway, amount_paise, platform_fee_paise, mentor_amount_paise, status, paid_at)
       values ($1::uuid, $2::uuid, $2::uuid, $3::uuid, $4, $5, 'razorpay', 30001, 0, 30001, 'paid_held', now()) returning id`,
      [k, learner, a, `order_267t${t}`, `pay_267t${t}`]))[0]!.id);
    await owner(`update public.sessions set scheduled_at = now() - interval '3 hours' where id = $1::uuid`, [k]);
    await owner(`update public.sessions set status = 'live' where id = $1::uuid`, [k]);
    await owner(`update public.sessions set status = 'completed', completed_at = now() - interval '2 hours' where id = $1::uuid`, [k]);

    const release = (n: number) => run(as(FINANCE), "select public.release_split_payout($1::uuid, $2) as r", [o, n]);
    expect(value(await release(1)).mentor_id).toBe(a);
    await owner(`update public.sessions set mentor_id = $2::uuid where id = $1::uuid`, [k, b]);
    expect(value(await release(2))).toMatchObject({ mentor_id: b, amount_paise: 10000 });
    expect((await release(2)).error).toMatch(/TRANCHE_ALREADY_RELEASED/);
    expect(value(await release(3))).toMatchObject({ mentor_id: b, amount_paise: 10001 });

    const payouts = await owner(
      `select tranche, mentor_id, amount_paise from public.payouts where order_id = $1::uuid order by tranche`, [o]);
    expect(payouts.map((p) => p.mentor_id)).toEqual([a, b, b]);
    expect(payouts.reduce((s, p) => s + Number(p.amount_paise), 0)).toBe(30001);
    expect((await release(3)).error).toMatch(/CONFLICT/);
  }, BOOT_MS);
});

describe("267 (3, 8) — offers close with their pool", () => {
  async function poolWithOffers() {
    const creator = await person("learner");
    const p1 = await person("mentor");
    const p2 = await person("mentor");
    for (const uid of [p1, p2]) {
      await owner(`insert into public.mentor_profiles (user_id, verified_title) values ($1::uuid, '267 qualifier') on conflict (user_id) do nothing`, [uid]);
      await owner(`insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class) values ($1::uuid, $2, '267 qualifier', 'document')`, [uid, TRACK]);
    }
    const pool = String((await owner(
      `insert into public.campaigns (originator_id, title, vertical_key, per_learner_paise, viability_paise, floor_learners, status, expires_at)
       values ($1::uuid, '267 bridge pool', $2, 10000, 10000, 1, 'open_to_mentors', now() + interval '30 days') returning id`,
      [creator, TRACK]))[0]!.id);
    await owner(`insert into public.campaign_members (campaign_id, user_id, invite_depth) values ($1::uuid, $2::uuid, 0)`, [pool, creator]);
    for (const uid of [p1, p2]) {
      await owner(`insert into public.campaign_partner_offers (campaign_id, partner_id, outline) values ($1::uuid, $2::uuid, 'Week 1 basics, week 2 drills.')`, [pool, uid]);
    }
    return { pool, p1, p2 };
  }
  const openOffers = async (pool: string) => Number((await owner(
    `select count(*)::int as n from public.campaign_partner_offers where campaign_id = $1::uuid and status = 'open'`, [pool]))[0]!.n);

  it("closes every open offer when the sweep expires the pool", async () => {
    const { pool, p1 } = await poolWithOffers();
    const r = await run(service, "select public.set_campaign_status_if($1::uuid, 'open_to_mentors', 'expired') as r", [pool]);
    expect(r.error).toBeNull();
    expect(await openOffers(pool)).toBe(0);
    const view = value(await run(as(p1), "select public.pool_partner_view($1::uuid) as r", [pool]));
    expect(view.myOffer).toBeNull();
  }, BOOT_MS);

  it("closes the other offers inside a direct accept, with the choice off (item 8)", async () => {
    const { pool, p1, p2 } = await poolWithOffers();
    const accepted = await run(as(p2), "select public.mentor_accept_campaign($1::uuid, 'Part 1, part 2, a mock.') as r", [pool]);
    expect(accepted.error).toBeNull();
    expect(await openOffers(pool)).toBe(0);
    expect(value(await run(as(p1), "select public.pool_partner_view($1::uuid) as r", [pool])).myOffer).toBeNull();
  }, BOOT_MS);
});

describe("267 (5) — the platform refund row: set, change, restore", () => {
  it("is one row through three writes by finance staff", async () => {
    const set = (canInitiate: boolean, rail: string | null, reason: string) => run(as(FINANCE),
      `select public.set_refund_grant('platform', null, $1, false, null, $2, null, $3) as r`, [canInitiate, rail, reason]);
    const a = await set(true, "cash", "267 bridge: set the platform row");
    expect(a.error).toBeNull();
    const b = await set(false, "credit", "267 bridge: change the platform row");
    expect(b.error, "158 raised 23505 here").toBeNull();
    const c = await set(true, null, "267 bridge: restore the platform row");
    expect(String(b.rows![0]!.r)).toBe(String(a.rows![0]!.r));
    expect(String(c.rows![0]!.r)).toBe(String(a.rows![0]!.r));
    const rows = await owner(`select can_initiate, default_refund_rail from public.refund_grants where scope = 'platform'`);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ can_initiate: true, default_refund_rail: null });
  }, BOOT_MS);
});

describe("267 (6) — no refund is stranded for want of a payment id", () => {
  it("parks, lists, skips and requeues", async () => {
    const learner = await person("learner");
    const partner = await person("mentor");
    const t = tag();
    const o = String((await owner(
      `insert into public.payment_orders (session_id, learner_id, payer_user_id, mentor_id, gateway_order_id, gateway,
                                          amount_paise, platform_fee_paise, mentor_amount_paise, status, paid_at)
       values (null, $1::uuid, $1::uuid, $2::uuid, $3, 'razorpay', 50000, 0, 50000, 'paid_held', now()) returning id`,
      [learner, partner, `order_267r${t}`]))[0]!.id);
    const f = String(json((await owner(
      `select public.queue_refund_intent_internal($1::uuid, 20000, '267 bridge: an owed refund', 'admin_discretion', null, $2) as r`,
      [o, `267-bridge-${t}`]))[0]!.r).refund_id);

    expect(value(await run(service, "select public.park_refund_awaiting_payment_reference($1::uuid, null) as r", [f])))
      .toMatchObject({ parked: true, changed: true });
    const listed = value(await run(as(FINANCE), "select public.finance_refunds_needing_attention(500)::jsonb as r")) as unknown;
    expect((listed as { refund_id: string; kind: string }[]).find((x) => x.refund_id === f)?.kind).toBe("awaiting_payment_id");
    expect((await run(as(learner), "select public.finance_refunds_needing_attention(500) as r")).error).toMatch(/FORBIDDEN|SCOPE_REQUIRED/);

    const claimed = await run(service, "select c.refund_id from public.claim_refunds_due_for_submission(500) c");
    expect(claimed.rows!.map((r) => String(r.refund_id))).not.toContain(f);

    await owner(`update public.payment_orders set gateway_payment_id = $2 where id = $1::uuid`, [o, `pay_267r${t}`]);
    const state = (await owner(`select gateway_submit_state, status from public.refunds where id = $1::uuid`, [f]))[0]!;
    expect(state).toMatchObject({ gateway_submit_state: "queued", status: "pending" });
  }, BOOT_MS);
});

describe("267 (7) — the same payment twice moves nothing; a second payment goes back", () => {
  it("answers a duplicate truthfully and refunds a second charge against itself", async () => {
    const partner = await person("mentor");
    const learner = await person("learner");
    const k = await oneSeatClass(partner, { capacity: 5, inDays: 6 });
    await owner(`insert into public.session_participants (session_id, user_id, seat_status, reserved_until)
                 values ($1::uuid, $2::uuid, 'reserved', now() + interval '10 minutes')`, [k, learner]);
    const t = tag();
    const o = String((await owner(
      `insert into public.payment_orders (session_id, learner_id, payer_user_id, mentor_id, gateway_order_id, gateway,
                                          amount_paise, platform_fee_paise, mentor_amount_paise, status)
       values ($1::uuid, $2::uuid, $2::uuid, $3::uuid, $4, 'razorpay', 10000, 0, 10000, 'attempted') returning id`,
      [k, learner, partner, `order_267d${t}`]))[0]!.id);

    expect(value(await capture(`evt_267d1${t}`, `order_267d${t}`, `pay_267d1${t}`)).seated).toBe(true);
    expect(value(await capture(`evt_267d2${t}`, `order_267d${t}`, `pay_267d1${t}`, "order.paid")))
      .toMatchObject({ duplicate: true, moved_money: false });

    const second = value(await capture(`evt_267d3${t}`, `order_267d${t}`, `pay_267d2${t}`));
    expect(second).toMatchObject({ second_capture: true, moved_money: true, duplicate: false });
    const refund = (await owner(
      `select id, reason_code, gateway_payment_id, amount_paise, status from public.refunds where order_id = $1::uuid`, [o]))[0]!;
    expect(refund).toMatchObject({ reason_code: "duplicate_charge", gateway_payment_id: `pay_267d2${t}`, amount_paise: 10000 });
    expect(value(await capture(`evt_267d4${t}`, `order_267d${t}`, `pay_267d2${t}`, "order.paid")).duplicate).toBe(true);

    await owner(`update public.refunds set next_gateway_submit_at = timestamptz '2000-01-01 00:00:00+00' where id = $1::uuid`, [String(refund.id)]);
    const claim = await run(service, "select c.refund_id, c.gateway_payment_id from public.claim_refunds_due_for_submission(500) c");
    expect(claim.rows!.find((r) => String(r.refund_id) === String(refund.id))?.gateway_payment_id).toBe(`pay_267d2${t}`);

    expect((await run(service, "select public.record_refund_gateway_result($1::uuid, $2, true, null)",
      [String(refund.id), `rfnd_267d${t}`])).error).toBeNull();
    const processed = await run(service, `select public.record_payment_event($1, null, 'refund.processed', 10000, true, $2::jsonb) as r`,
      [`evt_267d5${t}`, JSON.stringify({ payload: { refund: { entity: { id: `rfnd_267d${t}`, payment_id: `pay_267d2${t}` } } } })]);
    expect(processed.error).toBeNull();
    const order = (await owner(`select refunded_paise, status, gateway_payment_id from public.payment_orders where id = $1::uuid`, [o]))[0]!;
    expect(order).toMatchObject({ refunded_paise: 0, status: "paid_held", gateway_payment_id: `pay_267d1${t}` });
    expect((await owner(`select status from public.refunds where id = $1::uuid`, [String(refund.id)]))[0]!.status).toBe("processed");
  }, BOOT_MS);
});
