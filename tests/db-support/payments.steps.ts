/**
 * Steps for the money features, on either target:
 *
 *   tests/features/payments.feature         checkout, webhooks, split, invoices, payouts
 *   tests/features/payer-and-seats.feature  someone else pays (024)
 *   tests/features/reconciliation.feature   the daily comparison (021, 075)
 *   tests/features/tax.feature              GST on invoices, TDS on payouts (021, 203, 264, 266)
 *   tests/features/payouts.feature          releases, failures, retries (019, 020, 040, 207, 267)
 *
 * The doors are the ones the app uses, called the way it calls them:
 *
 *   checkout             `create_payment_order` as the learner — `startCheckout`
 *                        (src/lib/payments/service.ts:142) → `payments.createOrder`
 *   a gateway webhook    `record_payment_event` as the platform — `handleWebhook`
 *                        (service.ts:518) runs it on `serviceStore()`
 *   an invoice           `issue_invoice` as the platform — service.ts:583
 *   a staff refund       `request_refund` as finance staff, then the gateway's
 *                        answer (`record_refund_gateway_result`) and its signed
 *                        `refund.processed` event, as `submitQueuedRefund` and
 *                        the webhook do
 *   a release            `release_split_payout` as finance staff — `releasePayout`
 *                        (service.ts:1045) always goes through the split path
 *
 * ⚠️  THE GATEWAY ITSELF IS NOT HERE. Signature verification, the Razorpay
 *     order, the Route transfer — those are TypeScript and the provider. What
 *     this file drives is what Postgres does with what the provider said, so
 *     a signed event is `p_signature_valid = true`, exactly as `handleWebhook`
 *     passes it after `verifyWebhook`.
 *
 * ⚠️  CONCURRENCY IS NOT DEMONSTRATED. Both targets give a scenario one
 *     connection. "Concurrent captures never produce a gap" is asserted as
 *     its structural half: the series counter agrees with the invoices that
 *     exist for the year, and the uniques that refuse a duplicate are there.
 */
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { askAsAnon, askAsService, askAsUser, becomeUser, type DbWorld, type Rows } from "./dbWorld";
import {
  actAs, askAsPlatform, assertRefused, assertSucceeded, attemptAll, classId, flagOn, freshPerson,
  giveSeat, makeClass, me, personNamed, personOrNew, spec,
} from "./spec-helpers";

/* ── Scenario state this file keeps ─────────────────────────────────────── */

interface Order {
  id: string;
  amount: number;
  gatewayOrderId: string | null;
  paymentId: string | null;
  learner: string;
}

interface MoneyState {
  orders: Map<string, Order>;
  /** "the order" — the most recent. */
  current: string | null;
  /** Results of repeated calls (checkout twice, a webhook five times). */
  results: Record<string, unknown>[];
  errors: (string | null)[];
  /** A row snapshot taken before an action, for "unchanged". */
  before?: Record<string, unknown>;
  invoiceIds: string[];
  invoiceNumbers: string[];
  seriesBefore?: number;
  refundId?: string;
  eventId?: string;
}

const states = new WeakMap<DbWorld, MoneyState>();
function money(world: DbWorld): MoneyState {
  let s = states.get(world);
  if (!s) {
    s = { orders: new Map(), current: null, results: [], errors: [], invoiceIds: [], invoiceNumbers: [] };
    states.set(world, s);
  }
  return s;
}

/** `json` comes back parsed from one driver and as text from another. */
function json(value: unknown): Record<string, unknown> {
  if (typeof value === "string") return JSON.parse(value) as Record<string, unknown>;
  return (value ?? {}) as Record<string, unknown>;
}

/** A per-statement tag: PGlite scenarios share one schema, and gateway ids are unique. */
const tag = () => randomUUID().replace(/-/g, "").slice(0, 12);

function order(world: DbWorld, name?: string): Order {
  const s = money(world);
  const key = name ?? s.current;
  const o = key ? s.orders.get(key) : undefined;
  if (!o) throw new Error(`[payments] no ${name ? `order "${name}"` : "order"} in this scenario — make one in a Given first`);
  return o;
}

async function orderRow(id: string): Promise<Record<string, unknown>> {
  const [row] = await askAsService(
    `select id, status, amount_paise, platform_fee_paise, mentor_amount_paise, refunded_paise,
            paid_at, payer_user_id, learner_id, gateway_payment_id
       from public.payment_orders where id = $1`,
    [id],
  );
  assert.ok(row, `order ${id} does not exist`);
  return row;
}

/* ── Doors, as the app calls them ───────────────────────────────────────── */

/** A live checkout hold on `cls` for `who`, the state a seat is in after "Take a seat". */
async function holdSeat(world: DbWorld, who: string, cls = classId(world)): Promise<void> {
  await askAsService(
    `insert into public.session_participants (session_id, user_id, seat_status, reserved_until)
     values ($1, $2, 'reserved', now() + interval '15 minutes')`,
    [cls, personNamed(world, who).id],
  );
}

/** `startCheckout` → `create_payment_order`, as `who`. Throws on refusal: this is arrangement. */
async function checkout(world: DbWorld, who: string, cls = classId(world)): Promise<Record<string, unknown>> {
  await actAs(world, who);
  const [row] = await askAsUser(`select public.create_payment_order($1, 0) as r`, [cls]);
  return json(row?.r);
}

/** The aggregator's order id, bound as `attach_gateway_order` does. */
async function bindGateway(o: Order): Promise<string> {
  const gw = `order_spec${tag()}`;
  await askAsService(`update public.payment_orders set gateway_order_id = $2 where id = $1`, [o.id, gw]);
  o.gatewayOrderId = gw;
  return gw;
}

/** A learner's own checkout, bound to a gateway order — unpaid. */
async function openOrder(world: DbWorld, who: string, name = "order", cls = classId(world)): Promise<Order> {
  const r = await checkout(world, who, cls);
  const o: Order = { id: String(r.order_id), amount: Number(r.amount_paise), gatewayOrderId: null, paymentId: null, learner: who };
  await bindGateway(o);
  money(world).orders.set(name, o);
  money(world).current = name;
  return o;
}

/** A gateway event as `handleWebhook` records it, after `verifyWebhook`. */
async function gatewayEvent(args: {
  eventId: string; gatewayOrderId: string | null; type: string; amount: number | null;
  signed: boolean; payload: Record<string, unknown>;
}): Promise<Rows> {
  return askAsPlatform(
    `select public.record_payment_event($1, $2, $3, $4, $5, $6::jsonb) as r`,
    [args.eventId, args.gatewayOrderId, args.type, args.amount, args.signed, JSON.stringify(args.payload)],
  );
}

function captureEvent(o: Order, eventId: string, opts: { amount?: number; signed?: boolean } = {}) {
  o.paymentId ??= `pay_spec${tag()}`;
  return gatewayEvent({
    eventId, gatewayOrderId: o.gatewayOrderId, type: "payment.captured",
    amount: opts.amount ?? o.amount, signed: opts.signed ?? true,
    payload: { payload: { payment: { entity: { id: o.paymentId } } } },
  });
}

