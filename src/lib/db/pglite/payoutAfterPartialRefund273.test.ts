/**
 * ═══════════════════════════════════════════════════════════════════════
 *  273 — A PARTNER IS PAID WHAT IS OWED AFTER A PARTIAL REFUND
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  Real Postgres, the real money functions, as real finance staff.
 *
 *    1  60000 captured, stage 1 paid 10000, then 20000 refunded: stage 2
 *       pays exactly 30000, the order ends `released`, and a second attempt
 *       moves nothing. Before 273 the stage was refused CONFLICT because a
 *       refund leaves the order `partially_refunded`.
 *    2  the release console lists the partly refunded order.
 *    3  payout_eligibility RETURNS "no milestone has been delivered yet"
 *       instead of raising 22P02 (213's `text[] || 'literal'`).
 *    4  a `paid_held` order with no refund releases exactly as before 273.
 *    5  an unsigned webhook leaves one forensic row and does not consume
 *       its event id.
 *    6  a resolution note needs five words, not ten characters.
 *
 *  Reverting 273 fails 1, 2, 3, 5 and 6; 4 is the unchanged-path guard.
 */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

const service: SessionContext = { role: "service_role", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });
const BOOT_MS = 300_000;
const TRACK = "bpsc";
const DOMAIN = "refund273-test.invalid";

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

const tag = () => randomUUID().replace(/-/g, "").slice(0, 12);

async function person(role: "learner" | "mentor"): Promise<string> {
  const uid = randomUUID();
  await owner(`insert into auth.users (id) values ($1::uuid) on conflict (id) do nothing`, [uid]);
  await owner(`insert into public.profiles (id, full_name) values ($1::uuid, $2)
               on conflict (id) do update set full_name = excluded.full_name`, [uid, `273 ${uid.slice(0, 4)}`]);
  await owner(`insert into public.role_memberships (user_id, role, status) values ($1::uuid, $2, 'active')
               on conflict (user_id, role) do nothing`, [uid, role]);
  return uid;
}

let FINANCE = "";

beforeAll(async () => {
  await owner(`update public.verticals set enabled = true where key in ($1, 'general')`, [TRACK]);
  // Staff the way 005's trigger demands — not by switching it off.
  const granter = randomUUID();
  FINANCE = randomUUID();
  for (const [uid, name] of [[granter, "granter"], [FINANCE, "finance"]] as const) {
    await owner(`insert into auth.users (id) values ($1::uuid) on conflict (id) do nothing`, [uid]);
    await owner(`insert into public.profiles (id, full_name) values ($1::uuid, $2) on conflict (id) do nothing`, [uid, `273 ${name}`]);
  }
  await owner(`insert into public.admin_email_domains (domain, note) values ($1, '273 pglite test') on conflict (domain) do nothing`, [DOMAIN]);
  for (const uid of [granter, FINANCE]) {
    await owner(`update public.profiles set email = $2, is_internal = true where id = $1::uuid`, [uid, `${uid.slice(-4)}@${DOMAIN}`]);
  }
  await owner(`insert into public.role_memberships (user_id, role, status, granted_by) values ($1::uuid, 'admin', 'active', $2::uuid)
               on conflict (user_id, role) do update set status = 'active', granted_by = excluded.granted_by`, [FINANCE, granter]);
  await owner(`insert into public.admin_profiles (user_id, granted_by, scopes) values ($1::uuid, $2::uuid, array['finance']::text[])
               on conflict (user_id) do update set scopes = excluded.scopes, granted_by = excluded.granted_by`, [FINANCE, granter]);
}, BOOT_MS);

/** A completed two-stage class of `price`, one paid order, the partner KYC-verified. */
async function twoStageOrder(price: number): Promise<{ order: string; partner: string }> {
  const partner = await person("mentor");
  const learner = await person("learner");
  const t = tag();
  await owner(`insert into public.payout_accounts (user_id, gateway_account_ref, kyc_status) values ($1::uuid, $2, 'verified')`,
    [partner, `acc_273${t}`]);
  const k = String((await owner(
    `insert into public.sessions (mentor_id, title, vertical_key, price_paise, mode, language, scheduled_at,
                                  duration_minutes, timezone, floor_learners, capacity, status)
     values ($1::uuid, '273 two-stage class', $2, $3, 'video', 'en', now() + interval '1 day',
             60, 'Asia/Kolkata', 1, 5, 'scheduled') returning id`, [partner, TRACK, price]))[0]!.id);
  await owner(`insert into public.session_deliverables (session_id, label, sort_order, tranche)
               values ($1::uuid, '273 stage one', 0, 1), ($1::uuid, '273 stage two', 1, 2)`, [k]);
  await owner(`insert into public.session_participants (session_id, user_id, seat_status) values ($1::uuid, $2::uuid, 'confirmed')`,
    [k, learner]);
  const order = String((await owner(
    `insert into public.payment_orders (session_id, learner_id, payer_user_id, mentor_id, gateway_order_id, gateway_payment_id,
                                        gateway, amount_paise, platform_fee_paise, mentor_amount_paise, status, paid_at)
     values ($1::uuid, $2::uuid, $2::uuid, $3::uuid, $4, $5, 'razorpay', $6, 0, $6, 'paid_held', now()) returning id`,
    [k, learner, partner, `order_273${t}`, `pay_273${t}`, price]))[0]!.id);
  await owner(`update public.sessions set scheduled_at = now() - interval '3 hours' where id = $1::uuid`, [k]);
  await owner(`update public.sessions set status = 'live' where id = $1::uuid`, [k]);
  await owner(`update public.sessions set status = 'completed', completed_at = now() - interval '2 hours' where id = $1::uuid`, [k]);
  return { order, partner };
}

