/**
 * ═══════════════════════════════════════════════════════════════════════
 *  STEPS FOR THIS WEEK'S FEATURES (week of 5-11 Oct 2026), on either target
 * ═══════════════════════════════════════════════════════════════════════
 *
 *    roster-seat-doors.feature       248, 268
 *    paid-seat-checkout.feature      267 (create_payment_order), 233 (attach_gateway_order)
 *    pool-partner-choice.feature     265, 266, 267
 *    payment-stage-authoring.feature 255, 258, 264, 266, 267
 *    field-choice.feature            262 (the DB half; 252's page half is cited)
 *    search-query-first.feature      269 — NOT WRITTEN YET (scope freeze, 12 Oct)
 *
 * Every door is called the way the app calls it: the RPC the repository
 * names (src/lib/db/repositories/*.ts), as `authenticated`, so RLS, grants
 * and `auth.uid()` all apply. Arrangement is written as the table owner and
 * every trigger except the client-write guards (256, 265, 266) still fires.
 *
 * ⚠️  ONE STEP TEXT, ONE DEFINITION. Every phrase below is scoped to its
 *     own domain ("the roster class", "the pool", "the staged class") so
 *     it cannot match another file's pattern, and the generic outcome steps
 *     ("it succeeds", "the claim is refused with code …") come from
 *     common-spec.steps.ts and are not redefined here.
 */
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { askAsAnon, askAsService, askAsUser, becomeUser, target, type DbWorld, type Rows } from "./dbWorld";
import {
  actAs, assertRefused, assertSucceeded, freshPerson, makeClass, personNamed, refusalCode, spec,
} from "./spec-helpers";

/* ── Small shared things ────────────────────────────────────────────────── */

/** `json` comes back parsed from one driver and as text from another. */
function json(value: unknown): Record<string, unknown> {
  if (typeof value === "string") return JSON.parse(value) as Record<string, unknown>;
  return (value ?? {}) as Record<string, unknown>;
}

interface Outcome { label: string; error: string | null; code: string | null; rows: Rows }

/** Run one attempt and keep its outcome, without disturbing an earlier one. */
async function tryOne(world: DbWorld, label: string, run: () => Promise<Rows>): Promise<Outcome> {
  await world.attempt(run);
  return { label, error: world.lastError, code: world.lastErrorCode, rows: world.lastRows };
}

interface WeekState {
  /** roster-seat-doors: what each door answered, for the class and for no class. */
  doors: { roster: Outcome; missing: Outcome }[];
  pair: Outcome[];
  cohortId?: string;
}

const weekStates = new WeakMap<DbWorld, WeekState>();
function week(world: DbWorld): WeekState {
  let s = weekStates.get(world);
  if (!s) { s = { doors: [], pair: [] }; weekStates.set(world, s); }
  return s;
}

function idOf(world: DbWorld, name: string): string {
  const id = spec(world).classes.get(name.toLowerCase());
  if (!id) throw new Error(`[this-week] no class called "${name}" in this scenario`);
  return id;
}

/* ═══════════════════════════════════════════════════════════════════════
 *  roster-seat-doors.feature — 248, 268
 * ═══════════════════════════════════════════════════════════════════════
 *  The six definer doors 248 patched (268:71-72), as the app reaches them:
 *    create_payment_order(class)            startCheckout → payments.createOrder
 *    create_seat_order(class, [people])     a payer buying seats
 *    admit_to_session(class, learner)       self-admit through a join window
 *    join_waitlist(class)                   waitlist.join
 *    claim_waitlist_seat(class)             waitlist.claim
 *    offer_next_waitlist_seat(class, 12)    respondToChange's lever — FORBIDDEN
 *                                           to a stranger on ANY class (248:146-154),
 *                                           so it says nothing about roster either
 *  and the two table doors 247 narrowed (`participants_self_enrol`,
 *  `waitlist_self_join`), which read the sessions policy and so hide a
 *  roster class from the write too.
 */

/** A roster class (148), attached to a coaching centre's batch (037, 248). */
Given("a roster class of a private batch", async function (this: DbWorld) {
  const cls = await makeClass(this, { capacity: 5 }, "roster class");
  const partner = personNamed(this, "partner");
  await askAsService(`update public.sessions set visibility = 'roster' where id = $1`, [cls]);
  const [inst] = await askAsService(
    `insert into public.institutions (name, kind, created_by)
     values ($1, 'coaching_centre', $2) returning id`,
    [`Spec centre ${cls.slice(0, 8)}`, partner.id],
  );
  const [cohort] = await askAsService(
    `insert into public.cohorts (institution_id, name, vertical_key, created_by)
     values ($1, $2, 'bpsc', $3) returning id`,
    [inst!.id, `Spec batch ${cls.slice(0, 8)}`, partner.id],
  );
  week(this).cohortId = String(cohort!.id);
  await askAsService(
    `insert into public.cohort_sessions (cohort_id, session_id, attached_by) values ($1, $2, $3)`,
    [cohort!.id, cls, partner.id],
  );
});

Given("an outsider who is not in the batch", async function (this: DbWorld) {
  await freshPerson(this, "outsider", "learner");
});

Given("a student who is an active member of the batch", async function (this: DbWorld) {
  const student = await freshPerson(this, "student", "learner");
  await askAsService(
    `insert into public.cohort_members (cohort_id, user_id, member_role, status, joined_at)
     values ($1, $2, 'learner', 'active', now())`,
    [week(this).cohortId, student.id],
  );
});

Given("a public class with the same partner", async function (this: DbWorld) {
  await makeClass(this, { capacity: 5, startsInMinutes: 5 * 24 * 60 }, "public class");
});

Given("an outsider holding a waitlist offer made before the class went private", async function (this: DbWorld) {
  const outsider = await freshPerson(this, "outsider", "learner");
  // Joined while the class was still public; the offer is what the lever
  // would have made. Written as the owner: the point is a STALE entry.
  await askAsService(
    `insert into public.session_waitlist (session_id, user_id, position, status, offered_at, offer_expires_at)
     values ($1, $2, 1, 'offered', now(), now() + interval '12 hours')`,
    [idOf(this, "roster class"), outsider.id],
  );
});

When("the outsider tries every seat door of the roster class", async function (this: DbWorld) {
  const cls = idOf(this, "roster class");
  const nowhere = randomUUID();
  const outsider = await actAs(this, "outsider");
  const doors: [string, string, (id: string) => unknown[]][] = [
    ["create_payment_order", `select public.create_payment_order($1) as r`, (id) => [id]],
    ["create_seat_order", `select public.create_seat_order($1, $2::uuid[]) as r`, (id) => [id, [outsider.id]]],
    ["admit_to_session", `select public.admit_to_session($1, $2) as r`, (id) => [id, outsider.id]],
    ["join_waitlist", `select public.join_waitlist($1) as r`, (id) => [id]],
    ["claim_waitlist_seat", `select public.claim_waitlist_seat($1) as r`, (id) => [id]],
  ];
  for (const [label, sql, args] of doors) {
    const roster = await tryOne(this, label, () => askAsUser(sql, args(cls)));
    const missing = await tryOne(this, `${label} (no such class)`, () => askAsUser(sql, args(nowhere)));
    week(this).doors.push({ roster, missing });
  }
});