/** The signed capture, asserted. */
async function capture(o: Order): Promise<Record<string, unknown>> {
  const [row] = await captureEvent(o, `evt_spec${tag()}`);
  const r = json(row?.r);
  assert.equal(r.moved_money, true, `the capture moved nothing: ${JSON.stringify(r)}`);
  return r;
}

/** A class, a fresh learner, their checkout and its capture. */
async function paidOrder(world: DbWorld, opts: { price?: number; learner?: string; name?: string; newClass?: boolean } = {}): Promise<Order> {
  if (opts.newClass !== false && !spec(world).currentClass) {
    await makeClass(world, { pricePaise: opts.price ?? 49900, capacity: 10 });
  }
  const learner = opts.learner ?? `payer ${money(world).orders.size + 1}`;
  await personOrNew(world, learner, "learner");
  const o = await openOrder(world, learner, opts.name ?? `order ${money(world).orders.size + 1}`);
  await capture(o);
  return o;
}

async function issueInvoice(o: Order): Promise<Record<string, unknown>> {
  const [row] = await askAsPlatform(`select public.issue_invoice($1) as r`, [o.id]);
  return json(row?.r);
}

/** Finance staff, made once per scenario. */
async function financeStaff(world: DbWorld): Promise<string> {
  const p = await personOrNew(world, "finance staff", "admin", { scopes: ["finance"] });
  return p.key;
}

/** A staff refund at discretion (`request_refund` → `queue_refund_intent_internal`). */
async function staffRefund(world: DbWorld, o: Order, amount: number): Promise<Rows> {
  await actAs(world, await financeStaff(world));
  return askAsUser(
    `select public.request_refund($1, $2, $3, null) as r`,
    [o.id, amount, "spec: the class was refunded at the finance desk's discretion"],
  );
}

/** The gateway accepts the refund, then its signed `refund.processed` arrives. */
async function gatewayProcessesRefund(o: Order, refundId: string, amount: number): Promise<void> {
  const rfnd = `rfnd_spec${tag()}`;
  await askAsPlatform(`select public.record_refund_gateway_result($1, $2, true, null)`, [refundId, rfnd]);
  const [row] = await gatewayEvent({
    eventId: `evt_spec${tag()}`, gatewayOrderId: null, type: "refund.processed", amount, signed: true,
    payload: { payload: { refund: { entity: { id: rfnd, payment_id: o.paymentId } } } },
  });
  assert.equal(json(row?.r).moved_money, true, "the refund.processed event moved nothing");
}

/** Refund `amount` of `o` all the way through: requested, submitted, processed. */
async function refundThrough(world: DbWorld, o: Order, amount: number): Promise<string> {
  const [row] = await staffRefund(world, o, amount);
  const refundId = String(json(row?.r).refund_id);
  await gatewayProcessesRefund(o, refundId, amount);
  return refundId;
}

/** The class happened: started in the past, went live, completed. */
async function completeClass(cls: string): Promise<void> {
  await askAsService(`update public.sessions set scheduled_at = now() - interval '3 hours' where id = $1`, [cls]);
  await askAsService(`update public.sessions set status = 'live' where id = $1`, [cls]);
  await askAsService(
    `update public.sessions set status = 'completed', completed_at = now() - interval '2 hours' where id = $1`, [cls],
  );
}

/** The partner's linked account at the gateway: an opaque reference and its KYC verdict. */
async function payoutAccount(world: DbWorld, who: string, kyc: "pending" | "verified" | "rejected"): Promise<void> {
  await askAsService(
    `insert into public.payout_accounts (user_id, gateway_account_ref, kyc_status) values ($1, $2, $3)
     on conflict (user_id) do update set kyc_status = excluded.kyc_status`,
    [personNamed(world, who).id, `acc_spec${tag()}`, kyc],
  );
}

/** `releasePayout` → `release_split_payout`, as finance staff. */
async function release(world: DbWorld, o: Order, tranche = 1): Promise<void> {
  await actAs(world, await financeStaff(world));
  await world.attempt(() => askAsUser(`select public.release_split_payout($1, $2) as r`, [o.id, tranche]));
}

async function stages(cls: string, n: number): Promise<void> {
  for (let i = 1; i <= n; i++) {
    await askAsService(
      `insert into public.session_deliverables (session_id, label, sort_order, tranche) values ($1, $2, $3, $4)`,
      [cls, `spec stage ${i}`, i - 1, i],
    );
  }
}

/* ══ payments.feature ═══════════════════════════════════════════════════ */

/* ── Checkout is idempotent ─────────────────────────────────────────────── */

Given("I hold a reserved seat in a paid session", async function (this: DbWorld) {
  await makeClass(this, { pricePaise: 49900 });
  // "I" is made by the common people step's helper, then given a live hold.
  await freshPerson(this, "me", "learner", { name: "spec learner" });
  spec(this).me = "me";
  await holdSeat(this, "me");
});

When("I start checkout twice", async function (this: DbWorld) {
  const s = money(this);
  for (let i = 0; i < 2; i++) {
    await this.attempt(async () => {
      await actAs(this, me(this).key);
      return askAsUser(`select public.create_payment_order($1, 0) as r`, [classId(this)]);
    });
    s.errors.push(this.lastError);
    s.results.push(json(this.lastRows[0]?.r));
  }
});

Then("I have exactly one order", async function (this: DbWorld) {
  const s = money(this);
  assert.deepEqual(s.errors, [null, null], `a checkout was refused: ${s.errors.join("; ")}`);
  const rows = await askAsService(
    `select id from public.payment_orders where session_id = $1 and learner_id = $2`,
    [classId(this), me(this).id],
  );
  assert.equal(rows.length, 1, `${rows.length} orders for one learner on one class`);
});

Then("both calls return the same order id", function (this: DbWorld) {
  const [a, b] = money(this).results;
  assert.ok(a?.order_id, "the first checkout returned no order id");
  assert.equal(String(b?.order_id), String(a?.order_id), "the second checkout returned a different order");
  assert.equal(a?.created, true, "the first checkout should have created the order");
  assert.equal(b?.created, false, "the second checkout claims to have created another order");
});

/* ── Webhooks: unsigned, replayed, tampered ─────────────────────────────── */

/** A learner's unpaid order on a paid class, bound to a gateway order. */
async function unpaidOrder(world: DbWorld, price = 49900): Promise<Order> {
  await makeClass(world, { pricePaise: price, capacity: 10 });
  await freshPerson(world, "learner", "learner");
  const o = await openOrder(world, "learner");
  money(world).before = await orderRow(o.id);
  return o;
}

When("a webhook arrives without a valid signature", async function (this: DbWorld) {
  const o = await unpaidOrder(this);
  const s = money(this);
  s.eventId = `evt_spec${tag()}`;
  // What handleWebhook does for a bad signature before answering 400 (273).
  await askAsPlatform(`select public.record_rejected_payment_event($1, $2, $3) as r`,
    [s.eventId, "payment.captured", "signature invalid"]);
  await this.attempt(() => captureEvent(o, s.eventId!, { signed: false }));
});

Then("no order changes state", async function (this: DbWorld) {
  const now = await orderRow(order(this).id);
  const before = money(this).before!;
  assert.equal(now.status, before.status, `the order moved from ${String(before.status)} to ${String(now.status)}`);
  assert.equal(now.paid_at, null, "the order was stamped paid");
  assert.equal(now.gateway_payment_id, null, "a payment id was recorded on the order");
  const seats = await askAsService(
    `select seat_status from public.session_participants where session_id = $1 and user_id = $2`,
    [classId(this), personNamed(this, order(this).learner).id],
  );
  assert.notEqual(seats[0]?.seat_status, "confirmed", "the seat was confirmed by an unsigned webhook");
});

