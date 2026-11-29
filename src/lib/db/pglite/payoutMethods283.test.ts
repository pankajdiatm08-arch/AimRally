/**
 * ═══════════════════════════════════════════════════════════════════════
 *  283 — A PAYOUT IS PAID THE WAY IT WAS RELEASED, AND THE GST LIMIT IS WATCHED
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  Real Postgres, the real money functions, as real finance staff.
 *
 *    1  ROUTE IS UNCHANGED. The pre-283 bodies are rebuilt from the
 *       migration's own anchored edits (each one reversed) and run beside
 *       the current ones on identical fixtures: the same amounts, rows,
 *       order status, audit metadata and refusals.
 *    2  MANUAL waits instead of a transfer, needs no linked account, and is
 *       recorded by finance only — never at the wrong amount, never under a
 *       reference already used, never by the partner themselves — once,
 *       idempotently, with an audit row; the partner then sees it paid.
 *    3  STICKY: a payout keeps the method it was released under.
 *    4  AUTOMATIC: the schedule and the hold (a pending refund, an open
 *       dispute) decide what the service role may claim; only route
 *       payouts are claimed by the Route retry.
 *    5  THE GST TRACKER sums captures minus refunds in the Indian financial
 *       year, in paise, and refuses anyone without the finance scope.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

const service: SessionContext = { role: "service_role", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });
const BOOT_MS = 600_000;
const TRACK = "bpsc";
const DOMAIN = "payouts283-test.invalid";
const MIGRATION = join(process.cwd(), "supabase", "migrations",
  "283_a_payout_is_paid_the_way_it_was_released_and_the_gst_limit_is_watched.sql");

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
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

async function person(role: "learner" | "mentor", name: string = role): Promise<string> {
  const uid = randomUUID();
  await owner(`insert into auth.users (id) values ($1::uuid) on conflict (id) do nothing`, [uid]);
  await owner(`insert into public.profiles (id, full_name) values ($1::uuid, $2)
               on conflict (id) do update set full_name = excluded.full_name`, [uid, `283 ${name} ${uid.slice(0, 4)}`]);
  await owner(`insert into public.role_memberships (user_id, role, status) values ($1::uuid, $2, 'active')
               on conflict (user_id, role) do nothing`, [uid, role]);
  return uid;
}

async function staff(scopes: string[]): Promise<string> {
  const granter = randomUUID();
  const uid = randomUUID();
  for (const [id, name] of [[granter, "granter"], [uid, scopes.join("+")]] as const) {
    await owner(`insert into auth.users (id) values ($1::uuid) on conflict (id) do nothing`, [id]);
    await owner(`insert into public.profiles (id, full_name, email, is_internal) values ($1::uuid, $2, $3, true)
                 on conflict (id) do update set full_name = excluded.full_name, email = excluded.email, is_internal = true`,
      [id, `283 ${name}`, `${id.slice(-6)}@${DOMAIN}`]);
  }
  await owner(`insert into public.role_memberships (user_id, role, status, granted_by) values ($1::uuid, 'admin', 'active', $2::uuid)
               on conflict (user_id, role) do update set status = 'active', granted_by = excluded.granted_by`, [uid, granter]);
  await owner(`insert into public.admin_profiles (user_id, granted_by, scopes) values ($1::uuid, $2::uuid, $3::text[])
               on conflict (user_id) do update set scopes = excluded.scopes, granted_by = excluded.granted_by`, [uid, granter, scopes]);
  return uid;
}

let FINANCE = "";
let VERIF = "";

type Fixture = { order: string; partner: string; session: string; learner: string };

/**
 * A completed class of `price`, one paid order. `stages` milestones (none:
 * a single class). The partner's linked account is KYC-verified unless
 * `kyc` is false; `held` puts a recovery hold on it; `co` adds an accepted
 * co-mentor with that share, KYC-verified unless `co.kyc` is false.
 */