Then("every seat door answers NOT_FOUND exactly as it does for a class that does not exist", function (this: DbWorld) {
  const doors = week(this).doors;
  assert.equal(doors.length, 5, "the five definer seat doors were not all tried");
  const wrong = doors.filter(({ roster, missing }) =>
    refusalCode(roster.error) !== "NOT_FOUND" || roster.error !== missing.error);
  assert.deepEqual(
    wrong.map(({ roster, missing }) => `${roster.label}: roster class → ${roster.error ?? "SUCCEEDED"}; no class → ${missing.error ?? "SUCCEEDED"}`),
    [],
    "a seat door let an outsider in, or answered a roster class differently from a class that does not exist",
  );
});

Then("the outsider holds no seat, order or waitlist place in the roster class", async function (this: DbWorld) {
  const [row] = await askAsService(
    `select (select count(*) from public.session_participants where session_id = $1 and user_id = $2 and seat_status <> 'released')::int as seats,
            (select count(*) from public.payment_orders where session_id = $1 and learner_id = $2)::int as orders,
            (select count(*) from public.session_waitlist where session_id = $1 and user_id = $2 and status in ('waiting'))::int as waiting`,
    [idOf(this, "roster class"), personNamed(this, "outsider").id],
  );
  assert.deepEqual(
    { seats: Number(row?.seats), orders: Number(row?.orders), waiting: Number(row?.waiting) },
    { seats: 0, orders: 0, waiting: 0 },
    "an outsider came away from a roster class holding something",
  );
});

When("the outsider claims the offered seat", async function (this: DbWorld) {
  await actAs(this, "outsider");
  await this.attempt(() => askAsUser(`select public.claim_waitlist_seat($1) as r`, [idOf(this, "roster class")]));
});

When("the outsider writes their own reserved seat and waitlist row straight into the tables", async function (this: DbWorld) {
  const cls = idOf(this, "roster class");
  const outsider = await actAs(this, "outsider");
  week(this).pair = [
    await tryOne(this, "session_participants insert", () => askAsUser(
      `insert into public.session_participants (session_id, user_id, seat_status) values ($1, $2, 'reserved') returning user_id`,
      [cls, outsider.id],
    )),
    await tryOne(this, "session_waitlist insert", () => askAsUser(
      `insert into public.session_waitlist (session_id, user_id, position) values ($1, $2, 1) returning user_id`,
      [cls, outsider.id],
    )),
  ];
});

Then("both direct writes are refused by row security", function (this: DbWorld) {
  for (const o of week(this).pair) {
    // 42501 is the SQLSTATE of "new row violates row-level security policy".
    assert.equal(o.code, "42501", `${o.label}: expected a row-security refusal, got ${o.error ?? "SUCCESS"} (${o.code})`);
    assert.match(String(o.error), /row-level security/i, `${o.label}: refused, but not by row security: ${o.error}`);
  }
});

When("the outsider pulls the waitlist lever on both classes", async function (this: DbWorld) {
  await actAs(this, "outsider");
  week(this).pair = [
    await tryOne(this, "roster class", () => askAsUser(`select public.offer_next_waitlist_seat($1, 12) as r`, [idOf(this, "roster class")])),
    await tryOne(this, "public class", () => askAsUser(`select public.offer_next_waitlist_seat($1, 12) as r`, [idOf(this, "public class")])),
  ];
});

Then("both are refused with {string} in the same words", function (this: DbWorld, code: string) {
  const [roster, open] = week(this).pair;
  assert.ok(roster && open, "the lever was not pulled on both classes");
  assert.equal(refusalCode(roster.error), code, `roster class: ${roster.error ?? "SUCCEEDED"}`);
  assert.equal(refusalCode(open.error), code, `public class: ${open.error ?? "SUCCEEDED"}`);
  assert.equal(roster.error, open.error, "the lever told an outsider which class is private");
});

When("the student opens a payment order for the roster class", async function (this: DbWorld) {
  await actAs(this, "student");
  await this.attempt(() => askAsUser(`select public.create_payment_order($1) as r`, [idOf(this, "roster class")]));
});

Then("the student holds a reserved seat and an unpaid order in the roster class", async function (this: DbWorld) {
  const [row] = await askAsService(
    `select (select seat_status from public.session_participants where session_id = $1 and user_id = $2) as seat,
            (select status from public.payment_orders where session_id = $1 and learner_id = $2) as order_status`,
    [idOf(this, "roster class"), personNamed(this, "student").id],
  );
  assert.deepEqual({ seat: row?.seat, order: row?.order_status }, { seat: "reserved", order: "created" });
});

/* ═══════════════════════════════════════════════════════════════════════
 *  paid-seat-checkout.feature — 267, 268, 233 (the SQL half; the feature
 *  file's header cites the vitests for startCheckout's TypeScript half)
 * ═══════════════════════════════════════════════════════════════════════
 *  The door is `create_payment_order(class)`, which `payments.createOrder`
 *  calls (repositories/payments.ts:269) as the first thing startCheckout
 *  does. The gateway binding is `attach_gateway_order(order, gateway id)`
 *  (payments.ts:307), the only way a gateway order is ever tied to ours.
 */

interface OrderFixture { orderId: string; gatewayOrderId: string; seatBefore: Record<string, unknown> | undefined }
const orderFixtures = new WeakMap<DbWorld, OrderFixture>();

/** A priced class and one learner's order on it in `status`, with a TEST-MODE binding. */
async function orderInState(world: DbWorld, status: "paid_held" | "refunded" | "failed"): Promise<void> {
  const cls = await makeClass(world, { pricePaise: 49900 }, "checkout class");
  const learner = await freshPerson(world, "learner", "learner");
  const partner = personNamed(world, "partner");
  // The seat each state leaves behind: paid → confirmed, refunded → given up,
  // failed → a checkout hold that has lapsed.
  const seat = status === "paid_held" ? "confirmed" : status === "refunded" ? "released" : "reserved";
  await askAsService(
    `insert into public.session_participants (session_id, user_id, seat_status, reserved_until)
     values ($1, $2, $3, case when $3 = 'reserved' then now() - interval '1 minute' end)`,
    [cls, learner.id, seat],
  );
  const orderId = randomUUID();
  const gatewayOrderId = `mock_order_${orderId.replace(/-/g, "").slice(0, 20)}`;
  const captured = status !== "failed";
  await askAsService(
    `insert into public.payment_orders
       (id, session_id, learner_id, payer_user_id, mentor_id, gateway, gateway_order_id, gateway_payment_id,
        amount_paise, platform_fee_paise, mentor_amount_paise, refunded_paise, status, paid_at)
     values ($1, $2, $3, $3, $4, 'razorpay', $5, $6, 49900, 0, 49900, $7, $8, $9)`,
    [
      orderId, cls, learner.id, partner.id, gatewayOrderId,
      captured ? `pay_mock_${orderId.replace(/-/g, "").slice(0, 14)}` : null,
      status === "refunded" ? 49900 : 0, status, captured ? new Date() : null,
    ],
  );
  const [before] = await askAsService(
    `select seat_status, reserved_until from public.session_participants where session_id = $1 and user_id = $2`,
    [cls, learner.id],
  );
  orderFixtures.set(world, { orderId, gatewayOrderId, seatBefore: before });
}