Then("the attempt is recorded for forensics", async function (this: DbWorld) {
  // record_rejected_payment_event (273) writes one `rejected:<event id>:<uuid>`
  // row, committed on its own; record_payment_event's own `rejected:` insert
  // still rolls back with its FORBIDDEN, so exactly one row survives.
  const rows = await askAsService(
    `select external_event_id, signature_valid, error from public.payment_events where external_event_id like $1`,
    [`rejected:${money(this).eventId}:%`],
  );
  assert.equal(
    rows.length, 1,
    "expected exactly one durable forensic row for the rejected webhook (record_rejected_payment_event, 273)",
  );
});

Given("an attacker posts an UNSIGNED webhook carrying a real event id", async function (this: DbWorld) {
  const o = await unpaidOrder(this);
  const s = money(this);
  s.eventId = `evt_spec${tag()}`;
  await this.attempt(() => captureEvent(o, s.eventId!, { signed: false }));
  assertRefused(this, "FORBIDDEN");
});

When("the gateway later delivers the SIGNED event with that same id", async function (this: DbWorld) {
  await this.attempt(() => captureEvent(order(this), money(this).eventId!));
});

Then("the signed event is processed normally", function (this: DbWorld) {
  assertSucceeded(this);
  const r = json(this.lastRows[0]?.r);
  assert.equal(r.duplicate, false, "the signed event was treated as a duplicate of the forged one");
  assert.equal(r.moved_money, true, `the signed capture moved nothing: ${JSON.stringify(r)}`);
});

Then("the money moves exactly once", async function (this: DbWorld) {
  const o = order(this);
  const row = await orderRow(o.id);
  assert.equal(row.status, "paid_held");
  const events = await askAsService(
    `select id from public.payment_events where external_event_id = $1`, [money(this).eventId],
  );
  assert.equal(events.length, 1, `${events.length} ledger rows for one event id`);
  const captured = await askAsService(
    `select 1 from public.audit_log where entity_id = $1 and action = 'payment.payment.captured'`, [o.id],
  );
  assert.equal(captured.length, 1, `${captured.length} captures audited for one payment`);
});

Given("a signed capture event is delivered", async function (this: DbWorld) {
  const o = await unpaidOrder(this);
  const s = money(this);
  s.eventId = `evt_spec${tag()}`;
  await this.attempt(() => captureEvent(o, s.eventId!));
  assertSucceeded(this);
  assert.equal(json(this.lastRows[0]?.r).moved_money, true, "the first delivery moved nothing");
});

When("the gateway retries it four more times", async function (this: DbWorld) {
  const s = money(this);
  for (let i = 0; i < 4; i++) {
    await this.attempt(() => captureEvent(order(this), s.eventId!));
    s.errors.push(this.lastError);
    s.results.push(json(this.lastRows[0]?.r));
  }
});

Then("the order is captured once", async function (this: DbWorld) {
  const o = order(this);
  assert.equal((await orderRow(o.id)).status, "paid_held");
  const events = await askAsService(
    `select id from public.payment_events where external_event_id = $1`, [money(this).eventId],
  );
  assert.equal(events.length, 1, `${events.length} ledger rows for one event id`);
  const captured = await askAsService(
    `select 1 from public.audit_log where entity_id = $1 and action = 'payment.payment.captured'`, [o.id],
  );
  assert.equal(captured.length, 1, `${captured.length} captures audited for one payment`);
});

/**
 * "200" is the route's mapping of a success (`handleWebhook` returns
 * `{ ok: true, duplicate }` for it — service.ts:561-562). What Postgres owes
 * the route is a success, not an error, that says `duplicate: true`.
 */
Then("each retry answers 200 with duplicate true", function (this: DbWorld) {
  const s = money(this);
  assert.equal(s.results.length, 4);
  s.errors.forEach((e, i) => assert.equal(e, null, `retry ${i + 1} was refused: ${e}`));
  s.results.forEach((r, i) => {
    assert.equal(r.duplicate, true, `retry ${i + 1} was not answered as a duplicate: ${JSON.stringify(r)}`);
    assert.equal(r.moved_money, false, `retry ${i + 1} moved money`);
  });
});

Given("an order for {int} paise", async function (this: DbWorld, paise: number) {
  await unpaidOrder(this, paise);
  assert.equal(order(this).amount, paise);
});

When("a correctly signed webhook claims {int} paise", async function (this: DbWorld, paise: number) {
  await this.attempt(() => captureEvent(order(this), `evt_spec${tag()}`, { amount: paise }));
});

Then("it is rejected with an amount mismatch", function (this: DbWorld) {
  assertRefused(this, "CONFLICT");
  assert.match(String(this.lastError), /does not match order amount/, `refused, but not for the amount: ${this.lastError}`);
});

Then("the order does not move to paid_held", async function (this: DbWorld) {
  const row = await orderRow(order(this).id);
  assert.notEqual(row.status, "paid_held");
  assert.equal(row.paid_at, null);
});

/* ── The split ──────────────────────────────────────────────────────────── */

Given("an order of {int} paise with a {int} percent platform fee", async function (this: DbWorld, paise: number, pct: number) {
  await flagOn(this, "enablePlatformFee");
  const cls = await makeClass(this, { pricePaise: paise, capacity: 10 });
  // A commission rule for this class alone, at the top priority: the fee is
  // Postgres's (134), never the caller's — create_payment_order ignores its
  // second argument.
  await askAsService(
    `insert into public.platform_fee_rules (name, priority, fee_bps, session_id, note)
     values ($1, 100000, $2, $3, 'spec: payments.feature split')`,
    [`spec split ${cls.slice(0, 8)}`, pct * 100, cls],
  );
  await freshPerson(this, "learner", "learner");
  await openOrder(this, "learner");
});

Then("the platform fee is {int} paise", async function (this: DbWorld, paise: number) {
  assert.equal(Number((await orderRow(order(this).id)).platform_fee_paise), paise);
});

Then("the mentor amount is {int} paise", async function (this: DbWorld, paise: number) {
  assert.equal(Number((await orderRow(order(this).id)).mentor_amount_paise), paise);
});

Then("the database refuses any split that does not sum to the total", async function (this: DbWorld) {
  const o = order(this);
  // As the owner, past every function: only the constraint stands in the way.
  await attemptAll(this, [
    { label: "a mentor amount one paisa over", run: () => askAsService(
      `update public.payment_orders set mentor_amount_paise = mentor_amount_paise + 1 where id = $1 returning id`, [o.id]) },
    { label: "a fee one paisa under", run: () => askAsService(
      `update public.payment_orders set platform_fee_paise = platform_fee_paise - 1 where id = $1 returning id`, [o.id]) },
  ]);
  assertRefused(this, "23514");
  assert.match(String(this.lastError), /payment_split_balances/, `refused, but not by the split constraint: ${this.lastError}`);
});

/* ── Invoices ───────────────────────────────────────────────────────────── */