async function paidClass(opts: {
  price: number; kyc?: boolean; held?: boolean; stages?: number; co?: { bps: number; kyc: boolean }; partner?: string;
}): Promise<Fixture & { coMentor: string | null }> {
  const partner = opts.partner ?? await person("mentor", "partner");
  const learner = await person("learner");
  const t = tag();
  if (opts.kyc !== false) {
    await owner(`insert into public.payout_accounts (user_id, gateway_account_ref, kyc_status, payouts_held, hold_reason)
                 values ($1::uuid, $2, 'verified', $3, $4)`,
      [partner, `acc_283${t}`, opts.held === true, opts.held ? "open recovery case" : null]);
  }
  const session = String((await owner(
    `insert into public.sessions (mentor_id, title, vertical_key, price_paise, mode, language, scheduled_at,
                                  duration_minutes, timezone, floor_learners, capacity, status)
     values ($1::uuid, '283 class', $2, $3, 'video', 'en', now() + interval '1 day',
             60, 'Asia/Kolkata', 1, 5, 'scheduled') returning id`, [partner, TRACK, opts.price]))[0]!.id);
  for (let i = 1; i <= (opts.stages ?? 0); i++) {
    await owner(`insert into public.session_deliverables (session_id, label, sort_order, tranche) values ($1::uuid, $2, $3, $3 + 1)`,
      [session, `283 stage ${i}`, i - 1]);
  }
  let coMentor: string | null = null;
  if (opts.co) {
    coMentor = await person("mentor", "co-mentor");
    if (opts.co.kyc) {
      await owner(`insert into public.payout_accounts (user_id, gateway_account_ref, kyc_status) values ($1::uuid, $2, 'verified')`,
        [coMentor, `acc_283c${t}`]);
    }
    await owner(`insert into public.session_co_mentors (session_id, mentor_id, share_bps, accepted_at) values ($1::uuid, $2::uuid, $3, now())`,
      [session, coMentor, opts.co.bps]);
  }
  await owner(`insert into public.session_participants (session_id, user_id, seat_status) values ($1::uuid, $2::uuid, 'confirmed')`,
    [session, learner]);
  const order = String((await owner(
    `insert into public.payment_orders (session_id, learner_id, payer_user_id, mentor_id, gateway_order_id, gateway_payment_id,
                                        gateway, amount_paise, platform_fee_paise, mentor_amount_paise, status, paid_at)
     values ($1::uuid, $2::uuid, $2::uuid, $3::uuid, $4, $5, 'razorpay', $6, 0, $6, 'paid_held', now()) returning id`,
    [session, learner, partner, `order_283${t}`, `pay_283${t}`, opts.price]))[0]!.id);
  await owner(`update public.sessions set scheduled_at = now() - interval '3 hours' where id = $1::uuid`, [session]);
  await owner(`update public.sessions set status = 'live' where id = $1::uuid`, [session]);
  await owner(`update public.sessions set status = 'completed', completed_at = now() - interval '2 hours' where id = $1::uuid`, [session]);
  return { order, partner, session, learner, coMentor };
}

const setMethod = (method: string) =>
  run(as(FINANCE), "select public.admin_set_payout_method($1, $2) as r", [method, `283 test: ${method}`]);
const releaseAs = (who: string, order: string, n = 1, fn = "release_split_payout") =>
  run(as(who), `select public.${fn}($1::uuid, $2) as r`, [order, n]);
const payoutsOf = (order: string) =>
  owner(`select id, mentor_id, amount_paise, tranche, status, payout_method, gateway_payout_id, attempts, net_paise
           from public.payouts where order_id = $1::uuid order by mentor_id`, [order]);
const statusOf = async (order: string) =>
  String((await owner(`select status from public.payment_orders where id = $1::uuid`, [order]))[0]!.status);
const record = (who: string, payout: string, ref: string, paise: number, on = today()) =>
  run(as(who), "select public.record_manual_payout($1::uuid, $2, $3, $4::date) as r", [payout, ref, paise, on]);
const setUpi = (who: string, vpa: string) => run(as(who), "select public.set_my_payout_upi($1) as r", [vpa]);

beforeAll(async () => {
  await owner(`update public.verticals set enabled = true where key in ($1, 'general')`, [TRACK]);
  await owner(`insert into public.admin_email_domains (domain, note) values ($1, '283 pglite test') on conflict (domain) do nothing`, [DOMAIN]);
  FINANCE = await staff(["finance"]);
  VERIF = await staff(["verification"]);

  /*
   * The pre-283 bodies: every anchored edit the migration made, reversed,
   * compiled beside the current functions as `<fn>_pre283`. The split's
   * fall-through is pointed at the pre-283 single release too.
   */
  const sql = readFileSync(MIGRATION, "utf8");
  const edits = [...sql.matchAll(/anchored_edit\(\s*'([a-z_0-9]+)'\s*,\s*\$a\$([\s\S]*?)\$a\$\s*,\s*\$a\$([\s\S]*?)\$a\$\s*\)/g)]
    .map((m) => ({ fn: m[1]!, oldText: m[2]!, newText: m[3]! }));
  for (const fn of ["release_payout", "release_split_payout"]) {
    let def = String((await owner(`select pg_get_functiondef(p.oid) as d from pg_proc p
                                   where p.proname = $1 and p.pronamespace = 'public'::regnamespace`, [fn]))[0]!.d);
    for (const e of edits.filter((x) => x.fn === fn).reverse()) {
      expect(def.includes(e.newText), `${fn} carries 283's edit`).toBe(true);
      def = def.replace(e.newText, e.oldText);
    }
    expect(def).not.toContain("-- 283");
    def = def.replace(`FUNCTION public.${fn}(`, `FUNCTION public.${fn}_pre283(`)
             .replace("public.release_payout(p_order_id, p_tranche)", "public.release_payout_pre283(p_order_id, p_tranche)");
    await owner(def);
  }
}, BOOT_MS);