function orderFixture(world: DbWorld): OrderFixture {
  const f = orderFixtures.get(world);
  if (!f) throw new Error("[this-week] no order was arranged in this scenario");
  return f;
}

Given("a learner who has paid for a seat in a priced class", async function (this: DbWorld) {
  await orderInState(this, "paid_held");
});

Given("a learner whose order for a priced class was refunded in full", async function (this: DbWorld) {
  await orderInState(this, "refunded");
});

Given("a learner whose payment attempt for a priced class failed", async function (this: DbWorld) {
  await orderInState(this, "failed");
});

Given("a priced class split into a free part and a paid part", async function (this: DbWorld) {
  const cls = await makeClass(this, { pricePaise: 49900 }, "checkout class");
  // Written by the class's partner through chapters_mentor_write (029:190),
  // as `saveMilestone` does (src/lib/sessions/milestones.ts:97-125).
  await actAs(this, "partner");
  const [free] = await askAsUser(
    `insert into public.session_chapters (session_id, title, sort_order, price_paise, duration_minutes)
     values ($1, 'Orientation (free)', 1, 0, 30) returning id`,
    [cls],
  );
  await askAsUser(
    `insert into public.session_chapters (session_id, title, sort_order, price_paise, duration_minutes)
     values ($1, 'The full drill', 2, 49900, 30) returning id`,
    [cls],
  );
  spec(this).classes.set("free part", String(free!.id));
});

Given("a learner who chose only the free part", async function (this: DbWorld) {
  await freshPerson(this, "learner", "learner");
  await actAs(this, "learner");
  // `request_chapters` (119:364), the quote the checkout then honours.
  const [row] = await askAsUser(
    `select public.request_chapters($1, $2::uuid[]) as r`,
    [idOf(this, "checkout class"), [idOf(this, "free part")]],
  );
  assert.equal(Number(json(row?.r).amount_paise), 0, `the free part was quoted at ${JSON.stringify(row?.r)}`);
});

When(/^the learner opens checkout for that class(?: again)?$/, async function (this: DbWorld) {
  await actAs(this, "learner");
  await this.attempt(() => askAsUser(`select public.create_payment_order($1) as r`, [idOf(this, "checkout class")]));
});

Then("the database answers with the existing {string} order and says it created nothing", function (this: DbWorld, status: string) {
  assertSucceeded(this);
  const r = json(this.lastRows[0]?.r);
  assert.equal(r.order_id, orderFixture(this).orderId, `checkout answered with another order: ${JSON.stringify(r)}`);
  assert.equal(r.status, status, `the order came back as ${String(r.status)}`);
  assert.equal(r.created, false, "checkout reported a NEW order for a seat that already has one");
});

Then("the learner still has exactly one order and their seat is untouched", async function (this: DbWorld) {
  const f = orderFixture(this);
  const rows = await askAsService(
    `select o.id, o.status, o.gateway_order_id,
            (select seat_status from public.session_participants p where p.session_id = o.session_id and p.user_id = o.learner_id) as seat_status,
            (select reserved_until from public.session_participants p where p.session_id = o.session_id and p.user_id = o.learner_id) as reserved_until
       from public.payment_orders o
      where o.session_id = $1 and o.learner_id = $2`,
    [idOf(this, "checkout class"), personNamed(this, "learner").id],
  );
  assert.equal(rows.length, 1, `${rows.length} orders for one seat`);
  assert.equal(rows[0]!.gateway_order_id, f.gatewayOrderId, "the order's gateway binding changed");
  assert.equal(rows[0]!.seat_status, f.seatBefore?.seat_status, "checkout changed a seat it had no business touching");
  assert.equal(String(rows[0]!.reserved_until ?? ""), String(f.seatBefore?.reserved_until ?? ""), "checkout moved the seat's hold");
});

Then("that order cannot be bound to a new gateway order", async function (this: DbWorld) {
  const f = orderFixture(this);
  await actAs(this, "learner");
  await this.attempt(() => askAsUser(`select public.attach_gateway_order($1, $2) as r`, [f.orderId, "order_LIVE_spec_second"]));
  assertRefused(this, "CONFLICT");
  const [row] = await askAsService(`select gateway_order_id from public.payment_orders where id = $1`, [f.orderId]);
  assert.equal(row?.gateway_order_id, f.gatewayOrderId, "a settled order was re-bound to a new gateway order");
});

Then("that order can be bound to a live gateway order in place of its test binding", async function (this: DbWorld) {
  const f = orderFixture(this);
  await actAs(this, "learner");
  await this.attempt(() => askAsUser(`select public.attach_gateway_order($1, $2) as r`, [f.orderId, "order_LIVE_spec_retry"]));
  assertSucceeded(this);
  assert.equal(json(this.lastRows[0]?.r).bound, true, `not bound: ${JSON.stringify(this.lastRows[0]?.r)}`);
});

Then("the refusal says there is nothing left to pay for", function (this: DbWorld) {
  // 267's own words for ₹0. The learner reads "the parts … are free"
  // (src/lib/api/response.ts:117), asserted in curatedConflict.test.ts:35-40.
  assert.match(String(this.lastError), /there is nothing left to pay for/, `refused for another reason: ${this.lastError}`);
});

Then("the learner has no order and no seat in that class", async function (this: DbWorld) {
  const [row] = await askAsService(
    `select (select count(*) from public.payment_orders where session_id = $1 and learner_id = $2)::int as orders,
            (select count(*) from public.session_participants where session_id = $1 and user_id = $2)::int as seats`,
    [idOf(this, "checkout class"), personNamed(this, "learner").id],
  );
  assert.deepEqual({ orders: Number(row?.orders), seats: Number(row?.seats) }, { orders: 0, seats: 0 });
});

/* ═══════════════════════════════════════════════════════════════════════
 *  pool-partner-choice.feature — 265, 267
 * ═══════════════════════════════════════════════════════════════════════
 *  Doors, as repositories/campaigns.ts and sessions.ts call them:
 *    mentor_accept_campaign(pool, outline)        campaigns.ts:658
 *    offer_to_teach_pool(pool, outline)           campaigns.ts:830
 *    invite_partner_to_pool(pool, username)       campaigns.ts:854
 *    choose_pool_partner(offer)                   campaigns.ts:871
 *    confirm_campaign_session(pool, at, …)        sessions.ts:645
 *    create_payment_order(class)                  payments.ts:269
 *    cancel_session(class, reason)                scheduling.ts:70
 *    a part: session_chapters under chapters_mentor_write (029:190),
 *    as saveMilestone writes it (src/lib/sessions/milestones.ts:116)
 */