const paidOut = async (order: string): Promise<number> =>
  Number((await owner(`select coalesce(sum(amount_paise), 0)::int as n from public.payouts where order_id = $1::uuid`, [order]))[0]!.n);
const statusOf = async (order: string): Promise<string> =>
  String((await owner(`select status from public.payment_orders where id = $1::uuid`, [order]))[0]!.status);
const release = (order: string, n: number) =>
  run(as(FINANCE), "select public.release_split_payout($1::uuid, $2) as r", [order, n]);

describe("273 — a partner is paid what is owed after a partial refund", () => {
  it("pays stage 2 exactly 30000 after 10000 paid and 20000 refunded, releases, and moves nothing after", async () => {
    const { order, partner } = await twoStageOrder(60000);
    await owner(`insert into public.payouts (mentor_id, session_id, order_id, amount_paise, tranche, status, paid_at)
                 select $2::uuid, session_id, id, 10000, 1, 'paid', now() from public.payment_orders where id = $1::uuid`,
      [order, partner]);
    await owner(`update public.payment_orders set refunded_paise = 20000, status = 'partially_refunded' where id = $1::uuid`, [order]);

    // The release console shows it (before 273 it vanished from the screen).
    const listed = await run(as(FINANCE), "select order_id from public.admin_releasable_orders(500)");
    expect(listed.error).toBeNull();
    expect((listed.rows ?? []).map((r) => String(r.order_id))).toContain(order);

    expect(value(await release(order, 2))).toMatchObject({ amount_paise: 30000, mentor_id: partner });
    expect(await paidOut(order)).toBe(40000);
    expect(await statusOf(order)).toBe("released");

    const again = await release(order, 2);
    expect(again.error).not.toBeNull();
    expect(await paidOut(order)).toBe(40000);
  }, BOOT_MS);

  it("payout_eligibility returns the undelivered-milestone reason instead of raising 22P02", async () => {
    const { order } = await twoStageOrder(60000);
    const r = await run(as(FINANCE), "select public.payout_eligibility($1::uuid) as r", [order]);
    expect(r.error).toBeNull();
    const verdict = value(r);
    expect(verdict.blocked_by).toContain("no milestone has been delivered yet");
    expect(verdict.eligible).toBe(false);
  }, BOOT_MS);

  it("leaves a paid_held order with no refund exactly as before: stage 1 of 60000 pays 30000 and stays held", async () => {
    const { order } = await twoStageOrder(60000);
    expect(value(await release(order, 1))).toMatchObject({ amount_paise: 30000 });
    expect(await statusOf(order)).toBe("paid_held");
    expect(value(await release(order, 2))).toMatchObject({ amount_paise: 30000 });
    expect(await statusOf(order)).toBe("released");
    expect(await paidOut(order)).toBe(60000);
  }, BOOT_MS);
});

describe("273 — an unsigned webhook leaves a durable record", () => {
  it("writes one forensic row under a rejected:<id>:<uuid> key and leaves the claimed id unconsumed", async () => {
    const id = `evt_273t${tag()}`;
    const refused = await run(service, `select public.record_payment_event($1, null, 'payment.captured', 100, false, '{}'::jsonb) as r`, [id]);
    expect(refused.error).toMatch(/FORBIDDEN/);
    const res = value(await run(service, `select public.record_rejected_payment_event($1, 'payment.captured', 'signature invalid') as r`, [id]));
    expect(res).toMatchObject({ recorded: true, moved_money: false });
    const rows = await owner(
      `select external_event_id, signature_valid, order_id, amount_paise, payload, processed_at
         from public.payment_events where external_event_id like $1`, [`rejected:${id}:%`]);
    expect(rows).toHaveLength(1);
    expect(String(rows[0]!.external_event_id)).toMatch(new RegExp(`^rejected:${id}:[0-9a-f-]{36}$`));
    expect(rows[0]).toMatchObject({ signature_valid: false, order_id: null, amount_paise: null });
    expect(rows[0]!.processed_at).not.toBeNull();
    expect(await owner(`select 1 from public.payment_events where external_event_id = $1`, [id])).toHaveLength(0);
  }, BOOT_MS);
});

describe("273 — a resolution note must say what was checked", () => {
  it("refuses a two- or four-word note and lets a five-word note through the gate", async () => {
    for (const note of ["Looks fine", "checked it all fine", "   ok   ok   "]) {
      const r = await run(as(FINANCE), "select public.resolve_discrepancy($1::uuid, $2) as r", [randomUUID(), note]);
      expect(r.error, note).toMatch(/REASON_REQUIRED/);
    }
    // The gate runs before the lookup, so a random id separates the two.
    const ok = await run(as(FINANCE), "select public.resolve_discrepancy($1::uuid, $2) as r",
      [randomUUID(), "Checked the gateway statement; order captured."]);
    expect(ok.error).toMatch(/NOT_FOUND/);
  }, BOOT_MS);
});