afterEach(async () => {
  await owner(`update public.payout_method_settings set method = 'route' where id`);
});

/** What a release left, minus the ids that differ between two runs. */
async function footprint(f: { order: string }, result: Outcome) {
  const audit = await owner(
    `select action, metadata from public.audit_log where actor_id = $1::uuid
        and (entity_id = $2 or entity_id in (select id::text from public.payouts where order_id = $2::uuid))
      order by id`, [FINANCE, f.order]);
  const scrub = (m: unknown) => {
    const o = { ...(json(m) as Record<string, unknown>) };
    for (const k of ["order_id", "payee_id", "order_mentor_id", "lead_id", "splits", "skipped"]) {
      if (k in o) o[k] = typeof o[k] === "object" ? (o[k] as unknown[]).length : "<id>";
    }
    return o;
  };
  // Each comparison uses a separate fixture, so mentor UUIDs differ. Sorting
  // the normalized, non-identity footprint avoids turning UUID generation
  // order into a false payout/KYC regression.
  const rows = (await payoutsOf(f.order)).map((p) => ({
    amount: p.amount_paise, tranche: p.tranche, status: p.status, method: p.payout_method,
    gateway: p.gateway_payout_id, attempts: p.attempts,
  })).sort((a, b) =>
    Number(a.amount) - Number(b.amount)
    || Number(a.tranche) - Number(b.tranche)
    || String(a.status).localeCompare(String(b.status))
    || String(a.method).localeCompare(String(b.method))
    || String(a.gateway).localeCompare(String(b.gateway))
    || Number(a.attempts) - Number(b.attempts)
  );
  return {
    error: result.error,
    keys: result.error === null ? Object.keys(value(result)).sort() : null,
    released: result.error === null ? (value(result).amount_paise ?? value(result).released_paise) : null,
    rows,
    orderStatus: await statusOf(f.order),
    audit: audit.map((a) => ({ action: a.action, metadata: scrub(a.metadata) })),
  };
}

describe("283 — route is the default and behaves exactly as before 283", () => {
  it("ships route, and a release under it matches the pre-283 functions on every fixture", async () => {
    const settings = value(await run(as(FINANCE), "select public.admin_payout_settings() as r"));
    expect(settings.method).toBe("route");

    const cases: Array<{ label: string; opts: Parameters<typeof paidClass>[0]; fn?: string }> = [
      { label: "a single class, KYC cleared", opts: { price: 50000 } },
      { label: "two stages, stage 1", opts: { price: 60000, stages: 2 } },
      { label: "no linked account", opts: { price: 40000, kyc: false } },
      { label: "a recovery hold", opts: { price: 40000, held: true } },
      { label: "a co-mentor without KYC is skipped", opts: { price: 80000, co: { bps: 2500, kyc: false } } },
      { label: "a co-mentor with KYC is paid", opts: { price: 80000, co: { bps: 2500, kyc: true } } },
      { label: "the unsplit door directly", opts: { price: 30000 }, fn: "release_payout" },
    ];
    for (const c of cases) {
      const now = await paidClass(c.opts);
      const before = await paidClass(c.opts);
      const fn = c.fn ?? "release_split_payout";
      const a = await footprint(now, await releaseAs(FINANCE, now.order, 1, fn));
      const b = await footprint(before, await releaseAs(FINANCE, before.order, 1, `${fn}_pre283`));
      expect(a, c.label).toEqual(b);
      for (const row of a.rows) expect(row.method, c.label).toBe("route");
    }
  }, BOOT_MS);

  it("under route a partner with no linked account is still KYC_REQUIRED, and the Route retry still claims route failures", async () => {
    const f = await paidClass({ price: 40000, kyc: false });
    expect((await releaseAs(FINANCE, f.order)).error).toMatch(/^KYC_REQUIRED/);

    const g = await paidClass({ price: 30000 });
    const released = value(await releaseAs(FINANCE, g.order));
    await run(service, "select public.record_payout_failure($1::uuid, 'gateway refused') as r", [released.payout_id]);
    await owner(`update public.payouts set next_retry_at = now() - interval '1 minute' where id = $1::uuid`, [released.payout_id]);
    const claimed = (await run(service, "select public.claim_payouts_for_retry(500) as r")).rows![0]!.r as unknown[];
    expect((claimed as Record<string, unknown>[]).map((r) => r.id)).toContain(released.payout_id);
  }, BOOT_MS);
});