const POOL_PRICE = 10000;
const PLAN = (who: string) => `${who}: part one diagnostics, part two drills, part three a full mock.`;

interface PoolState { poolId: string; offers: Map<string, string>; classId?: string }
const pools = new WeakMap<DbWorld, PoolState>();
function pool(world: DbWorld): PoolState {
  const p = pools.get(world);
  if (!p) throw new Error("[this-week] no pool in this scenario");
  return p;
}

async function poolRow(world: DbWorld): Promise<Record<string, unknown>> {
  const [row] = await askAsService(
    `select status, mentor_id, mentor_outline from public.campaigns where id = $1`, [pool(world).poolId],
  );
  return row ?? {};
}

async function offerAs(world: DbWorld, who: string): Promise<void> {
  await actAs(world, who);
  await world.attempt(() => askAsUser(`select public.offer_to_teach_pool($1, $2) as r`, [pool(world).poolId, PLAN(who)]));
  assertSucceeded(world);
  pool(world).offers.set(who, String(json(world.lastRows[0]?.r).offer_id));
}

async function chooseAs(world: DbWorld, who: string, offerOf: string): Promise<void> {
  await actAs(world, who);
  await world.attempt(() => askAsUser(`select public.choose_pool_partner($1) as r`, [pool(world).offers.get(offerOf)]));
}

Given("an open pool started by a learner, with two verified partners in its track", async function (this: DbWorld) {
  const creator = await freshPerson(this, "creator", "learner");
  const member = await freshPerson(this, "member", "learner");
  await freshPerson(this, "first partner", "partner", { domain: "bpsc" });
  await freshPerson(this, "second partner", "partner", { domain: "bpsc" });
  // Open to partners already, as `openToMentorsIfViable` leaves a pool that
  // reached its floor (campaigns/service.ts:79). Written as the owner: the
  // gathering phase is not what this feature is about.
  const [row] = await askAsService(
    `insert into public.campaigns
       (originator_id, title, vertical_key, per_learner_paise, viability_paise, floor_learners, status, expires_at, description)
     values ($1, $2, 'bpsc', $3, $3, 1, 'open_to_mentors', now() + interval '30 days', 'We want BPSC answer writing taught.')
     returning id`,
    [creator.id, `Spec pool ${creator.id.slice(0, 8)}`, POOL_PRICE],
  );
  pools.set(this, { poolId: String(row!.id), offers: new Map() });
  await askAsService(
    `insert into public.campaign_members (campaign_id, user_id, invite_depth) values ($1, $2, 0), ($1, $3, 1)`,
    [row!.id, creator.id, member.id],
  );
});

Given("the creator has chosen the first partner", async function (this: DbWorld) {
  await offerAs(this, "first partner");
  await chooseAs(this, "creator", "first partner");
  assertSucceeded(this);
});

When("the first partner accepts the pool and then the second partner accepts it", async function (this: DbWorld) {
  await actAs(this, "first partner");
  await this.attempt(() => askAsUser(`select public.mentor_accept_campaign($1, $2) as r`, [pool(this).poolId, PLAN("first partner")]));
  assertSucceeded(this);
  await actAs(this, "second partner");
  await this.attempt(() => askAsUser(`select public.mentor_accept_campaign($1, $2) as r`, [pool(this).poolId, PLAN("second partner")]));
});

Then("the first partner teaches the pool and the second is refused with {string}", async function (this: DbWorld, code: string) {
  assertRefused(this, code);
  const row = await poolRow(this);
  assert.equal(row.status, "mentor_accepted");
  assert.equal(row.mentor_id, personNamed(this, "first partner").id, "the pool is not the first partner's");
});

Then("offering, inviting and choosing are all refused with {string}", async function (this: DbWorld, code: string) {
  const p = pool(this);
  // A standing offer, written as the owner, so choosing is refused on the switch alone.
  const [offer] = await askAsService(
    `insert into public.campaign_partner_offers (campaign_id, partner_id, outline) values ($1, $2, $3) returning id`,
    [p.poolId, personNamed(this, "second partner").id, PLAN("second partner")],
  );
  await actAs(this, "second partner");
  const offering = await tryOne(this, "offer", () => askAsUser(`select public.offer_to_teach_pool($1, $2) as r`, [p.poolId, PLAN("again")]));
  await actAs(this, "creator");
  const inviting = await tryOne(this, "invite", () => askAsUser(`select public.invite_partner_to_pool($1, $2) as r`, [p.poolId, personNamed(this, "second partner").username]));
  const choosing = await tryOne(this, "choose", () => askAsUser(`select public.choose_pool_partner($1) as r`, [offer!.id]));
  for (const o of [offering, inviting, choosing]) {
    assert.equal(refusalCode(o.error), code, `${o.label}: ${o.error ?? "SUCCEEDED"}`);
  }
});

When("both partners offer to teach the pool", async function (this: DbWorld) {
  await offerAs(this, "first partner");
  await offerAs(this, "second partner");
});

Then("a partner who accepts directly is refused with {string}", async function (this: DbWorld, code: string) {
  await actAs(this, "first partner");
  await this.attempt(() => askAsUser(`select public.mentor_accept_campaign($1, $2) as r`, [pool(this).poolId, PLAN("first partner")]));
  assertRefused(this, code);
  assert.equal((await poolRow(this)).status, "open_to_mentors", "a direct accept moved the pool");
});

Then("a member who did not start the pool cannot choose its partner", async function (this: DbWorld) {
  await chooseAs(this, "member", "first partner");
  assertRefused(this, "FORBIDDEN");
  assert.equal((await poolRow(this)).mentor_id, null, "a member chose the pool's partner");
});

When("the creator chooses the first partner's offer", async function (this: DbWorld) {
  await chooseAs(this, "creator", "first partner");
  assertSucceeded(this);
});

When("the creator chooses the second partner's offer", async function (this: DbWorld) {
  await chooseAs(this, "creator", "second partner");
  assertSucceeded(this);
});

Then(/^the (first|second) partner teaches the pool with the plan they offered$/, async function (this: DbWorld, which: string) {
  const who = `${which} partner`;
  const row = await poolRow(this);
  assert.equal(row.status, "mentor_accepted", `the pool is ${String(row.status)}`);
  assert.equal(row.mentor_id, personNamed(this, who).id, `the pool is not the ${who}'s`);
  assert.equal(row.mentor_outline, PLAN(who), "the chosen plan was not carried onto the pool");
  const audit = await askAsService(
    `select 1 from public.audit_log where action = 'campaign.partner_chosen' and entity_id = $1 and actor_id = $2`,
    [pool(this).poolId, personNamed(this, "creator").id],
  );
  assert.equal(audit.length, 1, "the creator's choice wrote no audit row");
});

