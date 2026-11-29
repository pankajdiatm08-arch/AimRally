/**
 * Steps for `tests/features/waitlist.feature` (016, 108, 247, 248), on
 * either target.
 *
 * The doors are the ones the app uses, called the way it calls them:
 *
 *   enrol (free class)   a direct insert of your own seat as `authenticated`
 *                        — `sessionsRepo.enrol` (sessions.ts:541), checked by
 *                        `participants_self_enrol` (247) and the capacity
 *                        trigger (108)
 *   join the waitlist    `join_waitlist` (016:79)
 *   withdraw             `respond_to_schedule_change(…, 'withdrawn')` and then
 *                        `offer_next_waitlist_seat`, as the withdrawing learner
 *                        — exactly what `respondToChange` does
 *                        (src/lib/sessions/scheduling.ts:102-115), the one
 *                        place the app hands a released seat to the waitlist
 *   claim                `claim_waitlist_seat` (016:177)
 *   the sweep            `expire_waitlist_offers` as the platform —
 *                        `sweepSessions` → `waitlist.expireOffers()`
 *                        (scheduling.ts:291), through `serviceStore()`
 *   cancel               `cancel_session` as the class's partner —
 *                        `cancelSession` (scheduling.ts:71) → the RPC
 *
 * ⚠️  CONCURRENCY IS NOT DEMONSTRATED HERE. Both targets give a scenario ONE
 *     connection, so "two withdrawals at the same instant" runs as two
 *     withdrawals back to back. What the scenario can — and does — assert is
 *     the timing-independent half of the guarantee: the partial unique index
 *     `idx_waitlist_one_active_offer` refuses a second active offer outright.
 */
import { Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { askAsService, askAsUser, type DbWorld, type Rows } from "./dbWorld";
import {
  actAs, actAsMe, askAsPlatform, assertRefused, assertSucceeded, classId, fillClass, freshPerson,
  iAm, makeClass, me, personNamed, registerSweep,
} from "./spec-helpers";

/* ── Scenario state this file keeps ─────────────────────────────────────── */

interface WaitlistState {
  /** Who joined the queue, in order. */
  queue: string[];
  /** People holding a seat when the scenario began. */
  seated: string[];
  /** My result from the first join, for "unchanged". */
  myFirstJoin?: JoinResult;
  /** The last join result. */
  lastJoin?: JoinResult;
  /** `offer_next_waitlist_seat` refusals, which the app swallows (scheduling.ts:112). */
  offerErrors: string[];
}

const states = new WeakMap<DbWorld, WaitlistState>();
function wl(world: DbWorld): WaitlistState {
  let s = states.get(world);
  if (!s) { s = { queue: [], seated: [], offerErrors: [] }; states.set(world, s); }
  return s;
}

interface JoinResult { position: number; status: string; created: boolean }

/** `json` comes back parsed from one driver and as text from another. */
function json(value: unknown): Record<string, unknown> {
  if (typeof value === "string") return JSON.parse(value) as Record<string, unknown>;
  return (value ?? {}) as Record<string, unknown>;
}

/* ── Doors, as the app calls them ───────────────────────────────────────── */

/** A free class with `capacity` seats, every one of them taken. */
async function fullClass(world: DbWorld, capacity: number): Promise<string> {
  const cls = await makeClass(world, { pricePaise: 0, capacity, floor: 1 });
  wl(world).seated = await fillClass(world, cls);
  const [row] = await askAsService(`select public.session_seats_left($1) as left`, [cls]);
  assert.equal(Number(row?.left), 0, "the arrangement should leave no seat free");
  return cls;
}

/** Join the waitlist as `who`. Asserts it worked: this is arrangement. */
async function join(world: DbWorld, who: string): Promise<JoinResult> {
  await actAs(world, who);
  const [row] = await askAsUser(`select public.join_waitlist($1) as r`, [classId(world)]);
  const r = json(row?.r);
  const result = { position: Number(r.position), status: String(r.status), created: r.created === true };
  if (!wl(world).queue.includes(who)) wl(world).queue.push(who);
  return result;
}

/** N fresh learners join the waitlist, in order. */
async function queueUp(world: DbWorld, n: number): Promise<void> {
  for (let i = 1; i <= n; i++) {
    const key = `waiting learner ${i}`;
    await freshPerson(world, key, "learner");
    await join(world, key);
  }
}

/** respondToChange(…, "withdrawn"): release the seat, then hand it to the waitlist. */
async function withdraw(world: DbWorld, who: string): Promise<void> {
  const cls = classId(world);
  await actAs(world, who);
  await askAsUser(`select public.respond_to_schedule_change($1, 'withdrawn') as r`, [cls]);
  // The app calls offerNext(sessionId) with its default of 12 hours and
  // swallows a refusal. Kept, so a failure below can say why no offer exists.
  await world.attempt(() => askAsUser(`select public.offer_next_waitlist_seat($1, 12) as r`, [cls]));
  if (world.lastError) wl(world).offerErrors.push(`${who}: ${world.lastError}`);
  world.lastError = null;
  world.lastErrorCode = null;
}

async function entryOf(world: DbWorld, who: string): Promise<Record<string, unknown> | undefined> {
  const [row] = await askAsService(
    `select id, status, position, offer_expires_at,
            extract(epoch from (offer_expires_at - offered_at)) / 3600.0 as window_hours
       from public.session_waitlist where session_id = $1 and user_id = $2`,
    [classId(world), personNamed(world, who).id],
  );
  return row;
}

async function activeOffers(world: DbWorld): Promise<Rows> {
  return askAsService(
    `select user_id from public.session_waitlist where session_id = $1 and status = 'offered'`,
    [classId(world)],
  );
}

/** Enrol in "the class" as `who`, the way the free-class path does. */
async function tryToEnrol(world: DbWorld, who: string): Promise<void> {
  const p = await actAs(world, who);
  await world.attempt(() => askAsUser(
    `insert into public.session_participants (session_id, user_id, seat_status)
     values ($1, $2, 'confirmed') returning user_id`,
    [classId(world), p.id],
  ));
}

/* ── The sweep, for this feature ────────────────────────────────────────── */

registerSweep("waitlist.feature", "expire_waitlist_offers (scheduling.ts:291)", async (world) => {
  await world.attempt(() => askAsPlatform(`select public.expire_waitlist_offers() as r`));
  assertSucceeded(world);
});

/* ── Full session offers the waitlist ───────────────────────────────────── */

Given("a session is at capacity", async function (this: DbWorld) {
  await fullClass(this, 2);
});

When("I try to enrol", async function (this: DbWorld) {
  await iAm(this, "learner");
  await tryToEnrol(this, "me");
});

Then("I am offered a waitlist place instead of a seat", async function (this: DbWorld) {
  // Instead of a seat: the seat was refused, for being full, and none exists.
  assertRefused(this, "SESSION_FULL");
  const seats = await askAsService(
    `select 1 from public.session_participants where session_id = $1 and user_id = $2`,
    [classId(this), me(this).id],
  );
  assert.equal(seats.length, 0, "a refused enrolment left a seat row behind");
  // A waitlist place: the queue takes me.
  const r = await join(this, "me");
  assert.equal(r.status, "waiting", `expected a waiting place, got ${JSON.stringify(r)}`);
  assert.equal(r.created, true, "expected a new waitlist entry");
  wl(this).lastJoin = r;
});

Then("I am shown my position", async function (this: DbWorld) {
  const r = wl(this).lastJoin;
  assert.ok(r, "no waitlist join happened in this scenario");
  assert.equal(r.position, 1, `first in an empty queue should be position 1, got ${r.position}`);
  // And I can read it back myself — waitlist_self_read (016) — as the page does.
  await actAsMe(this);
  const mine = await askAsUser(
    `select position, status from public.session_waitlist where session_id = $1 and user_id = $2`,
    [classId(this), me(this).id],
  );
  assert.equal(mine.length, 1, "I cannot read my own waitlist entry");
  assert.equal(Number(mine[0]!.position), r.position);
});

/* ── A released seat is offered in order ────────────────────────────────── */

Given("a session is full with {int} people waitlisted", async function (this: DbWorld, n: number) {
  await fullClass(this, 2);
  await queueUp(this, n);
});

When("a participant withdraws", async function (this: DbWorld) {
  const who = wl(this).seated[0];
  assert.ok(who, "nobody holds a seat to withdraw from");
  await withdraw(this, who);
});

Then("the first waitlisted person is notified and given {int} hours", async function (this: DbWorld, hours: number) {
  const first = wl(this).queue[0]!;
  const entry = await entryOf(this, first);
  assert.equal(
    entry?.status, "offered",
    `the first in line should hold the offer, has ${String(entry?.status)} (offer errors: ${wl(this).offerErrors.join("; ") || "none"})`,
  );
  const window = Number(entry?.window_hours);
  assert.ok(Math.abs(window - hours) < 0.1, `the offer window is ${window.toFixed(2)} hours, not ${hours}`);
  // Notified. The sender is `notify()`, which is TypeScript and out of this
  // world's reach (README, "What this world cannot do"). What the database
  // owes it is asserted here: the platform's outbox (271,
  // `waitlist_offer_notices`) names the first in line, under the offer's own
  // key, and nobody else. `announceWaitlistOffers()` sends exactly that list
  // through `notify()`, from `respondToChange` at once and from every sweep:
  // src/lib/sessions/waitlistOffers.test.ts drives both and asserts the
  // notification_log row.
  const owed = await askAsPlatform(
    `select user_id, entity_id from public.waitlist_offer_notices($1)`, [classId(this)],
  );
  assert.deepEqual(
    owed.map((r) => String(r.user_id)), [personNamed(this, first).id],
    `the platform is not told to notify the first in line (owed: ${JSON.stringify(owed)})`,
  );
  assert.match(String(owed[0]!.entity_id), new RegExp(`^${classId(this)}:\\d+$`), "the notice is not keyed by its offer");
});

Then("nobody else can take that seat during the window", async function (this: DbWorld) {
  await freshPerson(this, "someone not on the waitlist", "learner");
  await tryToEnrol(this, "someone not on the waitlist");
  assert.notEqual(
    this.lastError, null,
    "a learner who is not on the waitlist took the seat that was being held for the first in line",
  );
  // Refused as an ordinary full class, and without naming who holds the offer.
  assertRefused(this, "SESSION_FULL");
  const holder = personNamed(this, wl(this).queue[0]!);
  assert.ok(!String(this.lastError).includes(holder.id), "the refusal names the offer holder");
  // And the display agrees with the gate (192): no seat is shown to them.
  const [shown] = await askAsUser(`select seats_left from public.session_seat_counts(array[$1]::uuid[])`, [classId(this)]);
  assert.equal(Number(shown?.seats_left), 0, "the held seat is shown to an outsider as free");
});

/* ── Two simultaneous withdrawals do not promise one seat twice ─────────── */

Given("a session is full with people waitlisted", async function (this: DbWorld) {
  await fullClass(this, 2);
  await queueUp(this, 3);
});

When("two participants withdraw at the same instant", async function (this: DbWorld) {
  // One connection per scenario: back to back, not in parallel (see header).
  const [a, b] = wl(this).seated;
  assert.ok(a && b, "two seat holders are needed");
  await withdraw(this, a);
  await withdraw(this, b);
});

Then("at most one waitlist offer is active for that session", async function (this: DbWorld) {
  const offers = await activeOffers(this);
  assert.ok(offers.length <= 1, `${offers.length} active offers for one class`);
  // Zero would satisfy "at most one" while proving nothing: an offer must exist.
  assert.equal(offers.length, 1, `no offer was made at all (offer errors: ${wl(this).offerErrors.join("; ") || "none"})`);
});

Then("the partial unique index refuses a second", async function (this: DbWorld) {
  const waiting = await askAsService(
    `select id from public.session_waitlist where session_id = $1 and status = 'waiting' order by position limit 1`,
    [classId(this)],
  );
  assert.ok(waiting[0], "nobody is left waiting to promote");
  // As the OWNER, past every function: only the index stands in the way.
  await this.attempt(() => askAsService(
    `update public.session_waitlist
        set status = 'offered', offered_at = now(), offer_expires_at = now() + interval '12 hours'
      where id = $1 returning id`,
    [waiting[0]!.id],
  ));
  assertRefused(this, "23505");
  assert.match(String(this.lastError), /idx_waitlist_one_active_offer/, `refused, but not by the index: ${this.lastError}`);
});

/* ── An unclaimed offer passes down the list ────────────────────────────── */

Given("a waitlist offer expires unclaimed", async function (this: DbWorld) {
  await fullClass(this, 1);
  await queueUp(this, 3);
  await withdraw(this, wl(this).seated[0]!);
  const first = wl(this).queue[0]!;
  assert.equal((await entryOf(this, first))?.status, "offered", "arrangement: the first in line should hold the offer");
  // Twelve hours pass unclaimed. Moving the window, not the clock.
  await askAsService(
    `update public.session_waitlist
        set offered_at = now() - interval '12 hours 1 minute', offer_expires_at = now() - interval '1 minute'
      where session_id = $1 and user_id = $2`,
    [classId(this), personNamed(this, first).id],
  );
});

Then("the offer passes to the next person", async function (this: DbWorld) {
  const [first, second] = wl(this).queue;
  assert.equal((await entryOf(this, second!))?.status, "offered", "the second in line should now hold the offer");
  assert.notEqual((await entryOf(this, first!))?.status, "offered", "the lapsed offer is still active");
});

Then("the previous person returns to the end of the list", async function (this: DbWorld) {
  const [first, , third] = wl(this).queue;
  const lapsed = await entryOf(this, first!);
  const last = await entryOf(this, third!);
  assert.equal(lapsed?.status, "waiting", `the lapsed person should be waiting again, is ${String(lapsed?.status)}`);
  assert.ok(
    Number(lapsed?.position) > Number(last?.position),
    `the lapsed person is at position ${String(lapsed?.position)}, not behind the last in line (${String(last?.position)})`,
  );
});

/* ── The waitlist closes with the session ───────────────────────────────── */

Given("I am waitlisted", async function (this: DbWorld) {
  await fullClass(this, 1);
  await iAm(this, "learner");
  const r = await join(this, "me");
  assert.equal(r.status, "waiting");
});

When("the session is cancelled", async function (this: DbWorld) {
  await actAs(this, "partner");
  await this.attempt(() => askAsUser(
    `select public.cancel_session($1, 'The Learning Partner is unwell') as r`, [classId(this)],
  ));
  assertSucceeded(this);
});

Then("my waitlist entry closes", async function (this: DbWorld) {
  const entry = await entryOf(this, "me");
  assert.equal(entry?.status, "closed", `the class was cancelled and my waitlist entry is still ${String(entry?.status)}`);
});

/* ── One waitlist entry per person per session ──────────────────────────── */

Given("I am already waitlisted for a session", async function (this: DbWorld) {
  await fullClass(this, 1);
  await queueUp(this, 1); // someone ahead of me, so "unchanged" is not just "1"
  await iAm(this, "learner");
  wl(this).myFirstJoin = await join(this, "me");
});

When("I join the waitlist again", async function (this: DbWorld) {
  await actAsMe(this);
  await this.attempt(() => askAsUser(`select public.join_waitlist($1) as r`, [classId(this)]));
});

Then("my position is unchanged and no duplicate is created", async function (this: DbWorld) {
  assertSucceeded(this);
  const first = wl(this).myFirstJoin!;
  const again = json(this.lastRows[0]?.r);
  assert.equal(Number(again.position), first.position, `my position moved from ${first.position} to ${String(again.position)}`);
  assert.equal(again.created, false, "joining again reported a new entry");
  const rows = await askAsService(
    `select position from public.session_waitlist where session_id = $1 and user_id = $2`,
    [classId(this), me(this).id],
  );
  assert.equal(rows.length, 1, `${rows.length} waitlist entries for one person`);
  assert.equal(Number(rows[0]!.position), first.position);
});

/* ── A claimed seat respects capacity ───────────────────────────────────── */

Given("a seat was offered to me but the session filled again", async function (this: DbWorld) {
  await fullClass(this, 2);
  await iAm(this, "learner");
  await join(this, "me");
  await withdraw(this, wl(this).seated[0]!);
  assert.equal((await entryOf(this, "me"))?.status, "offered", "arrangement: the seat should be offered to me");
  // The class fills again before I claim. Since 271 an outsider cannot take
  // the held seat (that is :28's last Then), so the class fills the one way
  // left: its partner takes the spare place away. As the owner, so no 256
  // direct-write guard is in play; the claim's own count is what is tested.
  await askAsService(`update public.sessions set capacity = capacity - 1 where id = $1`, [classId(this)]);
});

When("I claim it", async function (this: DbWorld) {
  await actAsMe(this);
  await this.attempt(() => askAsUser(`select public.claim_waitlist_seat($1) as r`, [classId(this)]));
});
