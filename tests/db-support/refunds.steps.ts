/**
 * Steps for `tests/features/refund-policies.feature` (022, 159, 163, 212,
 * 264) and part of `chargebacks.feature` (020, 267), on either target.
 * Disputes are not automated yet — see reports/spec-coverage/refunds.tsv.
 *
 * The doors are the ones the app uses:
 *
 *   a partner picks a tier   `set_session_refund_policy` as the class's partner
 *   checkout freezes it      `freeze_order_refund_policy` as the learner
 *                            (payments/service.ts, after payment)
 *   the learner withdraws    `request_refund_for_situation(…, 'learner_withdrawal')`
 *                            — `requestRefundForSituation` (service.ts:844)
 *   a class did not happen   the same door with what happened
 *                            ('mentor_cancelled', 'not_held' …), which 264
 *                            refuses unless it is TRUE of the class
 *   the credit expiry sweep  `expire_lapsed_credit` as the platform —
 *                            `/api/cron/campaign-sweep` (route.ts:104)
 *
 * The paid order itself is written as the owner: capture is a signed
 * Razorpay webhook, which this world cannot receive. Everything after the
 * capture goes through the product's own functions.
 */
import { Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { askAsService, askAsUser, target, type DbWorld } from "./dbWorld";
import {
  DAY_MINUTES, actAs, actAsMe, askAsPlatform, assertRefused, assertSucceeded, classId, flagOff, flagOn, freshPerson,
  giveSeat, iAm, makeClass, me, personNamed, personOrNew, spec,
} from "./spec-helpers";

/* ── Scenario state this file keeps ─────────────────────────────────────── */

interface RefundState {
  /** Person key → their paid order on "the class". */
  orders: Map<string, string>;
  amountPaise: number;
  /** The last learner refund answer (request_refund_for_situation). */
  result?: Record<string, unknown>;
  /** The learner's quote, taken before the refund was asked for. */
  quote?: Record<string, unknown>;
  /** Credit ledger entries this scenario wrote. */
  lapsedEntry?: string;
  goodPaise?: number;
  balanceBefore?: number;
}

const states = new WeakMap<DbWorld, RefundState>();
function rf(world: DbWorld): RefundState {
  let s = states.get(world);
  if (!s) { s = { orders: new Map(), amountPaise: 0 }; states.set(world, s); }
  return s;
}

/** `json` comes back parsed from one driver and as text from another. */
function json(value: unknown): Record<string, unknown> {
  if (typeof value === "string") return JSON.parse(value) as Record<string, unknown>;
  return (value ?? {}) as Record<string, unknown>;
}

const PRICE = 49900;

/* ── Arrangement ────────────────────────────────────────────────────────── */

/**
 * A captured, held order for `who` on the class, and their confirmed seat.
 * Written as the owner because capture is the signed webhook (see header).
 */
async function paidOrder(world: DbWorld, who: string, cls = classId(world)): Promise<string> {
  const p = personNamed(world, who);
  const [row] = await askAsService(
    `insert into public.payment_orders
       (session_id, learner_id, payer_user_id, mentor_id, gateway_order_id, gateway_payment_id, gateway,
        amount_paise, platform_fee_paise, mentor_amount_paise, status, paid_at)
     select s.id, $2, $2, s.mentor_id, 'order_spec_' || replace(gen_random_uuid()::text, '-', ''),
            'pay_spec_' || replace(gen_random_uuid()::text, '-', ''), 'razorpay',
            s.price_paise, 0, s.price_paise, 'paid_held', now() - interval '1 hour'
       from public.sessions s where s.id = $1
     returning id, amount_paise`,
    [cls, p.id],
  );
  assert.ok(row?.id, "arrangement: the paid order was not written");
  await giveSeat(world, who, cls);
  rf(world).orders.set(who.toLowerCase(), String(row.id));
  rf(world).amountPaise = Number(row.amount_paise);
  return String(row.id);
}

function orderOf(world: DbWorld, who: string): string {
  const id = rf(world).orders.get(who.toLowerCase());
  if (!id) throw new Error(`[refunds] ${who} has no paid order in this scenario`);
  return id;
}

/** The class's partner picks a tier, through their own door. Asserts it worked. */
async function partnerSetsTier(world: DbWorld, tier: string): Promise<void> {
  await actAs(world, "partner");
  await world.attempt(() => askAsUser(
    `select public.set_session_refund_policy($1, $2) as r`, [classId(world), tier],
  ));
  assertSucceeded(world);
}

/** Checkout freezes the terms onto the order, as the person who paid. */
async function freeze(world: DbWorld, who: string): Promise<Record<string, unknown>> {
  await actAs(world, who);
  const [row] = await askAsUser(`select public.freeze_order_refund_policy($1) as r`, [orderOf(world, who)]);
  return json(row?.r);
}

/** A priced class with `tier` chosen by its partner, and a paid, frozen seat for "me". */
async function paidSeatUnder(world: DbWorld, tier: string): Promise<void> {
  await makeClass(world, { pricePaise: PRICE, startsInMinutes: 20 * DAY_MINUTES });
  await partnerSetsTier(world, tier);
  await iAm(world, "learner");
  await paidOrder(world, "me");
  const frozen = await freeze(world, "me");
  assert.equal(frozen.tier, tier, `checkout froze ${String(frozen.tier)}, not ${tier}`);
}

/** "8 days", "3 days", "12 hours" → minutes. */
function minutesOf(timing: string): number {
  const m = /^(\d+)\s+(day|days|hour|hours)$/.exec(timing.trim());
  if (!m) throw new Error(`[refunds] cannot read the timing "${timing}"`);
  return Number(m[1]) * (m[2]!.startsWith("day") ? DAY_MINUTES : 60);
}

/* ── PGlite restores for the singleton settings rows ────────────────────── */

/**
 * `refund_policy_settings` is one row. On QA the rollback undoes a change;
 * on PGlite every statement commits, so the row is put back after the
 * scenario, exactly as `setFlag` does for flags.
 */
async function setAllowedTiers(world: DbWorld, tiers: string[], defaultTier: string): Promise<void> {
  const [before] = await askAsService(`select allowed_tiers, default_tier from public.refund_policy_settings where id`);
  assert.ok(before, "there is no refund_policy_settings row");
  await askAsService(
    `update public.refund_policy_settings set allowed_tiers = $1::text[], default_tier = $2 where id`,
    [tiers, defaultTier],
  );
  if (target().name === "pglite") {
    spec(world).restores.push(async () => {
      await askAsService(
        `update public.refund_policy_settings set allowed_tiers = $1::text[], default_tier = $2 where id`,
        [before.allowed_tiers, before.default_tier],
      );
    });
  }
}

/* ═══ Background ════════════════════════════════════════════════════════ */

Given("the tiers flexible, standard and strict are allowed", async function (this: DbWorld) {
  await setAllowedTiers(this, ["flexible", "standard", "strict"], "standard");
});

/* ═══ Learner withdrawal follows the tier ═══════════════════════════════ */

Given("I hold a paid seat under the {string} policy", async function (this: DbWorld, tier: string) {
  await paidSeatUnder(this, tier);
});

When("I withdraw {string} before the start", async function (this: DbWorld, timing: string) {
  // Move the class, not the clock: the start is `timing` from now. An owner
  // write, which every non-RLS trigger still sees.
  await askAsService(
    `update public.sessions set scheduled_at = now() + make_interval(mins => $2) where id = $1`,
    [classId(this), minutesOf(timing)],
  );
  await actAsMe(this);
  await this.attempt(() => askAsUser(
    `select public.request_refund_for_situation($1, 'learner_withdrawal') as r`, [orderOf(this, "me")],
  ));
  assertSucceeded(this);
  rf(this).result = json(this.lastRows[0]?.r);
});

async function refundsOn(order: string) {
  return askAsService(
    `select id, amount_paise, reason_code, status, rail from public.refunds where order_id = $1 order by created_at`,
    [order],
  );
}

Then("I am refunded {string} of what I paid", async function (this: DbWorld, pct: string) {
  const m = /^(\d+)%$/.exec(pct.trim());
  assert.ok(m, `cannot read the percentage "${pct}"`);
  const paid = rf(this).amountPaise;
  const expected = Math.floor((paid * Number(m[1])) / 100);
  const r = rf(this).result!;
  assert.equal(Number(r.amount_paise), expected, `refunded ${String(r.amount_paise)} paise of ${paid}, expected ${expected} (${pct}); basis: ${String(r.basis)}`);
  const rows = await refundsOn(orderOf(this, "me"));
  const total = rows.reduce((sum, x) => sum + Number(x.amount_paise), 0);
  assert.equal(total, expected, `the refunds written for the order total ${total} paise, expected ${expected}`);
  if (expected === 0) {
    assert.equal(r.refund_id, null, "a refund row was written for nothing owed");
    assert.equal(r.seat_released, true, "withdrawing with nothing owed still gives up the seat");
  }
});

Then("the refund reason code is {string}", async function (this: DbWorld, code: string) {
  const r = rf(this).result!;
  assert.equal(r.reason_code, code, `the refund was filed as ${String(r.reason_code)}`);
  for (const row of await refundsOn(orderOf(this, "me"))) {
    assert.equal(row.reason_code, code, `a refund row on the order is filed as ${String(row.reason_code)}`);
  }
});

/* ═══ Non-delivery always refunds in full ═══════════════════════════════ */

/**
 * Each situation made TRUE of the class, then the learner asks for what
 * happened. "The mentor cancels" uses the partner's own `cancel_session`;
 * the others are the end states the sweeps and the live room write
 * (owner writes, through `enforce_session_transition`).
 */
const SITUATIONS: Record<string, { code: string; arrange: (world: DbWorld) => Promise<void> }> = {
  "the mentor cancels": {
    code: "mentor_cancelled",
    arrange: async (world) => {
      await actAs(world, "partner");
      await world.attempt(() => askAsUser(
        `select public.cancel_session($1, 'The Learning Partner is unwell') as r`, [classId(world)],
      ));
      assertSucceeded(world);
    },
  },
  "the pool never reaches its floor": {
    code: "pool_not_filled",
    arrange: async (world) => {
      await askAsService(
        `update public.sessions set status = 'cancelled', cancelled_at = now(),
                cancelled_reason = 'the pool did not reach its floor' where id = $1`,
        [classId(world)],
      );
    },
  },
  "the mentor does not attend": {
    code: "mentor_no_show",
    arrange: async (world) => {
      await askAsService(`update public.sessions set status = 'confirmed' where id = $1`, [classId(world)]);
      await askAsService(`update public.sessions set status = 'mentor_no_show' where id = $1`, [classId(world)]);
    },
  },
  "nobody attends and it is not held": {
    code: "not_held",
    arrange: async (world) => {
      await askAsService(`update public.sessions set status = 'not_held' where id = $1`, [classId(world)]);
    },
  },
  "the platform cancels the session": {
    code: "platform_cancelled",
    arrange: async (world) => {
      await askAsService(
        `update public.sessions set status = 'cancelled', cancelled_at = now(),
                cancelled_reason = 'cancelled by the platform' where id = $1`,
        [classId(world)],
      );
    },
  },
};

When("{string} occurs", async function (this: DbWorld, situation: string) {
  const s = SITUATIONS[situation];
  assert.ok(s, `no arrangement for "${situation}"`);
  await s.arrange(this);
  await actAsMe(this);
  // The learner's quote first, so "the tier was not consulted" is read from
  // the answer that priced it, not from an order with nothing left.
  await this.attempt(() => askAsUser(`select public.compute_refund($1, $2) as r`, [orderOf(this, "me"), s.code]));
  assertSucceeded(this);
  rf(this).quote = json(this.lastRows[0]?.r);
  await this.attempt(() => askAsUser(
    `select public.request_refund_for_situation($1, $2) as r`, [orderOf(this, "me"), s.code],
  ));
  assertSucceeded(this);
  rf(this).result = json(this.lastRows[0]?.r);
});

Then("I am refunded 100%", async function (this: DbWorld) {
  const paid = rf(this).amountPaise;
  const r = rf(this).result!;
  assert.equal(Number(r.amount_paise), paid, `refunded ${String(r.amount_paise)} of ${paid} paise; basis: ${String(r.basis)}`);
  const rows = await refundsOn(orderOf(this, "me"));
  assert.equal(rows.length, 1, `${rows.length} refund rows for one non-delivery`);
  assert.equal(Number(rows[0]!.amount_paise), paid);
});

Then("the tier was not consulted", function (this: DbWorld) {
  const q = rf(this).quote;
  assert.ok(q, "no quote was taken in this scenario");
  assert.equal(q.tier_consulted, false, `the quote consulted the tier: ${JSON.stringify(q)}`);
  assert.equal(Number(q.refund_bps), 10000, `the quote was ${String(q.refund_bps)} bps, not the full amount`);
});

/* ═══ The policy is frozen at purchase ══════════════════════════════════ */

Given("I paid under the {string} policy", async function (this: DbWorld, tier: string) {
  await paidSeatUnder(this, tier);
});

When("the mentor later changes the session to {string}", async function (this: DbWorld, tier: string) {
  await partnerSetsTier(this, tier);
  const [row] = await askAsService(`select tier from public.session_refund_policy where session_id = $1`, [classId(this)]);
  assert.equal(row?.tier, tier, "the class's tier did not change");
});

Then("my order retains {word}", async function (this: DbWorld, tier: string) {
  // As me, through order_policy_party_read: what I can see is what I agreed.
  await actAsMe(this);
  const rows = await askAsUser(
    `select o.tier, p.tier as policy_tier from public.order_refund_policy o
       join public.refund_policies p on p.id = o.policy_id where o.order_id = $1`,
    [orderOf(this, "me")],
  );
  assert.equal(rows.length, 1, "I cannot read the terms frozen on my own order");
  assert.equal(rows[0]!.tier, tier);
  assert.equal(rows[0]!.policy_tier, tier, "the frozen policy row is not the tier I paid under");
});

Then("new enrolments get {word}", async function (this: DbWorld, tier: string) {
  await freshPerson(this, "newcomer", "learner");
  await paidOrder(this, "newcomer");
  const frozen = await freeze(this, "newcomer");
  assert.equal(frozen.tier, tier, `a new enrolment was frozen under ${String(frozen.tier)}`);
});

Then("an attempt to alter my order's policy is rejected with {string}", async function (this: DbWorld, code: string) {
  // As the OWNER, past RLS: only the trigger stands in the way. (As the
  // learner there is no UPDATE policy at all, which matches zero rows
  // silently — that would prove nothing about the freeze.)
  await this.attempt(() => askAsService(
    `update public.order_refund_policy
        set tier = 'strict', policy_id = (public.current_refund_policy('strict')).id
      where order_id = $1 returning order_id`,
    [orderOf(this, "me")],
  ));
  assertRefused(this, code);
  await this.attempt(() => askAsService(
    `delete from public.order_refund_policy where order_id = $1 returning order_id`, [orderOf(this, "me")],
  ));
  assertRefused(this, code);
});

/* ═══ Free sessions have no policy ══════════════════════════════════════ */

Given("a session priced at zero", async function (this: DbWorld) {
  await makeClass(this, { pricePaise: 0, startsInMinutes: 5 * DAY_MINUTES });
});

Then("no refund policy is shown", async function (this: DbWorld) {
  await iAm(this, "learner");
  await this.attempt(() => askAsUser(
    `select tier from public.session_refund_policy where session_id = $1`, [classId(this)],
  ));
  assertSucceeded(this);
  assert.equal(this.lastRows.length, 0, "a free class carries refund terms");
  // The control: the table is readable at all (the terms are public, 022).
  await this.attempt(() => askAsUser(`select tier from public.refund_policies where effective_to is null`));
  assertSucceeded(this);
  assert.ok(this.lastRows.length >= 3, "the tiers themselves are not readable, so the absence above proves nothing");
});

Then("setting a tier on it is rejected with {string}", async function (this: DbWorld, code: string) {
  await actAs(this, "partner");
  await this.attempt(() => askAsUser(
    `select public.set_session_refund_policy($1, 'flexible') as r`, [classId(this)],
  ));
  assertRefused(this, code);
  const rows = await askAsService(`select 1 from public.session_refund_policy where session_id = $1`, [classId(this)]);
  assert.equal(rows.length, 0, "the refused tier was written anyway");
});

/* ═══ The credit expiry sweep never changes a balance ═══════════════════ */

Given("a learner with credit that lapsed yesterday and credit good for a month", async function (this: DbWorld) {
  const learner = await freshPerson(this, "credit holder", "learner");
  const rows = await askAsService(
    `insert into public.learner_credit_ledger (user_id, delta_paise, kind, reason, expires_at)
     values ($1, 30000, 'promotional', 'spec: lapsed credit', now() - interval '1 day'),
            ($1, 20000, 'promotional', 'spec: live credit',   now() + interval '30 days')
     returning id, delta_paise`,
    [learner.id],
  );
  rf(this).lapsedEntry = String(rows.find((r) => Number(r.delta_paise) === 30000)!.id);
  rf(this).goodPaise = 20000;
});

async function balanceOf(world: DbWorld, who: string): Promise<number> {
  const p = await actAs(world, who);
  const [row] = await askAsUser(`select public.credit_balance($1) as b`, [p.id]);
  return Number(row?.b);
}

Then("their spendable balance already excludes the lapsed credit", async function (this: DbWorld) {
  const b = await balanceOf(this, "credit holder");
  assert.equal(b, rf(this).goodPaise, `the balance is ${b} paise, expected only the live ${rf(this).goodPaise}`);
  rf(this).balanceBefore = b;
});

When("the campaign sweep runs ten times", async function (this: DbWorld) {
  for (let i = 0; i < 10; i++) {
    await this.attempt(() => askAsPlatform(`select public.expire_lapsed_credit() as n`));
    assertSucceeded(this);
  }
});

Then("their spendable balance is unchanged", async function (this: DbWorld) {
  const b = await balanceOf(this, "credit holder");
  assert.equal(b, rf(this).balanceBefore, `ten sweeps moved the balance from ${rf(this).balanceBefore} to ${b}`);
});

Then("exactly one expiry entry exists, naming the entry it cancels", async function (this: DbWorld) {
  const rows = await askAsService(
    `select delta_paise, expires_entry_id from public.learner_credit_ledger where user_id = $1 and kind = 'expiry'`,
    [personNamed(this, "credit holder").id],
  );
  assert.equal(rows.length, 1, `${rows.length} expiry entries after ten sweeps`);
  assert.equal(rows[0]!.expires_entry_id, rf(this).lapsedEntry, "the expiry does not name the lapsed entry");
  assert.equal(Number(rows[0]!.delta_paise), -30000, "the expiry is not the negative of the lapsed amount");
});

Then("the lapsed entry itself was never deleted", async function (this: DbWorld) {
  const rows = await askAsService(
    `select delta_paise from public.learner_credit_ledger where id = $1`, [rf(this).lapsedEntry],
  );
  assert.equal(rows.length, 1, "the lapsed entry is gone");
  assert.equal(Number(rows[0]!.delta_paise), 30000);
});

/* ═══ Only the service role may settle a refund as credit ═══════════════ */

When("I call {string} directly", async function (this: DbWorld, fn: string) {
  assert.equal(fn, "settle_refund_as_credit", `no arrangement for calling ${fn}`);
  // My own pending refund, so the only thing standing in the way is who I am.
  await makeClass(this, { pricePaise: PRICE, startsInMinutes: 10 * DAY_MINUTES });
  await paidOrder(this, "me");
  const [refund] = await askAsService(
    `insert into public.refunds (order_id, amount_paise, reason, requested_by, reason_code, status)
     values ($1, $2, 'spec: a withdrawal waiting for its rail', $3, 'policy_withdrawal', 'pending') returning id`,
    [orderOf(this, "me"), PRICE, me(this).id],
  );
  this.ids.set("refund", String(refund!.id));
  await actAsMe(this);
  await this.attempt(() => askAsUser(`select public.settle_refund_as_credit($1, null, true) as r`, [refund!.id]));
});

Then("calling {string} is refused even as a finance admin", async function (this: DbWorld, fn: string) {
  // First: the learner's refused call minted nothing and left the refund pending.
  const [refund] = await askAsService(`select status, rail from public.refunds where id = $1`, [this.ids.get("refund")]);
  assert.equal(refund?.status, "pending", "the refused settlement changed the refund");
  const minted = await askAsService(
    `select 1 from public.learner_credit_ledger where source_refund_id = $1`, [this.ids.get("refund")],
  );
  assert.equal(minted.length, 0, "the refused settlement minted credit");

  assert.equal(fn, "expire_lapsed_credit", `no arrangement for calling ${fn}`);
  await freshPerson(this, "finance admin", "admin", { scopes: ["finance"] });
  await actAs(this, "finance admin");
  await this.attempt(() => askAsUser(`select public.expire_lapsed_credit() as n`));
  // FORBIDDEN from the body on PGlite (which re-grants EXECUTE), or 42501
  // from the grant on QA (159 revokes it from authenticated). Either is
  // the refusal; neither may succeed.
  assertRefused(this);
});

/* ═══ The rail: a class that did not happen, and a learner's own choice ═ */

interface RailState { refundId?: string; settleError?: string | null; settleCode?: string | null; balanceBefore?: number }
const rails = new WeakMap<DbWorld, RailState>();
function rl(world: DbWorld): RailState {
  let s = rails.get(world);
  if (!s) { s = {}; rails.set(world, s); }
  return s;
}

/** "on" / "off": the flag the service reads (service.ts:683), ancestors included. */
Given("the store credit rail is {word}", async function (this: DbWorld, state: string) {
  if (state === "on") await flagOn(this, "enableStoreCreditRail");
  else if (state === "off") await flagOff(this, "enableStoreCreditRail");
  else throw new Error(`[refunds] the rail is "on" or "off", not "${state}"`);
});

/**
 * The platform's own refund grant (158/159). One row, unique by
 * `refund_grants_platform_unique`, so it is updated if it exists and
 * inserted if not — and on PGlite put back after the scenario.
 */
Given("the platform default rail is {string}", async function (this: DbWorld, rail: string) {
  const [before] = await askAsService(`select * from public.refund_grants where scope = 'platform'`);
  if (before) {
    await askAsService(`update public.refund_grants set default_refund_rail = $1 where id = $2`, [rail, before.id]);
  } else {
    const setter = await freshPerson(this, "rail setter", "admin");
    await askAsService(
      `insert into public.refund_grants (scope, subject_id, default_refund_rail, set_by, reason)
       values ('platform', null, $1, $2, 'spec: the platform default rail')`,
      [rail, setter.id],
    );
  }
  if (target().name === "pglite") {
    spec(this).restores.push(async () => {
      if (before) {
        await askAsService(`update public.refund_grants set default_refund_rail = $1 where id = $2`,
          [before.default_refund_rail, before.id]);
      } else {
        await askAsService(`delete from public.refund_grants where scope = 'platform'`);
      }
    });
  }
});

/** A paid seat for "me" on a class its partner then cancels — a class not delivered. */
async function undeliveredClass(world: DbWorld): Promise<void> {
  await makeClass(world, { pricePaise: PRICE, startsInMinutes: 6 * DAY_MINUTES });
  await iAm(world, "learner");
  await paidOrder(world, "me");
  await SITUATIONS["the mentor cancels"]!.arrange(world);
  rl(world).balanceBefore = await balanceOf(world, "me");
}

/** The learner asks for what happened; the intent is written (pending). */
async function learnerAsksForNonDelivery(world: DbWorld): Promise<string> {
  await actAsMe(world);
  await world.attempt(() => askAsUser(
    `select public.request_refund_for_situation($1, 'mentor_cancelled') as r`, [orderOf(world, "me")],
  ));
  assertSucceeded(world);
  const r = json(world.lastRows[0]?.r);
  assert.equal(r.reason_code, "non_delivery", `the refund was filed as ${String(r.reason_code)}`);
  rf(world).result = r;
  rl(world).refundId = String(r.refund_id);
  return String(r.refund_id);
}

/** What `settleAsCreditIfThatIsTheRail` asks next, as the platform. */
async function railFor(world: DbWorld, code: string): Promise<Record<string, unknown>> {
  const [row] = await askAsPlatform(
    `select default_rail, learner_may_choose, decided_by from public.resolve_refund_rail($1, $2, $3)`,
    [me(world).id, personNamed(world, "partner").id, code],
  );
  assert.ok(row, "resolve_refund_rail answered nothing");
  return row;
}

When("a class is not delivered and the learner is refunded", async function (this: DbWorld) {
  await undeliveredClass(this);
  const refundId = await learnerAsksForNonDelivery(this);
  const rail = await railFor(this, "non_delivery");
  assert.equal(rail.default_rail, "cash", `the rail for a class not delivered resolved to ${String(rail.default_rail)}`);
  // The service would stop here and go to the gateway. Ask the database
  // the question anyway, as the platform, with nobody having asked for
  // credit: the promise must hold even for a caller that skipped the check.
  await this.attempt(() => askAsPlatform(`select public.settle_refund_as_credit($1, null, false) as r`, [refundId]));
  rl(this).settleError = this.lastError;
  rl(this).settleCode = this.lastErrorCode;
});

Given("a class was not delivered", async function (this: DbWorld) {
  await undeliveredClass(this);
});

When("the learner asks for the refund as credit", async function (this: DbWorld) {
  const refundId = await learnerAsksForNonDelivery(this);
  const rail = await railFor(this, "non_delivery");
  assert.equal(rail.learner_may_choose, true, "a learner whose class did not happen may not choose credit");
  // `settleAsCreditIfThatIsTheRail` with preference "credit" (service.ts:698, 720).
  await this.attempt(() => askAsPlatform(`select public.settle_refund_as_credit($1, null, true) as r`, [refundId]));
  assertSucceeded(this);
});

Then("the refund is settled as {string}", async function (this: DbWorld, rail: string) {
  const id = rl(this).refundId;
  assert.ok(id, "no refund in this scenario");
  const [row] = await askAsService(`select status, rail, amount_paise from public.refunds where id = $1`, [id]);
  const minted = await askAsService(
    `select delta_paise, user_id from public.learner_credit_ledger where source_refund_id = $1 and kind = 'refund_credit'`, [id],
  );
  if (rail === "cash") {
    assert.notEqual(row?.rail, "credit", "the refund was settled as credit");
    assert.equal(row?.status, "pending", `a cash refund waits for the gateway, but it is ${String(row?.status)}`);
    assert.equal(minted.length, 0, "credit was minted for a cash refund");
  } else if (rail === "credit") {
    assert.equal(row?.rail, "credit", `the refund is on the ${String(row?.rail)} rail`);
    assert.equal(row?.status, "processed", "a refund settled in credit is processed — no gateway leg remains");
    assert.equal(minted.length, 1, "no credit entry was written for the refund");
    assert.equal(Number(minted[0]!.delta_paise), Number(row?.amount_paise));
    assert.equal(minted[0]!.user_id, me(this).id, "the credit went to somebody other than the learner");
  } else {
    throw new Error(`[refunds] a rail is "cash" or "credit", not "${rail}"`);
  }
});

Then("their credit balance is unchanged", async function (this: DbWorld) {
  const after = await balanceOf(this, "me");
  assert.equal(after, rl(this).balanceBefore, `the credit balance moved from ${rl(this).balanceBefore} to ${after}`);
});

Then("the refusal came from the database, not from application code", function (this: DbWorld) {
  const err = rl(this).settleError;
  assert.ok(err, "settle_refund_as_credit accepted credit nobody asked for, for a class that did not happen");
  assert.match(err, /^CASH_REQUIRED\b/, `refused, but not by the cash rule: ${err}`);
});

Then("it is recorded as chosen by the learner, not by the platform", async function (this: DbWorld) {
  const id = rl(this).refundId;
  const [row] = await askAsService(`select rail_chosen_by from public.refunds where id = $1`, [id]);
  assert.equal(row?.rail_chosen_by, "learner", `the rail is recorded as chosen by ${String(row?.rail_chosen_by)}`);
  const audit = await askAsService(
    `select metadata->>'railChosenBy' as by from public.audit_log
      where action = 'refund.settled_as_credit' and entity_id = $1`, [id],
  );
  assert.equal(audit.length, 1, "the credit settlement was not audited");
  assert.equal(audit[0]!.by, "learner");
});

/* ═══ Chargebacks (020) — intake through `record_chargeback` ════════════ */
/*
 *  The intake is `recordChargeback` (payments/chargebacks.ts:30) on the
 *  service store: a gateway notification with no user behind it. The order
 *  is found by its gateway order id, as the aggregator names it.
 */

interface ChargebackState { gatewayId?: string; result?: Record<string, unknown>; order?: string }
const cbs = new WeakMap<DbWorld, ChargebackState>();
function cb(world: DbWorld): ChargebackState {
  let s = cbs.get(world);
  if (!s) { s = {}; cbs.set(world, s); }
  return s;
}

/** A learner's paid order on a fresh class; `released` marks the money as gone to the partner. */
async function chargeableOrder(world: DbWorld, released: boolean): Promise<string> {
  await makeClass(world, { pricePaise: PRICE, startsInMinutes: 4 * DAY_MINUTES });
  await freshPerson(world, "card holder", "learner");
  const order = await paidOrder(world, "card holder");
  if (released) {
    await askAsService(`update public.payment_orders set status = 'released', released_at = now() where id = $1`, [order]);
  }
  cb(world).order = order;
  cb(world).gatewayId = `chb_spec_${order.replace(/-/g, "").slice(0, 16)}`;
  return order;
}

async function chargebackArrives(world: DbWorld): Promise<void> {
  const [o] = await askAsService(`select gateway_order_id, amount_paise from public.payment_orders where id = $1`, [cb(world).order]);
  await world.attempt(() => askAsPlatform(
    `select public.record_chargeback($1, $2, $3, $4) as r`,
    [cb(world).gatewayId, o!.gateway_order_id, Number(o!.amount_paise), "spec: the cardholder disputed the charge"],
  ));
  assertSucceeded(world);
  cb(world).result = json(world.lastRows[0]?.r);
}

Given("an order is paid_held and a chargeback arrives", async function (this: DbWorld) {
  await chargeableOrder(this, false);
  await chargebackArrives(this);
});

Then("the order becomes {string}", async function (this: DbWorld, status: string) {
  const [o] = await askAsService(`select status from public.payment_orders where id = $1`, [cb(this).order]);
  assert.equal(o?.status, status);
});

Then("the learner's seat is released", async function (this: DbWorld) {
  const [seat] = await askAsService(
    `select seat_status from public.session_participants where session_id = $1 and user_id = $2`,
    [classId(this), personNamed(this, "card holder").id],
  );
  assert.equal(seat?.seat_status, "released", `the seat is ${String(seat?.seat_status)}`);
});

Then("no recovery case is opened", async function (this: DbWorld) {
  const rows = await askAsService(
    `select 1 from public.recovery_cases rc join public.chargebacks c on c.id = rc.chargeback_id where c.order_id = $1`,
    [cb(this).order],
  );
  assert.equal(rows.length, 0, "a recovery case was opened for money that never left");
  assert.equal(cb(this).result?.recovery_case_id ?? null, null);
});

Then("no payout is made", async function (this: DbWorld) {
  const rows = await askAsService(`select 1 from public.payouts where order_id = $1`, [cb(this).order]);
  assert.equal(rows.length, 0, "a payout exists for a charged-back order");
});

Given("a chargeback with a given aggregator id has been recorded", async function (this: DbWorld) {
  // After release, so the first intake opens a recovery case and "no
  // SECOND case" is a real claim rather than zero-equals-zero.
  await chargeableOrder(this, true);
  await chargebackArrives(this);
  assert.equal(cb(this).result?.created, true);
  assert.ok(cb(this).result?.recovery_case_id, "arrangement: the first intake should open a recovery case");
});

When("the same aggregator id arrives again", async function (this: DbWorld) {
  await chargebackArrives(this);
});

Then("no second chargeback row is created", async function (this: DbWorld) {
  assert.equal(cb(this).result?.created, false, "the retry reported a new chargeback");
  const rows = await askAsService(`select 1 from public.chargebacks where gateway_chargeback_id = $1`, [cb(this).gatewayId]);
  assert.equal(rows.length, 1, `${rows.length} chargeback rows for one aggregator id`);
});

Then("no second recovery case is opened", async function (this: DbWorld) {
  const rows = await askAsService(
    `select 1 from public.recovery_cases rc join public.chargebacks c on c.id = rc.chargeback_id where c.order_id = $1`,
    [cb(this).order],
  );
  assert.equal(rows.length, 1, `${rows.length} recovery cases for one chargeback`);
});

Given("a chargeback arrives", async function (this: DbWorld) {
  await chargeableOrder(this, false);
  // What there is to gather: one material and two declared milestones, none
  // delivered, and nobody has attended yet (the class is ahead).
  await askAsService(
    `with m as (
       insert into public.session_materials (session_id, title, storage_path, uploaded_by)
       values ($1::uuid, 'Spec notes', 'spec/' || $1::text || '/notes.pdf', $2::uuid) returning 1
     )
     insert into public.session_deliverables (session_id, label, sort_order, tranche)
     values ($1::uuid, 'Stage one', 1, 1), ($1::uuid, 'Stage two', 2, 2)`,
    [classId(this), personNamed(this, "partner").id],
  );
  await chargebackArrives(this);
});

async function evidence(world: DbWorld): Promise<Record<string, unknown>> {
  const [row] = await askAsService(
    `select evidence from public.chargebacks where gateway_chargeback_id = $1`, [cb(world).gatewayId],
  );
  assert.ok(row, "no chargeback was recorded");
  return json(row.evidence);
}

Then("attendance records and the session state are attached to the case", async function (this: DbWorld) {
  const e = await evidence(this);
  const [s] = await askAsService(`select status from public.sessions where id = $1`, [classId(this)]);
  assert.equal(e.session_status, s?.status, `the evidence says ${String(e.session_status)}, the class is ${String(s?.status)}`);
  assert.equal(e.learner_attended, false);
  assert.equal(Number(e.attendance_count), 0);
  assert.ok(e.assembled_at, "the evidence carries no time of assembly");
});

Then("the count of delivered materials is attached to the case", async function (this: DbWorld) {
  assert.equal(Number((await evidence(this)).materials_delivered), 1);
});

Then("the declared-versus-completed milestones are attached to the case", async function (this: DbWorld) {
  const e = await evidence(this);
  assert.equal(Number(e.deliverables_declared), 2);
  assert.equal(Number(e.deliverables_completed), 0);
});

/* ═══ A held mentor cannot be paid again (020 hold, 267 release) ═══════ */
/*
 *  The door is the app's: `releasePayout` → `release_split_payout` as
 *  finance staff, which with no co-teacher is `release_payout` (267:861),
 *  whose hold check is 267:916-920.
 */

/** The class happened: moved into the past, then live, then completed (owner writes, through the transition trigger). */
async function classRan(cls: string): Promise<void> {
  await askAsService(`update public.sessions set scheduled_at = now() - interval '3 hours' where id = $1`, [cls]);
  await askAsService(`update public.sessions set status = 'live' where id = $1`, [cls]);
  await askAsService(
    `update public.sessions set status = 'completed', completed_at = now() - interval '2 hours' where id = $1`, [cls],
  );
}

async function financeRelease(world: DbWorld, order: string, tranche = 1): Promise<void> {
  const finance = await personOrNew(world, "finance staff", "admin", { scopes: ["finance"] });
  await actAs(world, finance.key);
  await world.attempt(() => askAsUser(`select public.release_split_payout($1, $2) as r`, [order, tranche]));
}

Given("an open recovery case against a mentor", async function (this: DbWorld) {
  await makeClass(this, { pricePaise: PRICE, startsInMinutes: 4 * DAY_MINUTES });
  await freshPerson(this, "card holder", "learner");
  await freshPerson(this, "second learner", "learner");
  const charged = await paidOrder(this, "card holder");
  await paidOrder(this, "second learner");
  await classRan(classId(this));
  // KYC verified at the gateway, so the hold is the only thing left to refuse a release.
  const partner = personNamed(this, "partner");
  await askAsService(
    `insert into public.payout_accounts (user_id, gateway_account_ref, kyc_status) values ($1, $2, 'verified')`,
    [partner.id, `acc_spec_${partner.id.replace(/-/g, "").slice(0, 16)}`],
  );
  // The card holder's money goes to the partner through the product's own
  // release, and THEN their bank claws it back: the expensive case.
  await financeRelease(this, charged);
  assertSucceeded(this);
  cb(this).order = charged;
  cb(this).gatewayId = `chb_spec_${charged.replace(/-/g, "").slice(0, 16)}`;
  await chargebackArrives(this);
  assert.ok(cb(this).result?.recovery_case_id, `arrangement: no recovery case was opened (${JSON.stringify(cb(this).result)})`);
  const [acct] = await askAsService(`select payouts_held from public.payout_accounts where user_id = $1`, [partner.id]);
  assert.equal(acct?.payouts_held, true, "arrangement: the open recovery case did not hold the partner's payouts");
});

When("an admin attempts to release another tranche to them", async function (this: DbWorld) {
  await financeRelease(this, orderOf(this, "second learner"));
  // The refusal must also have moved nothing: no payout row, the order still held.
  const paid = await askAsService(`select 1 from public.payouts where order_id = $1`, [orderOf(this, "second learner")]);
  assert.equal(paid.length, 0, "a payout row was written for a mentor whose payouts are held");
});

Then("an admin can submit them as representment evidence", async function (this: DbWorld) {
  await freshPerson(this, "finance reviewer", "admin", { scopes: ["finance"] });
  await actAs(this, "finance reviewer");
  const [c] = await askAsService(`select id, evidence from public.chargebacks where gateway_chargeback_id = $1`, [cb(this).gatewayId]);
  await this.attempt(() => askAsUser(`select public.submit_chargeback_evidence($1) as r`, [c!.id]));
  assertSucceeded(this);
  const [after] = await askAsService(`select status, evidence_submitted_at from public.chargebacks where id = $1`, [c!.id]);
  assert.equal(after?.status, "representing");
  assert.ok(after?.evidence_submitted_at, "the submission time was not recorded");
  const audit = await askAsService(
    `select metadata from public.audit_log where action = 'chargeback.represented' and entity_id = $1`, [String(c!.id)],
  );
  assert.equal(audit.length, 1, "the submission was not audited");
  assert.equal(Number(json(audit[0]!.metadata).materials_delivered), 1, "the audited evidence is not what was assembled");
});