describe("283 — manual: a released payout waits, and finance records it once", () => {
  it("waits as a manual payout, needs no linked account, and the Route retry never claims it", async () => {
    expect(value(await setMethod("manual"))).toMatchObject({ method: "manual", previous: "route", changed: true });
    const f = await paidClass({ price: 40000, kyc: false });
    const r = value(await releaseAs(FINANCE, f.order));
    expect(r).toMatchObject({ amount_paise: 40000, mentor_id: f.partner });
    const [p] = await payoutsOf(f.order);
    expect(p).toMatchObject({ status: "pending", payout_method: "manual", gateway_payout_id: null, attempts: 0 });
    expect(await statusOf(f.order)).toBe("released");

    // A failure recorded against it by mistake still never reaches the Route retry.
    await run(service, "select public.record_payout_failure($1::uuid, 'x') as r", [p!.id]);
    await owner(`update public.payouts set next_retry_at = now() - interval '1 minute' where id = $1::uuid`, [p!.id]);
    const claimed = (await run(service, "select public.claim_payouts_for_retry(500) as r")).rows![0]!.r as Record<string, unknown>[];
    expect(claimed.map((x) => x.id)).not.toContain(p!.id);

    // A recovery case holds it off Route too, where no linked-account row carries the flag.
    const held = await paidClass({ price: 30000, kyc: false });
    const cb = await owner(`insert into public.chargebacks (order_id, gateway_chargeback_id, amount_paise, reason)
                            values ($1::uuid, $2, 30000, '283 chargeback') returning id`, [f.order, `chb_283${tag()}`]);
    await owner(`insert into public.recovery_cases (mentor_id, chargeback_id, amount_paise, exposure_paise)
                 values ($1::uuid, $2::uuid, 30000, 30000)`, [held.partner, cb[0]!.id]);
    expect((await releaseAs(FINANCE, held.order)).error).toMatch(/^PAYOUTS_HELD/);
    expect(await payoutsOf(held.order)).toHaveLength(0);
  }, BOOT_MS);

  it("refuses the wrong amount, a used reference, the wrong scope and the partner; records once; audits; the partner sees it paid", async () => {
    await setMethod("manual");
    const f = await paidClass({ price: 45000, kyc: false });
    const payout = String(value(await releaseAs(FINANCE, f.order)).payout_id);
    const ref = `UTR283${tag().toUpperCase()}`;

    // Positive first: the queue shows it, waiting on the partner's UPI ID.
    const queue = (await run(as(FINANCE), "select * from public.admin_payouts_to_pay(500)")).rows!;
    const row = queue.find((q) => q.payout_id === payout);
    expect(row).toMatchObject({ owed_paise: 45000, vpa: null, mentor_id: f.partner });
    expect(row!.hold_reasons).toEqual([]);
    expect((await record(FINANCE, payout, ref, 45000)).error).toMatch(/^CONFLICT: the partner has not added a UPI ID/);

    // The partner adds a UPI ID; rule 9 refuses an account number and the ifsc.npci form.
    expect((await setUpi(f.partner, "123456789012345@sbi")).error).toMatch(/^VALIDATION_FAILED: that looks like a bank account number/);
    expect((await setUpi(f.partner, "abcde1234f@okaxis")).error).toMatch(/^VALIDATION_FAILED: that looks like a PAN/);
    expect((await setUpi(f.partner, "1234567890@SBIN0001234.ifsc.npci")).error).toMatch(/^VALIDATION_FAILED/);
    expect((await setUpi(f.learner, "learner283@okaxis")).error).toMatch(/^FORBIDDEN/);
    expect(value(await setUpi(f.partner, " Partner.283@OkAxis "))).toMatchObject({ vpa: "partner.283@okaxis", changed: true });
    expect(value(await run(as(f.partner), "select public.my_payout_setup() as r"))).toMatchObject({ vpa: "partner.283@okaxis", uses_upi: true });
    // Readable by the partner and finance; nobody else.
    expect((await run(as(f.partner), "select vpa from public.partner_payout_upi")).rows!.map((x) => x.vpa)).toEqual(["partner.283@okaxis"]);
    expect((await run(as(f.learner), "select vpa from public.partner_payout_upi where user_id = $1::uuid", [f.partner])).rows).toEqual([]);
    expect((await run(as(FINANCE), "select vpa from public.partner_payout_upi where user_id = $1::uuid", [f.partner])).rows).toHaveLength(1);

    // Refusals, each leaving the payout pending.
    expect((await record(FINANCE, payout, ref, 44999)).error).toMatch(/^AMOUNT_MISMATCH: the ledger owes 45000 paise/);
    expect((await record(VERIF, payout, ref, 45000)).error).toMatch(/^SCOPE_REQUIRED/);
    expect((await record(f.learner, payout, ref, 45000)).error).toBe("FORBIDDEN");
    expect((await record(FINANCE, payout, "ab", 45000)).error).toMatch(/^VALIDATION_FAILED/);
    expect((await record(FINANCE, payout, ref, 45000, "2999-01-01")).error).toMatch(/^VALIDATION_FAILED: the day it was paid cannot be in the future/);
    // A finance admin who is also a partner may not record a payment to themselves.
    await owner(`insert into public.role_memberships (user_id, role, status) values ($1::uuid, 'mentor', 'active')
                 on conflict (user_id, role) do update set status = 'active'`, [FINANCE]);
    const own = await paidClass({ price: 20000, kyc: false, partner: FINANCE });
    const ownPayout = value(await releaseAs(FINANCE, own.order));
    expect(ownPayout.mentor_id).toBe(FINANCE);
    expect(value(await setUpi(FINANCE, "finance.283@okaxis")).changed).toBe(true);
    expect((await record(FINANCE, String(ownPayout.payout_id), `SELF${ref}`, 20000)).error)
      .toMatch(/^FORBIDDEN: you cannot record a payment made to yourself/);
    expect((await payoutsOf(f.order))[0]).toMatchObject({ status: "pending" });
    expect(await owner(`select 1 from public.audit_log where entity_id = $1 and action = 'payout.manual_payment_recorded'`, [payout])).toHaveLength(0);

    // Recorded.
    const done = value(await record(FINANCE, payout, ref.toLowerCase(), 45000));
    expect(done).toMatchObject({ payout_id: payout, reference: ref, amount_paise: 45000, created: true });
    expect((await payoutsOf(f.order))[0]).toMatchObject({ status: "paid", payout_method: "manual" });
    const audit = await owner(`select actor_id, metadata from public.audit_log where entity_id = $1 and action = 'payout.manual_payment_recorded'`, [payout]);
    expect(audit).toHaveLength(1);
    expect(audit[0]!.actor_id).toBe(FINANCE);
    expect(json(audit[0]!.metadata)).toMatchObject({ reference: ref, amount_paise: 45000, paid_to_vpa: "partner.283@okaxis" });

    // Idempotent: the same payout and reference is the same record, and nothing more is written.
    const again = value(await record(FINANCE, payout, ref, 45000));
    expect(again).toMatchObject({ record_id: done.record_id, created: false });
    expect((await record(FINANCE, payout, ref, 1)).error).toMatch(/^AMOUNT_MISMATCH/);
    expect(await owner(`select 1 from public.manual_payout_payments where payout_id = $1::uuid`, [payout])).toHaveLength(1);
    expect(await owner(`select 1 from public.audit_log where entity_id = $1 and action = 'payout.manual_payment_recorded'`, [payout])).toHaveLength(1);
    // A second reference for the same payout, and the same reference for another payout, are refused.
    expect((await record(FINANCE, payout, `${ref}X`, 45000)).error).toMatch(/^CONFLICT: this payout is already recorded as paid/);
    const other = await paidClass({ price: 45000, kyc: false });
    const otherPayout = String(value(await releaseAs(FINANCE, other.order)).payout_id);
    expect((await record(FINANCE, otherPayout, ref, 45000)).error).toMatch(/^CONFLICT: that reference is already recorded against another payout/);
    // The record is append-only.
    expect((await run(service, "update public.manual_payout_payments set amount_paise = 1 where payout_id = $1::uuid", [payout])).error)
      .toMatch(/FORBIDDEN|permission/);

    // The partner sees it paid, with the day and the reference's last four.
    const mine = (await run(as(f.partner), "select id, status, paid_at from public.payouts where order_id = $1::uuid", [f.order])).rows!;
    expect(mine).toHaveLength(1);
    expect(mine[0]!.status).toBe("paid");
    const receipts = (await run(as(f.partner), "select * from public.my_payout_receipts()")).rows!;
    expect(receipts).toEqual([expect.objectContaining({ payout_id: payout, payout_method: "manual", reference_last4: ref.slice(-4) })]);
    expect((await run(as(f.learner), "select * from public.my_payout_receipts()")).rows).toEqual([]);
    // Earnings read it as paid this financial year.
    const fy = String((await owner("select public.indian_financial_year_at(now()) as fy"))[0]!.fy);
    const statement = value(await run(as(f.partner), "select public.earnings_statement($1::uuid, $2) as r", [f.partner, fy]));
    expect(statement.net_paise).toBe(45000);
    // History shows it to finance.
    const history = (await run(as(FINANCE), "select * from public.admin_manual_payout_history(500)")).rows!;
    expect(history.find((h) => h.payout_id === payout)).toMatchObject({ reference: ref, amount_paise: 45000, paid_to_vpa: "partner.283@okaxis" });
    expect((await run(as(VERIF), "select * from public.admin_manual_payout_history(5)")).error).toMatch(/^SCOPE_REQUIRED/);
  }, BOOT_MS);

  it("a route payout cannot be recorded by hand, and a manual one cannot be completed as a gateway transfer", async () => {
    const r = await paidClass({ price: 30000 });
    const routePayout = String(value(await releaseAs(FINANCE, r.order)).payout_id);
    await setUpi(r.partner, "route.283@okaxis");
    expect((await record(FINANCE, routePayout, `UTR283R${tag()}`, 30000)).error).toMatch(/^CONFLICT: this payout was released to be paid by route/);

    await setMethod("manual");
    const m = await paidClass({ price: 30000, kyc: false });
    const manualPayout = String(value(await releaseAs(FINANCE, m.order)).payout_id);
    expect((await run(service, "select public.record_payout_gateway_success($1::uuid, $2) as r", [manualPayout, `trf_283${tag()}`])).error)
      .toMatch(/^CONFLICT/);
    expect((await payoutsOf(m.order))[0]).toMatchObject({ status: "pending", gateway_payout_id: null });
  }, BOOT_MS);
});