async function fiscalYearCounter(): Promise<{ fy: string; last: number }> {
  const [row] = await askAsService(
    `select f.fy, coalesce(s.last_number, 0) as last
       from (select public.indian_financial_year_at(now()) as fy) f
       left join public.invoice_series s on s.financial_year = f.fy`,
  );
  return { fy: String(row!.fy), last: Number(row!.last) };
}

Given("three payments are captured in the same financial year", async function (this: DbWorld) {
  const s = money(this);
  s.seriesBefore = (await fiscalYearCounter()).last;
  await makeClass(this, { pricePaise: 49900, capacity: 10 });
  for (let i = 1; i <= 3; i++) {
    const o = await paidOrder(this, { learner: `payer ${i}` });
    const inv = await issueInvoice(o);
    assert.equal(inv.created, true, `invoice ${i} was not issued: ${JSON.stringify(inv)}`);
    s.invoiceIds.push(String(inv.invoice_id));
    s.invoiceNumbers.push(String(inv.invoice_number));
  }
});

/**
 * ⚠️  THE SERIES IS THE PLATFORM'S, PER FINANCIAL YEAR — not this scenario's.
 *     On a database that has issued invoices this year already (QA does; so
 *     does any earlier PGlite scenario), three captures take the next three
 *     numbers after the counter, k+1..k+3. On an empty year k = 0 and the
 *     labels end 0000001, 0000002, 0000003. What is asserted is exactly that.
 */
Then("their invoice numbers end 000001, 000002 and 000003", async function (this: DbWorld) {
  const s = money(this);
  const k = s.seriesBefore!;
  const rows = await askAsService(
    `select id, number, invoice_number from public.invoices where id = any($1::uuid[])`, [s.invoiceIds],
  );
  const byId = new Map(rows.map((r) => [String(r.id), r]));
  s.invoiceIds.forEach((id, i) => {
    const r = byId.get(id)!;
    assert.equal(Number(r.number), k + i + 1, `invoice ${i + 1} is number ${String(r.number)}, not ${k + i + 1}`);
    const tail = String(k + i + 1).padStart(6, "0");
    assert.ok(String(r.invoice_number).endsWith(tail), `${String(r.invoice_number)} does not end ${tail}`);
  });
});

Then("concurrent captures never produce a gap or a duplicate", async function (this: DbWorld) {
  // Structural half (one connection per scenario — see the header): the
  // counter agrees with the invoices that exist for the year, so no number
  // was skipped or issued twice, and the uniques that refuse a duplicate
  // under a race are in place.
  const { fy, last } = await fiscalYearCounter();
  const [agg] = await askAsService(
    `select count(*)::int as n, count(distinct number)::int as d, coalesce(max(number), 0)::int as top
       from public.invoices where financial_year = $1`,
    [fy],
  );
  assert.equal(Number(agg!.top), last, `the ${fy} counter says ${last}, the highest invoice is ${String(agg!.top)}`);
  assert.equal(Number(agg!.n), last, `${String(agg!.n)} invoices in ${fy} against a counter of ${last}: a gap`);
  assert.equal(Number(agg!.d), Number(agg!.n), `a number is used twice in ${fy}`);
  const uniques = await askAsService(
    `select pg_get_constraintdef(c.oid) as def from pg_constraint c
      where c.conrelid = 'public.invoices'::regclass and c.contype = 'u'`,
  );
  const defs = uniques.map((u) => String(u.def));
  assert.ok(defs.some((d) => /\(financial_year, number\)/.test(d)), `no UNIQUE (financial_year, number): ${defs.join("; ")}`);
  assert.ok(defs.some((d) => /\(invoice_number\)/.test(d)), `no UNIQUE (invoice_number): ${defs.join("; ")}`);
});

Given("an invoice has been issued", async function (this: DbWorld) {
  const o = await paidOrder(this, { learner: "learner" });
  const inv = await issueInvoice(o);
  money(this).invoiceIds.push(String(inv.invoice_id));
});

When("anything attempts to update or delete it", async function (this: DbWorld) {
  const id = money(this).invoiceIds[0]!;
  await attemptAll(this, [
    { label: "update as the table owner", run: () => askAsService(
      `update public.invoices set amount_paise = amount_paise + 100 where id = $1 returning id`, [id]) },
    { label: "delete as the table owner", run: () => askAsService(
      `delete from public.invoices where id = $1 returning id`, [id]) },
  ]);
});

Then("the database refuses", async function (this: DbWorld) {
  assertRefused(this, "FORBIDDEN");
  assert.match(String(this.lastError), /immutable/, `refused, but not as an immutable document: ${this.lastError}`);
  const rows = await askAsService(`select 1 from public.invoices where id = $1`, [money(this).invoiceIds[0]]);
  assert.equal(rows.length, 1, "the invoice is gone");
});

Then("a correction is made by issuing a credit note instead", async function (this: DbWorld) {
  const o = order(this);
  await this.attempt(() => staffRefund(this, o, o.amount));
  assertSucceeded(this);
  const r = json(this.lastRows[0]?.r);
  assert.ok(r.credit_note, `the correction issued no credit note: ${JSON.stringify(r)}`);
  const notes = await askAsService(
    `select note_number, amount_paise from public.credit_notes where invoice_id = $1`, [money(this).invoiceIds[0]],
  );
  assert.equal(notes.length, 1, "no credit note stands against the invoice");
  assert.equal(Number(notes[0]!.amount_paise), o.amount);
});

/* ── Refunds against an invoice ─────────────────────────────────────────── */

Given("a captured order with an invoice", async function (this: DbWorld) {
  const o = await paidOrder(this, { learner: "learner", price: 50000 });
  const inv = await issueInvoice(o);
  money(this).invoiceIds.push(String(inv.invoice_id));
  const [row] = await askAsService(`select to_jsonb(i) as doc from public.invoices i where id = $1`, [inv.invoice_id]);
  money(this).before = json(row!.doc);
});

When("a refund is processed", async function (this: DbWorld) {
  const o = order(this);
  money(this).refundId = await refundThrough(this, o, 20000);
});

Then("a credit note is issued against that invoice", async function (this: DbWorld) {
  const notes = await askAsService(
    `select invoice_id, amount_paise from public.credit_notes where refund_id = $1`, [money(this).refundId],
  );
  assert.equal(notes.length, 1, "the refund issued no credit note");
  assert.equal(String(notes[0]!.invoice_id), money(this).invoiceIds[0]);
  assert.equal(Number(notes[0]!.amount_paise), 20000);
});

Then("the invoice itself is unchanged", async function (this: DbWorld) {
  const [row] = await askAsService(`select to_jsonb(i) as doc from public.invoices i where id = $1`, [money(this).invoiceIds[0]]);
  assert.deepEqual(json(row!.doc), money(this).before, "the invoice row changed after the refund");
});

Then("the order becomes refunded or partially_refunded", async function (this: DbWorld) {
  const row = await orderRow(order(this).id);
  assert.ok(["refunded", "partially_refunded"].includes(String(row.status)), `the order is ${String(row.status)}`);
  assert.equal(Number(row.refunded_paise), 20000);
});