Then("the second partner's offer is closed", async function (this: DbWorld) {
  const [row] = await askAsService(`select status from public.campaign_partner_offers where id = $1`, [pool(this).offers.get("second partner")]);
  assert.equal(row?.status, "closed");
});

When("the creator invites the second partner by username", async function (this: DbWorld) {
  await actAs(this, "creator");
  // '@' and upper case, as a person types it; resolved exactly (265:1069-1081).
  await this.attempt(() => askAsUser(`select public.invite_partner_to_pool($1, $2) as r`,
    [pool(this).poolId, `@${personNamed(this, "second partner").username.toUpperCase()}`]));
  assertSucceeded(this);
  const r = json(this.lastRows[0]?.r);
  assert.equal(r.partner_id, personNamed(this, "second partner").id, `the invitation reached ${String(r.partner_id)}`);
  assert.equal(r.invited, true);
});

When("the second partner offers to teach the pool", async function (this: DbWorld) {
  await offerAs(this, "second partner");
  assert.equal(json(this.lastRows[0]?.r).invited, true, "an invited partner's offer was not marked invited");
});

Then("inviting a learner with no partner role is refused with {string}", async function (this: DbWorld, code: string) {
  const bystander = await freshPerson(this, "bystander", "learner");
  // The pool is taken now, so ask on a fresh open one by the same creator.
  const [row] = await askAsService(
    `insert into public.campaigns
       (originator_id, title, vertical_key, per_learner_paise, viability_paise, floor_learners, status, expires_at)
     values ($1, 'Spec pool, second', 'bpsc', $2, $2, 1, 'open_to_mentors', now() + interval '30 days') returning id`,
    [personNamed(this, "creator").id, POOL_PRICE],
  );
  await askAsService(`insert into public.campaign_members (campaign_id, user_id, invite_depth) values ($1, $2, 0)`, [row!.id, personNamed(this, "creator").id]);
  await actAs(this, "creator");
  await this.attempt(() => askAsUser(`select public.invite_partner_to_pool($1, $2) as r`, [row!.id, bystander.username]));
  assertRefused(this, code);
});

const confirmAs = async (world: DbWorld, who: string) => {
  await actAs(world, who);
  await world.attempt(() => askAsUser(
    `select public.confirm_campaign_session($1, now() + interval '7 days', 60, 'Asia/Kolkata', 'video') as r`,
    [pool(world).poolId],
  ));
};

Then("neither the creator nor the other partner can confirm the pool's class", async function (this: DbWorld) {
  for (const who of ["creator", "second partner"]) {
    await confirmAs(this, who);
    assertRefused(this, "FORBIDDEN");
  }
  const classes = await askAsService(`select 1 from public.sessions where campaign_id = $1`, [pool(this).poolId]);
  assert.equal(classes.length, 0, "a refused confirmation still made a class");
});

When("the chosen partner confirms the pool's class", async function (this: DbWorld) {
  await confirmAs(this, "first partner");
  assertSucceeded(this);
  const cls = String(json(this.lastRows[0]?.r).session_id);
  pool(this).classId = cls;
  spec(this).classes.set("pool class", cls);
  const [row] = await askAsService(`select mentor_id, price_paise from public.sessions where id = $1`, [cls]);
  assert.equal(row?.mentor_id, personNamed(this, "first partner").id, "the class is not taught by the chosen partner");
  assert.equal(Number(row?.price_paise), POOL_PRICE, "the class does not cost the pool's locked price");
});

Then("every member's seat is kept for them for the members' window of {int} hours", async function (this: DbWorld, hours: number) {
  const [setting] = await askAsService(`select pool_member_window_hours as h from public.reservation_settings where id = 1`);
  assert.equal(Number(setting?.h), hours, `the members' window is set to ${String(setting?.h)} hours`);
  const seats = await askAsService(
    `select user_id, seat_status, extract(epoch from (reserved_until - now())) / 3600.0 as hours_left
       from public.session_participants where session_id = $1`,
    [pool(this).classId],
  );
  const members = [personNamed(this, "creator").id, personNamed(this, "member").id].sort();
  assert.deepEqual(seats.map((s) => String(s.user_id)).sort(), members, "the class's seats are not exactly the pool's members");
  for (const s of seats) {
    assert.equal(s.seat_status, "reserved", "a member's seat is not an unpaid, kept seat");
    const left = Number(s.hours_left);
    assert.ok(left > hours - 0.25 && left <= hours, `a member's seat is kept for ${left.toFixed(2)} hours, not ${hours}`);
  }
});

Then("the class is full to everyone else while the window runs", async function (this: DbWorld) {
  await freshPerson(this, "stranger", "learner");
  await actAs(this, "stranger");
  await this.attempt(() => askAsUser(`select public.create_payment_order($1) as r`, [pool(this).classId]));
  assertRefused(this, "SESSION_FULL");
});

Then("only the chosen partner can add a part to the class, and neither of the others can cancel it", async function (this: DbWorld) {
  const cls = pool(this).classId;
  const part = (who: string) => tryOne(this, `${who} adds a part`, async () => {
    await actAs(this, who);
    return askAsUser(
      `insert into public.session_chapters (session_id, title, sort_order, price_paise, duration_minutes)
       values ($1, $2, 1, 0, 30) returning id`, [cls, `A part by the ${who}`]);
  });
  for (const who of ["creator", "second partner"]) {
    const o = await part(who);
    assert.equal(o.code, "42501", `${o.label}: expected row security to refuse, got ${o.error ?? "SUCCESS"}`);
  }
  const mine = await part("first partner");
  assert.equal(mine.error, null, `the chosen partner could not add a part: ${mine.error}`);
  for (const who of ["creator", "second partner"]) {
    await actAs(this, who);
    await this.attempt(() => askAsUser(`select public.cancel_session($1, 'Someone else tries to cancel this class') as r`, [cls]));
    assertRefused(this, "FORBIDDEN");
  }
  const [row] = await askAsService(`select status from public.sessions where id = $1`, [cls]);
  assert.equal(row?.status, "scheduled", "a refused cancellation still changed the class");
});

When("every member opens checkout for the pool's class", async function (this: DbWorld) {
  for (const who of ["creator", "member"]) {
    await actAs(this, who);
    await this.attempt(() => askAsUser(`select public.create_payment_order($1) as r`, [pool(this).classId]));
    assertSucceeded(this);
    assert.equal(json(this.lastRows[0]?.r).created, true, `${who}: no new order`);
  }
});

Then("every member's order is for the pool's locked price and pays the chosen partner", async function (this: DbWorld) {
  const orders = await askAsService(
    `select o.learner_id, o.amount_paise, o.mentor_id, o.mentor_amount_paise, public.order_release_payee(o.id) as payee
       from public.payment_orders o where o.session_id = $1`,
    [pool(this).classId],
  );
  assert.equal(orders.length, 2, `${orders.length} orders for two members`);
  const chosen = personNamed(this, "first partner").id;
  for (const o of orders) {
    assert.equal(Number(o.amount_paise), POOL_PRICE, "a member was charged something other than the locked price");
    assert.equal(o.mentor_id, chosen, "an order names someone other than the chosen partner as its partner");
    assert.equal(o.payee, chosen, "a release would pay someone other than the chosen partner (267's order_release_payee)");
  }
});