describe("283 — a payout keeps the method it was released under", () => {
  it("survives the setting changing both ways, and its column cannot be rewritten", async () => {
    const a = await paidClass({ price: 30000 });
    const routePayout = String(value(await releaseAs(FINANCE, a.order)).payout_id);
    await setMethod("manual");
    const b = await paidClass({ price: 30000, kyc: false });
    const manualPayout = String(value(await releaseAs(FINANCE, b.order)).payout_id);
    await setMethod("route");

    const methods = await owner(`select id, payout_method from public.payouts where id in ($1::uuid, $2::uuid)`, [routePayout, manualPayout]);
    expect(Object.fromEntries(methods.map((m) => [m.id, m.payout_method]))).toEqual({ [routePayout]: "route", [manualPayout]: "manual" });
    expect((await run(service, "update public.payouts set payout_method = 'route' where id = $1::uuid", [manualPayout])).error)
      .toMatch(/^CONFLICT: a payout keeps the method/);

    // The switch is finance's, with a reason, and audited.
    expect((await run(as(VERIF), "select public.admin_set_payout_method('manual', 'not mine to change') as r")).error).toMatch(/^SCOPE_REQUIRED/);
    expect((await run(as(FINANCE), "select public.admin_set_payout_method('manual', '') as r")).error).toMatch(/^REASON_REQUIRED/);
    expect((await run(as(FINANCE), "select public.admin_set_payout_method('cash', 'no such method') as r")).error).toMatch(/^VALIDATION_FAILED/);
    const changes = await owner(`select metadata from public.audit_log where actor_id = $1::uuid and action = 'payout.method_changed' order by id`, [FINANCE]);
    expect(changes.slice(-2).map((c) => json(c.metadata))).toEqual([{ from: "route", to: "manual" }, { from: "manual", to: "route" }]);
  }, BOOT_MS);

  it("fails closed when the setting cannot be read: nothing is released", async () => {
    const f = await paidClass({ price: 30000 });
    // The row cannot be deleted; with it gone (by a superuser), the release refuses.
    expect((await run(service, "delete from public.payout_method_settings")).error).toMatch(/FORBIDDEN|permission/);
    await withSession(service, async (sql) => {
      await sql.exec("reset role");
      await sql.exec("alter table public.payout_method_settings disable trigger trg_payout_method_settings_kept");
      await sql.exec("delete from public.payout_method_settings");
      // Claims before the role, as withSession does.
      await sql.query("select set_config('request.jwt.claim.sub', $1, true)", [FINANCE]);
      await sql.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: FINANCE, role: "authenticated" })]);
      await sql.exec(`set local role authenticated`);
      let refused = "";
      try { await sql.query("select public.release_split_payout($1::uuid, 1)", [f.order]); } catch (e) { refused = String((e as Error).message); }
      expect(refused).toMatch(/^CONFIGURATION_REQUIRED: the payout method cannot be read/);
      // Roll the whole session back: the row and the trigger come back with it.
      throw new Error("rollback-283");
    }).catch((e) => { if (!String(e).includes("rollback-283")) throw e; });
    expect(value(await run(as(FINANCE), "select public.admin_payout_settings() as r")).method).toBe("route");
    expect(await payoutsOf(f.order)).toHaveLength(0);
  }, BOOT_MS);
});