Given("an order of {int} paise with {int} already refunded", async function (this: DbWorld, paise: number, refunded: number) {
  const o = await paidOrder(this, { learner: "learner", price: paise });
  await refundThrough(this, o, refunded);
  assert.equal(Number((await orderRow(o.id)).refunded_paise), refunded);
});

When("a refund of {int} is requested", async function (this: DbWorld, paise: number) {
  await this.attempt(() => staffRefund(this, order(this), paise));
});

Then("the database constraint refuses it independently", async function (this: DbWorld) {
  const o = order(this);
  // Past every function, as the owner: only `refund_within_amount` (019) is left.
  await this.attempt(() => askAsService(
    `update public.payment_orders set refunded_paise = refunded_paise + 50000 where id = $1 returning id`, [o.id],
  ));
  assertRefused(this, "23514");
  assert.match(String(this.lastError), /refund_within_amount/, `refused, but not by the constraint: ${this.lastError}`);
});

/* ── Payouts: the three gates ───────────────────────────────────────────── */

Given("a payout is requested when {string}", async function (this: DbWorld, condition: string) {
  await makeClass(this, { pricePaise: 49900, capacity: 10 });
  await freshPerson(this, "learner", "learner");
  const o = await openOrder(this, "learner");
  if (condition === "the funds are not held") {
    // Checked out, never captured.
    await payoutAccount(this, "partner", "verified");
  } else if (condition === "the session is not completed") {
    await capture(o);
    await payoutAccount(this, "partner", "verified");
  } else if (condition === "the mentor's KYC has not cleared") {
    await capture(o);
    await completeClass(classId(this));
    await payoutAccount(this, "partner", "pending");
  } else {
    throw new Error(`[payments] no arrangement for "${condition}"`);
  }
  await release(this, o, 1);
});

/* ── A payout never exceeds the share minus refunds ─────────────────────── */

Given("an order of {int} paise with {int} refunded and {int} already paid out", async function (
  this: DbWorld, paise: number, refunded: number, paidOut: number,
) {
  const cls = await makeClass(this, { pricePaise: paise, capacity: 10 });
  await stages(cls, 2);
  const o = await paidOrder(this, { learner: "learner", price: paise });
  await payoutAccount(this, "partner", "verified");
  await completeClass(cls);
  // Stage 1 already went out, for this amount.
  await askAsService(
    `insert into public.payouts (mentor_id, session_id, order_id, amount_paise, tranche, status, paid_at)
     values ($1, $2, $3, $4, 1, 'paid', now())`,
    [personNamed(this, "partner").id, cls, o.id, paidOut],
  );
  await refundThrough(this, o, refunded);
});

When("a further tranche is released", async function (this: DbWorld) {
  await release(this, order(this), 2);
});

Then("it is at most {int} paise", async function (this: DbWorld, paise: number) {
  assertSucceeded(this);
  const r = json(this.lastRows[0]?.r);
  const rows = await askAsService(
    `select amount_paise from public.payouts where order_id = $1 and tranche = 2`, [order(this).id],
  );
  assert.equal(rows.length, 1, `stage 2 wrote ${rows.length} payouts: ${JSON.stringify(r)}`);
  assert.ok(Number(rows[0]!.amount_paise) <= paise, `stage 2 paid ${String(rows[0]!.amount_paise)}, more than ${paise}`);
});

Then("the amount is recomputed from the ledger, not supplied by the caller", async function (this: DbWorld) {
  const rows = await askAsService(
    `select p.proname, pg_get_function_identity_arguments(p.oid) as args
       from pg_proc p where p.pronamespace = 'public'::regnamespace
        and p.proname in ('release_payout', 'release_split_payout')`,
  );
  assert.equal(rows.length, 2);
  for (const r of rows) {
    assert.equal(String(r.args), "p_order_id uuid, p_tranche integer", `${String(r.proname)} takes ${String(r.args)}`);
  }
  // And what was paid is the ledger's arithmetic: share − refunds − paid out.
  const [o] = await askAsService(
    `select o.mentor_amount_paise - o.refunded_paise as owed,
            (select coalesce(sum(amount_paise), 0) from public.payouts p where p.order_id = o.id) as paid
       from public.payment_orders o where o.id = $1`,
    [order(this).id],
  );
  assert.equal(Number(o!.paid), Number(o!.owed), `paid out ${String(o!.paid)} against ${String(o!.owed)} owed`);
});

/* ── No bank account number or PAN ──────────────────────────────────────── */

async function savePayoutRef(world: DbWorld, ref: string): Promise<void> {
  const p = await personOrNew(world, "partner", "partner");
  // As the owner — every door that writes this table ends in this row, and
  // the trigger (019) is "whatever a future caller intends".
  await world.attempt(() => askAsService(
    `insert into public.payout_accounts (user_id, gateway_account_ref) values ($1, $2)
     on conflict (user_id) do update set gateway_account_ref = excluded.gateway_account_ref
     returning gateway_account_ref`,
    [p.id, ref],
  ));
  money(world).errors.push(world.lastError);
}

When("a payout account is saved with something shaped like an account number", async function (this: DbWorld) {
  await savePayoutRef(this, "123456789012");
});

When("it is saved with something shaped like a PAN", async function (this: DbWorld) {
  await savePayoutRef(this, "ABCDE1234F");
});

// "Then the database refuses it" is rls.steps.ts:328 (any refusal). The
// refusals' reason is checked here, where both have happened.
Then("only an opaque gateway reference is accepted", async function (this: DbWorld) {
  const refusals = money(this).errors;
  assert.equal(refusals.length, 2, "expected two refused saves before this step");
  refusals.forEach((e, i) => assert.match(String(e), /^FORBIDDEN: that looks like (a bank account number|a PAN)/,
    `save ${i + 1} was refused for the wrong reason: ${e}`));
  const stored = await askAsService(`select 1 from public.payout_accounts where user_id = $1`, [personNamed(this, "partner").id]);
  assert.equal(stored.length, 0, "a refused payout account row was stored anyway");
  const ref = `acc_${tag()}`;
  await savePayoutRef(this, ref);
  assertSucceeded(this);
  const rows = await askAsService(
    `select gateway_account_ref from public.payout_accounts where user_id = $1`, [personNamed(this, "partner").id],
  );
  assert.equal(rows[0]?.gateway_account_ref, ref);
});

/* ── A free session has no payment path ─────────────────────────────────── */

Given("a session priced at {int}", async function (this: DbWorld, paise: number) {
  await makeClass(this, { pricePaise: paise, capacity: 10 });
});

When("a learner takes a seat", async function (this: DbWorld) {
  await freshPerson(this, "me", "learner", { name: "spec learner" });
  spec(this).me = "me";
  const p = await actAs(this, "me");
  // The free-class path: your own confirmed seat, written as you (247).
  await this.attempt(() => askAsUser(
    `insert into public.session_participants (session_id, user_id, seat_status)
     values ($1, $2, 'confirmed') returning user_id`,
    [classId(this), p.id],
  ));
  assertSucceeded(this);
});

Then("no order is created", async function (this: DbWorld) {
  const rows = await askAsService(`select id from public.payment_orders where session_id = $1`, [classId(this)]);
  assert.equal(rows.length, 0, `${rows.length} orders exist for a free class`);
});