Then("the creator is paid nothing from any order on the class", async function (this: DbWorld) {
  const creator = personNamed(this, "creator").id;
  const [row] = await askAsService(
    `select (select count(*) from public.payment_orders o where o.session_id = $1 and (o.mentor_id = $2 or public.order_release_payee(o.id) = $2))::int as paid_to_creator,
            (select count(*) from public.payment_orders o where o.session_id = $1 and o.learner_id = $2)::int as creator_pays`,
    [pool(this).classId, creator],
  );
  assert.equal(Number(row?.paid_to_creator), 0, "an order on the class pays the pool's creator");
  assert.equal(Number(row?.creator_pays), 1, "the creator does not pay for their own seat like every other member");
});

/* ═══════════════════════════════════════════════════════════════════════
 *  payment-stage-authoring.feature — 255, 258, 266, 267
 * ═══════════════════════════════════════════════════════════════════════
 *  Doors, as repositories/disputes.ts calls them: add_payment_stage (209),
 *  rename (219), move (228), remove (237), mark_milestone_complete (184),
 *  resolve_dispute (284). Time is never moved: the CLASS is, as the owner,
 *  exactly as 266's own proofs do (266:1924, 2119-2121).
 */

interface StageState { stages: string[]; parts: string[]; orders: string[]; disputeId?: string; pendingOrder?: string }
const stageStates = new WeakMap<DbWorld, StageState>();
function staged(world: DbWorld): StageState {
  let s = stageStates.get(world);
  if (!s) { s = { stages: [], parts: [], orders: [] }; stageStates.set(world, s); }
  return s;
}

async function addStage(world: DbWorld, label: string, part: string | null = null): Promise<string> {
  await actAs(world, "partner");
  await world.attempt(() => askAsUser(`select public.add_payment_stage($1, $2, $3, null) as r`, [idOf(world, "staged class"), label, part]));
  assertSucceeded(world);
  const id = String(json(world.lastRows[0]?.r).stage_id);
  staged(world).stages.push(id);
  return id;
}

async function payOrder(world: DbWorld, who: string): Promise<string> {
  const cls = idOf(world, "staged class");
  const learner = spec(world).people.has(who.toLowerCase()) ? personNamed(world, who) : await freshPerson(world, who, "learner");
  await askAsService(`insert into public.session_participants (session_id, user_id, seat_status) values ($1, $2, 'confirmed')`, [cls, learner.id]);
  const id = randomUUID();
  await askAsService(
    `insert into public.payment_orders
       (id, session_id, learner_id, payer_user_id, mentor_id, gateway, gateway_order_id, gateway_payment_id,
        amount_paise, platform_fee_paise, mentor_amount_paise, status, paid_at)
     values ($1, $2, $3, $3, $4, 'razorpay', $5, $6, 49900, 0, 49900, 'paid_held', now() - interval '1 hour')`,
    [id, cls, learner.id, personNamed(world, "partner").id, `order_spec${id.replace(/-/g, "").slice(0, 16)}`, `pay_spec${id.replace(/-/g, "").slice(0, 16)}`],
  );
  staged(world).orders.push(id);
  return id;
}

Given("a staged class ahead of its start, with two parts", async function (this: DbWorld) {
  const cls = await makeClass(this, { pricePaise: 49900, durationMinutes: 120 }, "staged class");
  for (const [n, title] of [[1, "Part one"], [2, "Part two"]] as const) {
    const [row] = await askAsService(
      `insert into public.session_chapters (session_id, title, sort_order, price_paise, duration_minutes)
       values ($1, $2, $3, 0, 60) returning id`, [cls, title, n]);
    staged(this).parts.push(String(row!.id));
  }
});

Given("its partner has added two payment stages", async function (this: DbWorld) {
  await addStage(this, "Week one notes");
  await addStage(this, "Full mock test with feedback");
});

Given("its partner has added a stage for each part", async function (this: DbWorld) {
  const [p1, p2] = staged(this).parts;
  await addStage(this, "Part one delivered", p1);
  await addStage(this, "Part two delivered", p2);
});

Given("a learner has paid for the staged class", async function (this: DbWorld) {
  await payOrder(this, "paying learner");
});

When("its partner adds three payment stages and moves the third to the front", async function (this: DbWorld) {
  await addStage(this, "Week one notes");
  await addStage(this, "Week two notes");
  const third = await addStage(this, "Full mock test with feedback");
  await this.attempt(() => askAsUser(`select public.move_payment_stage($1, 1, null) as r`, [third]));
  assertSucceeded(this);
});

Then("the stages are numbered 1 to 3 in the order shown, and every change is audited", async function (this: DbWorld) {
  const [s1, s2, s3] = staged(this).stages;
  const rows = await askAsService(
    `select id, tranche, sort_order from public.session_deliverables where session_id = $1 order by tranche`,
    [idOf(this, "staged class")],
  );
  assert.deepEqual(rows.map((r) => String(r.id)), [s3, s1, s2], "moving the third stage first did not renumber the tranches");
  assert.deepEqual(rows.map((r) => [Number(r.tranche), Number(r.sort_order)]), [[1, 0], [2, 1], [3, 2]], "tranche is not the position shown");
  const [audit] = await askAsService(
    `select count(*) filter (where action = 'payment_stage.added')::int as added,
            count(*) filter (where action = 'payment_stage.moved')::int as moved
       from public.audit_log where actor_id = $1 and metadata->>'session_id' = $2`,
    [personNamed(this, "partner").id, idOf(this, "staged class")],
  );
  assert.deepEqual({ added: Number(audit?.added), moved: Number(audit?.moved) }, { added: 3, moved: 1 });
});

Then("another partner changing the stages is refused with {string}", async function (this: DbWorld, code: string) {
  await freshPerson(this, "another partner", "partner");
  await actAs(this, "another partner");
  await attemptAllStages(this, [
    () => askAsUser(`select public.add_payment_stage($1, 'A stage from a stranger', null, null) as r`, [idOf(this, "staged class")]),
    () => askAsUser(`select public.remove_payment_stage($1, null) as r`, [staged(this).stages[0]]),
  ]);
  assertRefused(this, code);
});

/** Each attempt must be refused the same way; the first that differs is reported. */
async function attemptAllStages(world: DbWorld, runs: (() => Promise<Rows>)[]): Promise<void> {
  const outcomes: Outcome[] = [];
  for (const [i, run] of runs.entries()) outcomes.push(await tryOne(world, `attempt ${i + 1}`, run));
  const codes = new Set(outcomes.map((o) => refusalCode(o.error) ?? (o.error ? o.code : "SUCCEEDED")));
  if (codes.size === 1 && outcomes[0]!.error) {
    world.lastError = outcomes[0]!.error; world.lastErrorCode = outcomes[0]!.code;
    return;
  }
  world.lastError = `MIXED_OUTCOMES: ${outcomes.map((o) => `${o.label} → ${o.error ?? "SUCCEEDED"}`).join("; ")}`;
  world.lastErrorCode = null;
}