describe("283 — automatic: the schedule and the hold decide what may be claimed", () => {
  it("claims a due, unheld payout with a UPI ID; holds one with a pending refund or an open dispute; waits for the schedule", async () => {
    await run(as(FINANCE), "select public.admin_set_automatic_payout_schedule('after_class', 1, 0, '283 test: pay at once') as r");
    await setMethod("automatic");

    const due = await paidClass({ price: 30000, kyc: false });
    const refunded = await paidClass({ price: 30000, kyc: false });
    const disputed = await paidClass({ price: 60000, kyc: false, stages: 2 });
    const noUpi = await paidClass({ price: 30000, kyc: false });
    for (const f of [due, refunded, disputed]) await setUpi(f.partner, `p${tag()}@okaxis`);

    const pDue = String(value(await releaseAs(FINANCE, due.order)).payout_id);
    const pRefund = String(value(await releaseAs(FINANCE, refunded.order)).payout_id);
    const pDispute = String(value(await releaseAs(FINANCE, disputed.order, 1)).payout_id);
    const pNoUpi = String(value(await releaseAs(FINANCE, noUpi.order)).payout_id);
    for (const p of [pDue, pRefund, pDispute, pNoUpi]) {
      expect((await owner(`select payout_method, status from public.payouts where id = $1::uuid`, [p]))[0]).toEqual({ payout_method: "automatic", status: "pending" });
    }
    await owner(`insert into public.refunds (order_id, amount_paise, reason, status) values ($1::uuid, 1000, '283 pending refund', 'pending')`, [refunded.order]);
    await owner(`insert into public.session_disputes (session_id, tranche, status) values ($1::uuid, 2, 'open')`, [disputed.session]);

    const queue = (await run(as(FINANCE), "select * from public.automatic_payout_queue(500)")).rows!;
    const q = (id: string) => queue.find((r) => r.payout_id === id)!;
    expect(q(pDue)).toMatchObject({ is_due: true, has_upi: true, hold_reasons: [] });
    expect(q(pRefund).hold_reasons).toEqual(["a refund request is open on this order"]);
    expect(q(pDispute).hold_reasons).toEqual(["a dispute is open on this class"]);
    expect(q(pNoUpi)).toMatchObject({ has_upi: false });
    expect((await run(as(VERIF), "select * from public.automatic_payout_queue(5)")).error).toMatch(/^SCOPE_REQUIRED/);

    // Only the service role claims, and only what is due, unheld and payable.
    expect((await run(as(FINANCE), "select public.claim_due_automatic_payouts(500) as r")).error).toBe("FORBIDDEN");
    const claimed = ((await run(service, "select public.claim_due_automatic_payouts(500) as r")).rows![0]!.r as Record<string, unknown>[]);
    const ids = claimed.map((c) => c.payout_id);
    expect(ids).toContain(pDue);
    expect(ids).not.toContain(pRefund);
    expect(ids).not.toContain(pDispute);
    expect(ids).not.toContain(pNoUpi);
    expect(claimed.find((c) => c.payout_id === pDue)).toMatchObject({ owed_paise: 30000 });
    expect((await owner(`select status from public.payouts where id = $1::uuid`, [pDue]))[0]!.status).toBe("processing");
    // Claimed once: a second sweep does not take it again.
    const second = ((await run(service, "select public.claim_due_automatic_payouts(500) as r")).rows![0]!.r as Record<string, unknown>[]);
    expect(second.map((c) => c.payout_id)).not.toContain(pDue);

    // The refund settles: the hold lifts and it is claimed.
    await owner(`update public.refunds set status = 'processed', processed_at = now() where order_id = $1::uuid`, [refunded.order]);
    const third = ((await run(service, "select public.claim_due_automatic_payouts(500) as r")).rows![0]!.r as Record<string, unknown>[]);
    expect(third.map((c) => c.payout_id)).toContain(pRefund);

    // A weekly schedule on a day still ahead: not due, not claimed.
    const istDow = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
      .indexOf(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Kolkata", weekday: "short" }).format(new Date())) + 1;
    const tomorrow = (istDow % 7) + 1;
    await run(as(FINANCE), "select public.admin_set_automatic_payout_schedule('weekly', $1, 0, '283 test: weekly') as r", [tomorrow]);
    const later = await paidClass({ price: 30000, kyc: false });
    await setUpi(later.partner, `l${tag()}@okaxis`);
    const pLater = String(value(await releaseAs(FINANCE, later.order)).payout_id);
    const laterRow = (await run(as(FINANCE), "select * from public.automatic_payout_queue(500)")).rows!.find((r) => r.payout_id === pLater)!;
    expect(laterRow.is_due).toBe(false);
    const fourth = ((await run(service, "select public.claim_due_automatic_payouts(500) as r")).rows![0]!.r as Record<string, unknown>[]);
    expect(fourth.map((c) => c.payout_id)).not.toContain(pLater);
    await run(as(FINANCE), "select public.admin_set_automatic_payout_schedule('weekly', 1, 7, '283 test: back to the default') as r");
  }, BOOT_MS);
});

describe("283 — the GST limit tracker", () => {
  /** An order captured at `paidAt` on a class that has not happened. */
  async function captured(paise: number, paidAt: string): Promise<string> {
    const partner = await person("mentor");
    const learner = await person("learner");
    const t = tag();
    const session = String((await owner(
      `insert into public.sessions (mentor_id, title, vertical_key, price_paise, mode, language, scheduled_at,
                                    duration_minutes, timezone, floor_learners, capacity, status)
       values ($1::uuid, '283 gst class', $2, $3, 'video', 'en', now() + interval '20 days', 60, 'Asia/Kolkata', 1, 5, 'scheduled')
       returning id`, [partner, TRACK, paise]))[0]!.id);
    await owner(`insert into public.session_participants (session_id, user_id, seat_status) values ($1::uuid, $2::uuid, 'confirmed')`, [session, learner]);
    return String((await owner(
      `insert into public.payment_orders (session_id, learner_id, payer_user_id, mentor_id, gateway_order_id, gateway_payment_id,
                                          gateway, amount_paise, platform_fee_paise, mentor_amount_paise, status, paid_at)
       values ($1::uuid, $2::uuid, $2::uuid, $3::uuid, $4, $5, 'razorpay', $6, 0, $6, 'paid_held', $7::timestamptz) returning id`,
      [session, learner, partner, `order_283g${t}`, `pay_283g${t}`, paise, paidAt]))[0]!.id);
  }
  const turnover = (on: string, who = FINANCE) => run(as(who), "select public.admin_gst_turnover($1::date) as r", [on]);

  it("sums captures minus refunds in the Indian financial year, warns at 75% and 90%, and only finance reads or sets it", async () => {
    // FY 2040-41 is empty of anything else. 31 March 23:30 IST belongs to 2039-40.
    await captured(5_000_000, "2040-03-31T23:30:00+05:30");
    const april = await captured(70_000_000, "2040-04-01T00:30:00+05:30");
    await owner(`insert into public.refunds (order_id, amount_paise, reason, status, processed_at)
                 values ($1::uuid, 1000000, '283 refund', 'processed', '2040-04-02T10:00:00+05:30')`, [april]);
    // A refund still pending is not subtracted.
    await owner(`insert into public.refunds (order_id, amount_paise, reason, status) values ($1::uuid, 2000000, '283 pending', 'pending')`, [april]);

    const fy = value(await turnover("2040-06-01"));
    expect(fy).toMatchObject({
      financial_year: "2040-41", from_date: "2040-04-01", to_date: "2041-03-31",
      captured_paise: 70_000_000, refunded_paise: 1_000_000, net_paise: 69_000_000, threshold_paise: 200_000_000,
      used_bps: 3450, level: "ok",
    });
    expect(value(await turnover("2040-03-31"))).toMatchObject({ financial_year: "2039-40", captured_paise: 5_000_000, refunded_paise: 0 });

    // A special-category state sets 10 lakh: 69 of 100 lakh-paise is under 75%; one more capture passes 75%, then 90%.
    expect((await run(as(VERIF), "select public.admin_set_gst_threshold(100000000, 'not mine to set') as r")).error).toMatch(/^SCOPE_REQUIRED/);
    expect((await run(as(FINANCE), "select public.admin_set_gst_threshold(100, 'too small to be real') as r")).error).toMatch(/^VALIDATION_FAILED/);
    expect(value(await run(as(FINANCE), "select public.admin_set_gst_threshold(100000000, '283 test: special-category state') as r")))
      .toMatchObject({ threshold_paise: 100_000_000, previous_paise: 200_000_000 });
    expect(await owner(`select 1 from public.audit_log where actor_id = $1::uuid and action = 'gst.threshold_changed'`, [FINANCE])).toHaveLength(1);
    expect(value(await turnover("2040-06-01"))).toMatchObject({ used_bps: 6900, level: "ok" });
    await captured(7_000_000, "2040-05-01T12:00:00+05:30");
    expect(value(await turnover("2040-06-01"))).toMatchObject({ net_paise: 76_000_000, used_bps: 7600, level: "warning" });
    await captured(15_000_000, "2040-05-02T12:00:00+05:30");
    expect(value(await turnover("2040-06-01"))).toMatchObject({ net_paise: 91_000_000, used_bps: 9100, level: "urgent" });

    // Nobody without the finance scope reads it.
    const learner = await person("learner");
    expect((await turnover("2040-06-01", VERIF)).error).toMatch(/^SCOPE_REQUIRED/);
    expect((await turnover("2040-06-01", learner)).error).toBe("FORBIDDEN");
    await run(as(FINANCE), "select public.admin_set_gst_threshold(200000000, '283 test: back to 20 lakh') as r");
  }, BOOT_MS);
});