Then("starting checkout is rejected because there is nothing to pay", async function (this: DbWorld) {
  await actAs(this, "me");
  await this.attempt(() => askAsUser(`select public.create_payment_order($1, 0) as r`, [classId(this)]));
  assertRefused(this, "CONFLICT");
  assert.match(String(this.lastError), /nothing left to pay/, `refused, but not for having nothing to pay: ${this.lastError}`);
  const rows = await askAsService(`select id from public.payment_orders where session_id = $1`, [classId(this)]);
  assert.equal(rows.length, 0, "a refused checkout left an order behind");
});

/* ══ payouts.feature ════════════════════════════════════════════════════ */

/** A completed class, its partner KYC-verified, with `n` learners who each paid on their own order. */
async function deliveredPool(world: DbWorld, n: number): Promise<Order[]> {
  await makeClass(world, { pricePaise: 10000, capacity: Math.max(10, n) });
  await payoutAccount(world, "partner", "verified");
  const orders: Order[] = [];
  for (let i = 1; i <= n; i++) orders.push(await paidOrder(world, { learner: `pool learner ${i}`, name: `order ${i}` }));
  await completeClass(classId(world));
  return orders;
}

async function payoutsFor(o: Order): Promise<Rows> {
  return askAsService(`select id, mentor_id, amount_paise, status from public.payouts where order_id = $1 order by created_at`, [o.id]);
}

Given("a session with {int} learners who have each paid separately", async function (this: DbWorld, n: number) {
  await deliveredPool(this, n);
});

When("each order is released", async function (this: DbWorld) {
  const s = money(this);
  for (const o of s.orders.values()) {
    await release(this, o, 1);
    s.errors.push(this.lastError);
  }
});

Then("the mentor receives a payout for every one of them", async function (this: DbWorld) {
  const s = money(this);
  assert.deepEqual(s.errors, s.errors.map(() => null), `a release was refused: ${s.errors.filter(Boolean).join("; ")}`);
  const partner = personNamed(this, "partner").id;
  for (const [name, o] of s.orders) {
    const rows = await payoutsFor(o);
    assert.equal(rows.length, 1, `${name} has ${rows.length} payouts`);
    assert.equal(String(rows[0]!.mentor_id), partner, `${name} paid someone other than the partner`);
    const row = await orderRow(o.id);
    assert.equal(Number(rows[0]!.amount_paise), Number(row.mentor_amount_paise), `${name} paid ${String(rows[0]!.amount_paise)}`);
  }
});

Given("an order's mentor share has been released in full", async function (this: DbWorld) {
  const [o] = await deliveredPool(this, 1);
  await release(this, o!, 1);
  assertSucceeded(this);
  assert.equal((await orderRow(o!.id)).status, "released");
});

Given("a payout for an order failed at the aggregator", async function (this: DbWorld) {
  const [o] = await deliveredPool(this, 1);
  await release(this, o!, 1);
  assertSucceeded(this);
  const [p] = await payoutsFor(o!);
  // What `recordPayoutFailure` (service.ts:1168) records when the Route transfer fails.
  await askAsPlatform(`select public.record_payout_failure($1, $2) as r`, [p!.id, "spec: the linked account rejected the transfer"]);
  const [after] = await payoutsFor(o!);
  assert.equal(after!.status, "failed");
});

When("an admin attempts to release it again", async function (this: DbWorld) {
  await release(this, order(this), 1);
});

When("an admin attempts to release that order again", async function (this: DbWorld) {
  await release(this, order(this), 1);
});

/**
 * Refused, and nothing more is paid. The wording depends on where the
 * refusal lands: a fully released order is no longer `paid_held` ("only held
 * funds can be released", 267:879-880); a stage already paid or failed is
 * TRANCHE_ALREADY_RELEASED and an exhausted balance "nothing left to
 * release" (040:64, :74). The rule is the same — no second payout.
 */
Then("it is rejected with nothing left to release", async function (this: DbWorld) {
  assert.notEqual(this.lastError, null, "the order was released a second time");
  assert.match(
    String(this.lastError), /^(CONFLICT: (only held funds can be released|nothing left to release)|TRANCHE_ALREADY_RELEASED)/,
    `refused, but not for having nothing left to release: ${this.lastError}`,
  );
  const rows = await payoutsFor(order(this));
  assert.equal(rows.length, 1, `${rows.length} payouts for one learner's order`);
});

/* ══ reconciliation.feature ═════════════════════════════════════════════ */

/**
 * A one-row aggregator report naming an order we never recorded, run by
 * finance staff under a gateway name of this scenario's own — so the run's
 * (date, gateway) row and its counts belong to this scenario on QA too.
 */
async function discrepancyFound(world: DbWorld): Promise<string> {
  await actAs(world, await financeStaff(world));
  /*
   * ARRANGED AS THE OWNER, on both targets (12 Oct 2026). This was
   * `run_reconciliation` called as finance staff, which PGlite allowed but QA
   * refuses (42501): its EXECUTE is granted to service_role only (205). The
   * scenarios using this helper are about RESOLVING a discrepancy, so the row
   * is written directly, exactly as a run would leave it.
   * ⚠️  Ledger 195 stays OPEN: whether the app's own run (serviceStore, no
   *     subject, `has_scope('finance')`) can succeed on a real project is
   *     unproven — this fixture neither shows nor hides it.
   */
  const gateway = `spec_gw_${tag()}`;
  const [run] = await askAsService(
    `insert into public.reconciliation_runs (run_date, gateway, compared, matched, discrepancies, status, finished_at)
     values (current_date, $1, 1, 0, 1, 'discrepancies_found', now()) returning id`,
    [gateway],
  );
  const [d] = await askAsService(
    `insert into public.reconciliation_discrepancies (run_id, gateway_order_id, kind, their_state, their_amount_paise)
     values ($1, $2, 'missed_webhook', 'captured', 49900) returning id`,
    [run!.id, `order_spec${tag()}`],
  );
  assert.ok(d, "the discrepancy row was not written");
  return String(d.id);
}

When("an admin resolves a discrepancy with a two-word note", async function (this: DbWorld) {
  const id = await discrepancyFound(this);
  await this.attempt(() => askAsUser(`select public.resolve_discrepancy($1, $2) as r`, [id, "Looks fine"]));
});

/* ══ payer-and-seats.feature ════════════════════════════════════════════ */
/*
 * The doors: `create_seat_order` (024, live body 134 + 248) as the payer —
 * what `learners.ts` calls for "pay for my child" — and the payment link,
 * `create_payment_request` / `peek_payment_request` / `claim_payment_request`
 * (024, 185). A seat "held" is a CONFIRMED seat: the signed capture is what
 * turns a reserved seat into a held one.
 */

Given("a paid session with seats available", async function (this: DbWorld) {
  await makeClass(this, { pricePaise: 49900, capacity: 10 });
});

/** The parent ("me") and `n` children, made once per scenario. */
async function family(world: DbWorld, n = 1): Promise<string[]> {
  if (!spec(world).people.has("me")) {
    await freshPerson(world, "me", "learner", { name: "Parent Sharma" });
    spec(world).me = "me";
  }
  const kids = n === 1 ? ["child"] : Array.from({ length: n }, (_, i) => `child ${i + 1}`);
  for (const k of kids) await personOrNew(world, k, "learner", { name: `Kid ${k}` });
  return kids;
}