Then("writing a stage straight into the table is refused with {string}", async function (this: DbWorld, code: string) {
  await actAs(this, "partner");
  await this.attempt(() => askAsUser(
    `insert into public.session_deliverables (session_id, label, tranche) values ($1, 'Written straight to the table', 9) returning id`,
    [idOf(this, "staged class")],
  ));
  assertRefused(this, code);
});

Then("renaming, moving and removing a stage are each refused with {string}", async function (this: DbWorld, code: string) {
  const [s1, s2] = staged(this).stages;
  await actAs(this, "partner");
  await attemptAllStages(this, [
    () => askAsUser(`select public.rename_payment_stage($1, 'Renamed after payment', null) as r`, [s1]),
    () => askAsUser(`select public.move_payment_stage($1, 1, null) as r`, [s2]),
    () => askAsUser(`select public.remove_payment_stage($1, null) as r`, [s2]),
  ]);
  assertRefused(this, code);
});

Then("adding a stage still succeeds and it is numbered {int}", async function (this: DbWorld, n: number) {
  const id = await addStage(this, "Extra revision session");
  const [row] = await askAsService(`select tranche from public.session_deliverables where id = $1`, [id]);
  assert.equal(Number(row?.tranche), n);
});

When("the staged class begins", async function (this: DbWorld) {
  await askAsService(`update public.sessions set scheduled_at = now() - interval '10 minutes' where id = $1`, [idOf(this, "staged class")]);
});

Then("adding and removing a stage are each refused with {string}", async function (this: DbWorld, code: string) {
  await actAs(this, "partner");
  await attemptAllStages(this, [
    () => askAsUser(`select public.add_payment_stage($1, 'Added after the start', null, null) as r`, [idOf(this, "staged class")]),
    () => askAsUser(`select public.remove_payment_stage($1, null) as r`, [staged(this).stages[0]]),
  ]);
  assertRefused(this, code);
});

When("the staged class has been running for {int} minutes with its partner in the room", async function (this: DbWorld, minutes: number) {
  const cls = idOf(this, "staged class");
  await askAsService(`update public.sessions set scheduled_at = now() - make_interval(mins => $2) where id = $1`, [cls, minutes]);
  await askAsService(`update public.sessions set status = 'live' where id = $1`, [cls]);
  await askAsService(
    `insert into public.live_attendance (session_id, user_id, first_joined_at, last_seen_at, seconds_present)
     values ($1, $2, now() - make_interval(mins => $3), now(), $3 * 60)`,
    [cls, personNamed(this, "partner").id, minutes - 1],
  );
});

const markAs = async (world: DbWorld, stage: string) => {
  await actAs(world, "partner");
  await world.attempt(() => askAsUser(`select public.mark_milestone_complete($1) as r`, [stage]));
};

Then("marking the second part's stage delivered is refused with {string}", async function (this: DbWorld, code: string) {
  await markAs(this, staged(this).stages[1]!);
  assertRefused(this, code);
  const [row] = await askAsService(`select completed_at from public.session_deliverables where id = $1`, [staged(this).stages[1]]);
  assert.equal(row?.completed_at ?? null, null, "a refused mark still recorded a delivery");
});

Then("marking the first part's stage delivered succeeds and is audited", async function (this: DbWorld) {
  const stage = staged(this).stages[0]!;
  await markAs(this, stage);
  assertSucceeded(this);
  assert.equal(json(this.lastRows[0]?.r).changed, true);
  const audit = await askAsService(`select 1 from public.audit_log where action = 'milestone.completed' and entity_id = $1`, [stage]);
  assert.equal(audit.length, 1, "marking a stage delivered wrote no audit row");
});

Given("a staged class that ran, with two paid orders and a dispute open", async function (this: DbWorld) {
  await makeClass(this, { pricePaise: 49900 }, "staged class");
  await payOrder(this, "learner A");
  await payOrder(this, "learner B");
});

Given("one of those orders already has a refund on its way", async function (this: DbWorld) {
  const cls = idOf(this, "staged class");
  const order = staged(this).orders[0]!;
  staged(this).pendingOrder = order;
  // Through the shared primitive, as the backend: no caller (266:2113).
  await becomeUser(null);
  await askAsService(
    `select public.queue_refund_intent_internal($1, 20000, 'an earlier goodwill refund still on its way', 'admin_discretion', null, $2) as r`,
    [order, `spec-pending-${order}`],
  );
  // The class ran, and a dispute about it is open (266:2119-2123).
  await askAsService(`update public.sessions set scheduled_at = now() - interval '3 hours' where id = $1`, [cls]);
  await askAsService(`update public.sessions set status = 'live' where id = $1`, [cls]);
  await askAsService(`update public.sessions set status = 'completed', completed_at = now() - interval '2 hours' where id = $1`, [cls]);
  const [d] = await askAsService(
    `insert into public.session_disputes (session_id, tranche, status, paid_learners, votes, opened_at)
     values ($1, 1, 'open', 2, 2, now()) returning id`, [cls]);
  staged(this).disputeId = String(d!.id);
});

When("finance upholds the dispute for the learners", async function (this: DbWorld) {
  await freshPerson(this, "finance", "admin", { scopes: ["finance"] });
  await actAs(this, "finance");
  await this.attempt(() => askAsUser(
    `select public.resolve_dispute($1, 'learners', 'Upheld for the learners: the class was not delivered') as r`,
    [staged(this).disputeId],
  ));
  assertSucceeded(this);
});

Then("each order is promised back exactly what was paid and never more", async function (this: DbWorld) {
  const rows = await askAsService(
    `select o.id, o.amount_paise,
            (select coalesce(sum(r.amount_paise), 0) from public.refunds r
              where r.order_id = o.id and r.status in ('pending', 'processed'))::int as promised
       from public.payment_orders o where o.id = any($1::uuid[])`,
    [staged(this).orders],
  );
  assert.equal(rows.length, 2);
  for (const r of rows) assert.equal(Number(r.promised), Number(r.amount_paise), `order ${String(r.id)} is promised ${String(r.promised)} of ${String(r.amount_paise)}`);
});

Then("the order with a refund on its way gets only what was still unreserved", async function (this: DbWorld) {
  const rows = await askAsService(
    `select amount_paise, reason_code from public.refunds where order_id = $1 and intent_key = $2`,
    [staged(this).pendingOrder, `dispute:${staged(this).disputeId}`],
  );
  assert.equal(rows.length, 1, "the dispute queued no refund, or more than one, for the order");
  assert.equal(Number(rows[0]!.amount_paise), 49900 - 20000, "the dispute refund did not net the refund already on its way");
  assert.equal(rows[0]!.reason_code, "non_delivery");
});