/** The payer's multi-seat order, as `who`, for `kids` (person keys). Inside `attempt`. */
async function seatOrder(world: DbWorld, who: string, kids: string[]): Promise<void> {
  await actAs(world, who);
  await world.attempt(() => askAsUser(
    `select public.create_seat_order($1, $2::uuid[]) as r`,
    [classId(world), kids.map((k) => personNamed(world, k).id)],
  ));
}

/** The parent buys seats for `kids` and the gateway captures the payment. */
async function parentBuys(world: DbWorld, kids: string[]): Promise<Order> {
  await seatOrder(world, "me", kids);
  assertSucceeded(world);
  const r = json(world.lastRows[0]?.r);
  const o: Order = { id: String(r.order_id), amount: Number(r.amount_paise), gatewayOrderId: null, paymentId: null, learner: kids[0]! };
  await bindGateway(o);
  money(world).orders.set("seat order", o);
  money(world).current = "seat order";
  await capture(o);
  return o;
}

/** `who` checks out their own seat (`create_payment_order`) and it is captured. */
async function ownPaidSeat(world: DbWorld, who: string): Promise<Order> {
  const o = await openOrder(world, who, `${who}'s own order`);
  await capture(o);
  return o;
}

async function seatStatus(world: DbWorld, who: string): Promise<string | null> {
  const [row] = await askAsService(
    `select seat_status from public.session_participants where session_id = $1 and user_id = $2`,
    [classId(world), personNamed(world, who).id],
  );
  return row ? String(row.seat_status) : null;
}

async function ordersPaidBy(world: DbWorld, who: string): Promise<Rows> {
  return askAsService(
    `select id from public.payment_orders where session_id = $1 and payer_user_id = $2`,
    [classId(world), personNamed(world, who).id],
  );
}

Given("I am signed in as a parent", async function (this: DbWorld) {
  await family(this, 1);
  await actAs(this, "me");
});

When("I buy a seat for my child", async function (this: DbWorld) {
  await parentBuys(this, await family(this, 1));
});

Then("the order records me as the payer and my child as the beneficiary", async function (this: DbWorld) {
  const row = await orderRow(order(this).id);
  assert.equal(String(row.payer_user_id), me(this).id, "the order's payer is not the parent");
  assert.equal(String(row.learner_id), personNamed(this, "child").id, "the order's learner is not the child");
  const b = await askAsService(`select user_id from public.order_beneficiaries where order_id = $1`, [order(this).id]);
  assert.deepEqual(b.map((x) => String(x.user_id)), [personNamed(this, "child").id], "the beneficiaries are not exactly the child");
});

Then("my child holds the seat", async function (this: DbWorld) {
  assert.equal(await seatStatus(this, "child"), "confirmed", "the child's seat is not confirmed after the capture");
  assert.equal(await seatStatus(this, "me"), null, "the parent was given a seat too");
});

Then("the invoice is billed to me", async function (this: DbWorld) {
  const inv = await issueInvoice(order(this));
  const [row] = await askAsService(`select billed_to_user_id from public.invoices where id = $1`, [inv.invoice_id]);
  assert.equal(String(row?.billed_to_user_id), me(this).id, `the invoice is billed to ${String(row?.billed_to_user_id)}`);
});

Then("my child sees {string} with my name", async function (this: DbWorld, _label: string) {
  // `seat_paid_by` is what the class page reads to say "paid by …" (024, 209).
  await actAs(this, "child");
  const [row] = await askAsUser(`select public.seat_paid_by($1, $2) as r`, [classId(this), personNamed(this, "child").id]);
  const r = json(row?.r);
  assert.equal(r.paid, true, `the child's seat does not read as paid: ${JSON.stringify(r)}`);
  assert.equal(r.paid_by_self, false, "the child's seat reads as paid by the child");
  assert.equal(r.payer_name, me(this).name, `the child sees "${String(r.payer_name)}", not the parent's name`);
});

When("I buy seats for two children in one order", async function (this: DbWorld) {
  await parentBuys(this, await family(this, 2));
});

Then("the amount is the session price times two", async function (this: DbWorld) {
  const [s] = await askAsService(`select price_paise from public.sessions where id = $1`, [classId(this)]);
  const row = await orderRow(order(this).id);
  assert.equal(Number(row.amount_paise), Number(s!.price_paise) * 2, `the order is ${String(row.amount_paise)} paise`);
});

Then("both children hold seats", async function (this: DbWorld) {
  for (const k of ["child 1", "child 2"]) assert.equal(await seatStatus(this, k), "confirmed", `${k}'s seat is not confirmed`);
});

Then("both are recorded as beneficiaries of the same order", async function (this: DbWorld) {
  const rows = await askAsService(`select user_id from public.order_beneficiaries where order_id = $1`, [order(this).id]);
  const ids = rows.map((r) => String(r.user_id)).sort();
  assert.deepEqual(ids, ["child 1", "child 2"].map((k) => personNamed(this, k).id).sort());
  assert.equal((await ordersPaidBy(this, "me")).length, 1, "the two seats were split across orders");
});

Given("my child already has a paid seat on this session", async function (this: DbWorld) {
  await family(this, 1);
  await ownPaidSeat(this, "child");
});

When("anyone attempts to buy that seat again", async function (this: DbWorld) {
  await personOrNew(this, "stranger", "learner");
  await attemptAll(this, [
    { label: "the parent", run: async () => { await seatOrder(this, "me", ["child"]); if (this.lastError) throw new Error(this.lastError); return this.lastRows; } },
    { label: "a stranger", run: async () => { await seatOrder(this, "stranger", ["child"]); if (this.lastError) throw new Error(this.lastError); return this.lastRows; } },
  ]);
});

Given("one of the two children already has a paid seat", async function (this: DbWorld) {
  await family(this, 2);
  await ownPaidSeat(this, "child 1");
});

When("I attempt to buy seats for both", async function (this: DbWorld) {
  // The free child first, so the order row is written before the taken seat refuses.
  await seatOrder(this, "me", ["child 2", "child 1"]);
});

Then("no order is created at all", async function (this: DbWorld) {
  assert.equal((await ordersPaidBy(this, "me")).length, 0, "a refused batch left an order behind");
  assert.equal(await seatStatus(this, "child 2"), null, "a refused batch left the other child a seat");
});

Given("the session has one seat left", async function (this: DbWorld) {
  await askAsService(`update public.sessions set capacity = 1, floor_learners = 1 where id = $1`, [classId(this)]);
  const [row] = await askAsService(`select public.session_seats_left($1) as left`, [classId(this)]);
  assert.equal(Number(row?.left), 1);
});

When("I attempt to buy two", async function (this: DbWorld) {
  await seatOrder(this, "me", await family(this, 2));
});

Then("no money is taken", async function (this: DbWorld) {
  assert.equal((await ordersPaidBy(this, "me")).length, 0, "a refused purchase left an order to charge");
  for (const k of ["child 1", "child 2"]) assert.equal(await seatStatus(this, k), null, `${k} was given a seat`);
});

Given("a parent paid for a child's seat", async function (this: DbWorld) {
  await parentBuys(this, await family(this, 1));
});

Then("the invoice is billed to the parent", async function (this: DbWorld) {
  const inv = await issueInvoice(order(this));
  money(this).invoiceIds.push(String(inv.invoice_id));
  const [row] = await askAsService(`select billed_to_user_id from public.invoices where id = $1`, [inv.invoice_id]);
  assert.equal(String(row?.billed_to_user_id), personNamed(this, "me").id, "the invoice is not billed to the parent");
});

Then("it records the child as the person who attended", async function (this: DbWorld) {
  const [row] = await askAsService(`select learner_id from public.invoices where id = $1`, [money(this).invoiceIds[0]]);
  assert.equal(String(row?.learner_id), personNamed(this, "child").id, "the invoice does not name the child as the learner");
});

/* ── Payment links ──────────────────────────────────────────────────────── */

interface LinkState { token?: string; tokens: string[]; errors: (string | null)[]; peek?: Record<string, unknown> }
const links = new WeakMap<DbWorld, LinkState>();
function link(world: DbWorld): LinkState {
  let s = links.get(world);
  if (!s) { s = { tokens: [], errors: [] }; links.set(world, s); }
  return s;
}

async function askForLink(world: DbWorld, who = "learner"): Promise<string> {
  await personOrNew(world, who, "learner", { name: "Ravi Kumar" });
  await actAs(world, who);
  const [row] = await askAsUser(`select public.create_payment_request($1, 'for my BPSC class') as r`, [classId(world)]);
  const token = String(json(row?.r).token);
  link(world).token = token;
  link(world).tokens.push(token);
  return token;
}

Given("a learner has generated a payment link", async function (this: DbWorld) {
  await askForLink(this);
  await askAsService(
    `update public.profiles set email = $2, phone = $3 where id = $1`,
    [personNamed(this, "learner").id, `ravi-${randomUUID().slice(0, 8)}@harness.local`, `+9198${String(Date.now()).slice(-8)}`],
  );
  // Someone else on the class, whom a payer must not learn about.
  await freshPerson(this, "classmate", "learner", { name: "Classmate Verma" });
  await giveSeat(this, "classmate");
});

When("someone opens it without signing in", async function (this: DbWorld) {
  await becomeUser(null);
  await this.attempt(() => askAsAnon(`select public.peek_payment_request($1) as r`, [link(this).token]));
  assertSucceeded(this);
  link(this).peek = json(this.lastRows[0]?.r);
});

Then("they see the session, the time and the price", async function (this: DbWorld) {
  const p = link(this).peek!;
  const [s] = await askAsService(`select id, title, scheduled_at, price_paise from public.sessions where id = $1`, [classId(this)]);
  assert.equal(String(p.session_id), String(s!.id));
  assert.equal(p.title, s!.title);
  // Compared in Postgres: the driver's Date keeps milliseconds, the json keeps microseconds.
  const [same] = await askAsService(`select scheduled_at = $2::timestamptz as ok from public.sessions where id = $1`, [classId(this), p.scheduled_at]);
  assert.equal(same?.ok, true, `the preview shows ${String(p.scheduled_at)}, the class starts ${String(s!.scheduled_at)}`);
  assert.equal(Number(p.price_paise), Number(s!.price_paise));
  assert.ok(p.timezone, "the preview carries no time zone for the time");
});

Then("they see the learner's display name", function (this: DbWorld) {
  assert.equal(link(this).peek!.learner_name, "Ravi Kumar");
});

Then("they do not see the learner's email or phone", async function (this: DbWorld) {
  const text = JSON.stringify(link(this).peek);
  const [p] = await askAsService(`select email, phone from public.profiles where id = $1`, [personNamed(this, "learner").id]);
  assert.ok(!text.includes(String(p!.email)), "the preview carries the learner's email");
  assert.ok(!text.includes(String(p!.phone)), "the preview carries the learner's phone");
  for (const k of Object.keys(link(this).peek!)) assert.doesNotMatch(k, /email|phone/i, `the preview has a ${k} field`);
});

Then("they do not see anyone else on the session", function (this: DbWorld) {
  const text = JSON.stringify(link(this).peek);
  const c = personNamed(this, "classmate");
  assert.ok(!text.includes(c.id) && !text.includes(c.name) && !text.includes(c.username), "the preview names a classmate");
  for (const k of Object.keys(link(this).peek!)) assert.doesNotMatch(k, /participant|learners|seats|members/i, `the preview has a ${k} field`);
});

When("a learner asks for a payment link twice", async function (this: DbWorld) {
  await askForLink(this);
  await askForLink(this);
});

Then("the same link is returned both times", async function (this: DbWorld) {
  const [a, b] = link(this).tokens;
  assert.ok(a, "no link was returned");
  assert.equal(b, a, "the second request minted a second link");
  const rows = await askAsService(
    `select 1 from public.payment_requests where session_id = $1 and requested_by = $2 and status = 'pending'`,
    [classId(this), personNamed(this, "learner").id],
  );
  assert.equal(rows.length, 1, `${rows.length} live links for one learner on one class`);
});

Given("a payment link has been used", async function (this: DbWorld) {
  const token = await askForLink(this);
  await freshPerson(this, "relative", "learner", { name: "Uncle Kumar" });
  await actAs(this, "relative");
  const [row] = await askAsUser(`select public.claim_payment_request($1) as r`, [token]);
  const r = json(row?.r);
  const o: Order = { id: String(r.order_id), amount: Number(r.amount_paise), gatewayOrderId: null, paymentId: null, learner: "learner" };
  await bindGateway(o);
  money(this).orders.set("link order", o);
  money(this).current = "link order";
  await capture(o);
});

When("someone else opens it", async function (this: DbWorld) {
  const s = link(this);
  await freshPerson(this, "someone else", "learner");
  await actAs(this, "someone else");
  await this.attempt(() => askAsUser(`select public.claim_payment_request($1) as r`, [s.token]));
  s.errors.push(this.lastError);
  await becomeUser(null);
  await this.attempt(() => askAsAnon(`select public.peek_payment_request($1) as r`, [s.token]));
  s.errors.push(this.lastError);
});

Then("it is rejected as already used", async function (this: DbWorld) {
  const [claim, peek] = link(this).errors;
  assert.match(String(claim), /^(CONFLICT: this seat has already been paid for|SEAT_ALREADY_PAID)/, `paying through a used link: ${claim}`);
  assert.match(String(peek), /^CONFLICT: that payment link has already been used/, `opening a used link: ${peek}`);
  const rows = await askAsService(`select id from public.payment_orders where session_id = $1`, [classId(this)]);
  assert.equal(rows.length, 1, `${rows.length} orders for one link`);
});

Given("a payment link older than its window", async function (this: DbWorld) {
  await askForLink(this);
  await askAsService(
    `update public.payment_requests set created_at = now() - interval '80 hours', expires_at = now() - interval '8 hours' where token = $1`,
    [link(this).token],
  );
});

Then("using it is rejected with {string}", async function (this: DbWorld, code: string) {
  await personOrNew(this, "relative", "learner");
  await actAs(this, "relative");
  await this.attempt(() => askAsUser(`select public.claim_payment_request($1) as r`, [link(this).token]));
  assertRefused(this, code);
  const rows = await askAsService(`select id from public.payment_orders where session_id = $1`, [classId(this)]);
  assert.equal(rows.length, 0, "an expired link created an order");
});