/* ═══════════════════════════════════════════════════════════════════════
 *  field-choice.feature — 262 (the database half; the feature file's
 *  header and @spec comments cite scripts/probe-field-choice.mjs for the page)
 * ═══════════════════════════════════════════════════════════════════════
 *  The door is `admin_set_landing_featured_category(category, reason)`, as
 *  `config.setLandingFeaturedCategory` calls it (repositories/config.ts:240);
 *  the read is the plain single-row select `config.landingSettings` makes
 *  (config.ts:226). "none" in a step is a stored NULL: no featured field.
 *
 *  ⚠️  ON PGLITE THE ROW IS SHARED BY EVERY SCENARIO and each statement
 *      commits, so the Given snapshots it and restores it after the scenario
 *      (the same `restores` list flags use). On QA the rollback does it.
 */
const LANDING_ACTION = "landing_settings.featured_category_set";
const asStored = (v: string): string | null => (v === "none" ? null : v);
const asSaid = (v: unknown): string => (v === null || v === undefined ? "none" : String(v));

async function featuredField(): Promise<string> {
  const rows = await askAsService(`select featured_category from public.landing_settings where id`);
  assert.equal(rows.length, 1, `landing_settings holds ${rows.length} rows, not one`);
  return asSaid(rows[0]!.featured_category);
}

const setFeatured = (world: DbWorld, who: string, category: string | null, reason: string) =>
  tryOne(world, who, async () => {
    await actAs(world, who);
    return askAsUser(`select public.admin_set_landing_featured_category($1, $2) as r`, [category, reason]);
  });

const landingTries = new WeakMap<DbWorld, Outcome[]>();

Given("the featured landing field is {string}", async function (this: DbWorld, value: string) {
  const [before] = await askAsService(
    `select featured_category, updated_by, updated_at from public.landing_settings where id`,
  );
  assert.ok(before, "landing_settings has no row: 262 seeds exactly one");
  await askAsService(`update public.landing_settings set featured_category = $1 where id`, [asStored(value)]);
  if (target().name === "pglite") {
    spec(this).restores.push(async () => {
      await askAsService(
        `update public.landing_settings set featured_category = $1, updated_by = $2, updated_at = $3 where id`,
        [before.featured_category ?? null, before.updated_by ?? null, before.updated_at],
      );
    });
  }
});

When("a signed-out visitor reads the landing settings", async function (this: DbWorld) {
  await becomeUser(null);
  await this.attempt(() => askAsAnon(`select featured_category from public.landing_settings`));
});

Then("they read exactly one setting, and it features {string}", function (this: DbWorld, value: string) {
  assertSucceeded(this);
  assert.equal(this.lastRows.length, 1, `a signed-out read returned ${this.lastRows.length} rows`);
  assert.equal(asSaid(this.lastRows[0]!.featured_category), value);
});

When("{word} sets the featured landing field to {string} because {string}", async function (this: DbWorld, who: string, value: string, reason: string) {
  const o = await setFeatured(this, who, value, reason);
  this.lastError = o.error; this.lastErrorCode = o.code; this.lastRows = o.rows;
});

When("{word} clears the featured landing field because {string}", async function (this: DbWorld, who: string, reason: string) {
  const o = await setFeatured(this, who, null, reason);
  this.lastError = o.error; this.lastErrorCode = o.code; this.lastRows = o.rows;
  if (!o.error) assert.equal(json(o.rows[0]?.r).featuredCategory ?? null, null, `clearing answered ${JSON.stringify(o.rows[0]?.r)}`);
});

Then(/^the featured landing field is (?:now|still) "([^"]*)"$/, async function (this: DbWorld, value: string) {
  assert.equal(await featuredField(), value, "the stored featured field is not what the scenario expects");
});

Then("one audit row by {word} records the featured landing field going from {string} to {string} because {string}", async function (
  this: DbWorld, who: string, from: string, to: string, reason: string,
) {
  const rows = await askAsService(
    `select metadata ->> 'before' as before, metadata ->> 'after' as after, reason, actor_role
       from public.audit_log where actor_id = $1 and action = $2`,
    [personNamed(this, who).id, LANDING_ACTION],
  );
  assert.equal(rows.length, 1, `${rows.length} audit rows for ${who}'s change of the featured field`);
  assert.deepEqual(
    { before: asSaid(rows[0]!.before), after: asSaid(rows[0]!.after), reason: rows[0]!.reason },
    { before: from, after: to, reason },
  );
});

When("a signed-out caller, Asha and Farid each try to set the featured landing field to {string}", async function (this: DbWorld, value: string) {
  await becomeUser(null);
  const signedOut = await tryOne(this, "signed out", () =>
    askAsAnon(`select public.admin_set_landing_featured_category($1, $2) as r`, [value, "a signed-out attempt"]));
  landingTries.set(this, [
    signedOut,
    await setFeatured(this, "Asha", value, "a learner's attempt"),
    await setFeatured(this, "Farid", value, "a finance admin's attempt"),
  ]);
});

Then("the signed-out caller is refused, Asha with {string} and Farid with {string}", function (this: DbWorld, asha: string, farid: string) {
  const [out, a, f] = landingTries.get(this) ?? [];
  assert.ok(out && a && f, "the three attempts were not made");
  // Signed out, the door itself is shut on a real project (262 revokes EXECUTE
  // from anon: 42501); PGlite re-grants EXECUTE, so there the function's own
  // require_scope says FORBIDDEN. Either is a refusal; success never is.
  assert.notEqual(out.error, null, `a signed-out caller changed the featured field (${JSON.stringify(out.rows)})`);
  assert.ok(
    out.code === "42501" || refusalCode(out.error) === "FORBIDDEN",
    `signed out: refused for another reason: ${out.error} (${out.code})`,
  );
  assert.equal(refusalCode(a.error), asha, `Asha: ${a.error ?? "SUCCEEDED"}`);
  assert.equal(refusalCode(f.error), farid, `Farid: ${f.error ?? "SUCCEEDED"}`);
});

Then("no audit row records Asha or Farid changing the featured landing field", async function (this: DbWorld) {
  const rows = await askAsService(
    `select 1 from public.audit_log where action = $1 and actor_id = any($2::uuid[])`,
    [LANDING_ACTION, [personNamed(this, "Asha").id, personNamed(this, "Farid").id]],
  );
  assert.equal(rows.length, 0, "a refused attempt still wrote an audit row");
});

When("{word} writes {string} straight into the landing settings table", async function (this: DbWorld, who: string, value: string) {
  await actAs(this, who);
  // No UPDATE policy and (on a real project) no UPDATE grant: refused outright
  // on QA (42501), and on PGlite (which re-grants) a match of zero rows that
  // reports success — the 182 trap. The Then judges the stored value either way.
  await this.attempt(() => askAsUser(`update public.landing_settings set featured_category = $1 where id returning id`, [value]));
  if (!this.lastError) assert.equal(this.lastRows.length, 0, "a direct update matched the settings row");
});
