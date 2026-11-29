/**
 * Steps for `tests/features/scheduling.feature` (015, 132, 129, 256) on
 * either target. (Other files in this domain — sessions, notifications,
 * follows … — were time-boxed and are recorded as `pending` in
 * reports/spec-coverage/sessions.tsv.)
 *
 * The doors are the ones the app calls, each the LATEST definition read from
 * a booted catalogue (pg_get_functiondef after every migration):
 *
 *   reschedule   `reschedule_session` (015:171) — rescheduleSession
 *                (src/lib/sessions/scheduling.ts:35) → the RPC
 *   cancel       `cancel_session` (132:59) — cancelSession (scheduling.ts:71)
 *   respond      `respond_to_schedule_change` (139:367) then
 *                `offer_next_waitlist_seat` — respondToChange (scheduling.ts:102)
 *   the sweep    `detect_session_outcomes(15)` (129:437) as the platform —
 *                sweepSessions → scheduling.detectOutcomes (scheduling.ts:293)
 *   complete     `complete_session` (015:472)
 *   contest      `contest_no_show` (015:529)
 *
 * ⚠️  THE NOTICES ARE TYPESCRIPT. `notifyAll(…)` (scheduling.ts:54-66, 86-97)
 *     writes notification_log from the app, which this world cannot run. A
 *     "participants receive …" step therefore asserts what the database
 *     hands that call — the recipient set exactly as `participantIds` reads
 *     it (sessions.ts:177, every seat not released, captured BEFORE a cancel
 *     as cancelSession does) and the old/new times or reason the RPC returns
 *     — and renders the real template (a pure module) to show the message
 *     carries them. The ledger row says so.
 *
 * Arranging a class in a given state is an OWNER write: it skips RLS and
 * 256's direct-write guard, but the transition trigger (015:100) still
 * applies, so every arrangement walks a legal path (scheduled → live →
 * completed, never a jump).
 */
import { Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { askAsService, askAsUser, type DbWorld } from "./dbWorld";
import {
  DAY_MINUTES, actAs, actAsMe, askAsPlatform, assertSucceeded, classId, fillClass, freshPerson, giveSeat, iAm,
  makeClass, me, personNamed, registerSweep, spec,
} from "./spec-helpers";

/* ── Scenario state this file keeps ─────────────────────────────────────── */

interface SchedState {
  /** Learners seated in "the class", by person key. */
  seated: string[];
  /** The class's start before the action under test. */
  originalStart?: string;
  /** What the reschedule asked for. */
  requestedStart?: string;
  /** The RPC's own answer. */
  result?: Record<string, unknown>;
  /** Non-released participant ids captured as the app captures them. */
  recipients: string[];
  /** Participants' responses read right after the reschedule. */
  responsesAfter: { user_id: string; response: string; responded_at: unknown }[];
  /** respond_to_schedule_change's answer for "me". */
  myResponse?: Record<string, unknown>;
  offerErrors: string[];
  title?: string;
}

const states = new WeakMap<DbWorld, SchedState>();
function st(world: DbWorld): SchedState {
  let s = states.get(world);
  if (!s) { s = { seated: [], recipients: [], responsesAfter: [], offerErrors: [] }; states.set(world, s); }
  return s;
}

function json(value: unknown): Record<string, unknown> {
  if (typeof value === "string") return JSON.parse(value) as Record<string, unknown>;
  return (value ?? {}) as Record<string, unknown>;
}

const iso = (minutesFromNow: number) => new Date(Date.now() + minutesFromNow * 60_000).toISOString();
const ms = (v: unknown) => new Date(String(v instanceof Date ? v.toISOString() : v)).getTime();

/** The real message template (pure module). Lazy, so a load failure names itself. */
function render(eventType: string, payload: Record<string, unknown>): { subject: string; body: string } {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { renderTemplate } = require("../../src/lib/notifications/templates") as typeof import("../../src/lib/notifications/templates");
  return renderTemplate(eventType as Parameters<typeof renderTemplate>[0], payload);
}

/* ── Arrangement ────────────────────────────────────────────────────────── */

/** Legal paths through the transition trigger (015:100), from 'scheduled'. */
const PATHS: Record<string, string[]> = {
  scheduled: [],
  confirmed: ["confirmed"],
  live: ["live"],
  completed: ["live", "completed"],
  cancelled: ["cancelled"],
  not_held: ["not_held"],
  mentor_no_show: ["confirmed", "mentor_no_show"],
};

/** Move "the class" along a legal path, as the owner. */
async function moveTo(world: DbWorld, state: string, cls = classId(world)): Promise<void> {
  const path = PATHS[state];
  if (!path) throw new Error(`[sessions] no arrangement path to state "${state}"`);
  for (const step of path) {
    await askAsService(
      `update public.sessions
          set status = $2,
              completed_at = case when $2 = 'completed' then now() else completed_at end,
              cancelled_at = case when $2 = 'cancelled' then now() else cancelled_at end,
              cancelled_reason = case when $2 = 'cancelled' then 'arranged by the harness' else cancelled_reason end
        where id = $1`,
      [cls, step],
    );
  }
  const [row] = await askAsService(`select status from public.sessions where id = $1`, [cls]);
  assert.equal(row?.status, state, `arrangement: the class should be ${state}`);
}

/** Seat `n` fresh learners (confirmed) in "the class". */
async function seatLearners(world: DbWorld, names: string[], cls = classId(world)): Promise<void> {
  for (const n of names) {
    await freshPerson(world, n, "learner");
    await giveSeat(world, n, cls);
    st(world).seated.push(n);
  }
}

async function startOf(cls: string): Promise<string> {
  const [row] = await askAsService(`select scheduled_at from public.sessions where id = $1`, [cls]);
  const v = row?.scheduled_at;
  return v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString();
}

/** Non-released participants, the way `participantIds` reads them (sessions.ts:177). */
async function liveParticipantIds(cls: string): Promise<string[]> {
  const rows = await askAsService(
    `select user_id from public.session_participants where session_id = $1 and seat_status <> 'released' order by user_id`,
    [cls],
  );
  return rows.map((r) => String(r.user_id));
}

async function mentorStats(world: DbWorld, key: string): Promise<Record<string, unknown>> {
  const [row] = await askAsService(
    `select abandonment_flags, late_reschedule_count, sessions_completed from public.mentor_profiles where user_id = $1`,
    [personNamed(world, key).id],
  );
  assert.ok(row, `${key} has no mentor profile`);
  return row;
}

async function reschedule(world: DbWorld, who: string, minutesFromNow: number, reason = "The exam date moved"): Promise<void> {
  await actAs(world, who);
  const s = st(world);
  s.requestedStart = iso(minutesFromNow);
  await world.attempt(() => askAsUser(
    `select public.reschedule_session($1, $2::timestamptz, $3) as r`, [classId(world), s.requestedStart, reason],
  ));
  if (!world.lastError) s.result = json(world.lastRows[0]?.r);
}

async function cancel(world: DbWorld, who: string, reason = "Family emergency, I cannot teach"): Promise<void> {
  await actAs(world, who);
  const cls = classId(world);
  // Captured BEFORE cancelling, as cancelSession does (scheduling.ts:80-82).
  st(world).recipients = await liveParticipantIds(cls);
  await world.attempt(() => askAsUser(`select public.cancel_session($1, $2) as r`, [cls, reason]));
  if (!world.lastError) st(world).result = json(world.lastRows[0]?.r);
}

/* ── The sweep, for this feature ────────────────────────────────────────── */

registerSweep("scheduling.feature", "detect_session_outcomes(15) (scheduling.ts:293)", async (world) => {
  await world.attempt(() => askAsPlatform(`select public.detect_session_outcomes(15) as r`));
  assertSucceeded(world);
});

/* ── Mentor reschedules with adequate notice ────────────────────────────── */

Given("I am the mentor of a session starting in {int} hours", async function (this: DbWorld, hours: number) {
  await iAm(this, "partner");
  await makeClass(this, { pricePaise: 0, startsInMinutes: hours * 60, partner: "me", floor: 2 });
  await seatLearners(this, ["Asha", "Bilal"]);
  // They had agreed to the original time, so a reset is observable.
  await askAsService(
    `update public.session_participants set response = 'accepted', responded_at = now() where session_id = $1`,
    [classId(this)],
  );
  st(this).originalStart = await startOf(classId(this));
});

When("I reschedule it to a new time with a reason", async function (this: DbWorld) {
  await reschedule(this, me(this).key, 96 * 60);
  assertSucceeded(this);
  // Read straight after the reschedule, before any Then lets someone respond.
  st(this).responsesAfter = (await askAsService(
    `select user_id, response, responded_at from public.session_participants
      where session_id = $1 and seat_status <> 'released'`,
    [classId(this)],
  )) as SchedState["responsesAfter"];
});

Then("all participants receive {string} with old and new times", async function (this: DbWorld, eventType: string) {
  const s = st(this);
  const cls = classId(this);
  const recipients = await liveParticipantIds(cls);
  const seatedIds = s.seated.map((k) => personNamed(this, k).id).sort();
  assert.deepEqual(recipients, seatedIds, "the recipient set the app reads is not every participant");
  assert.equal(ms(s.result?.old_starts_at), ms(s.originalStart), "the RPC did not hand back the old time");
  assert.equal(ms(s.result?.new_starts_at), ms(s.requestedStart), "the RPC did not hand back the new time");
  const [row] = await askAsService(`select title from public.sessions where id = $1`, [cls]);
  const msg = render(eventType, {
    sessionTitle: row?.title, oldTime: String(s.result?.old_starts_at), newTime: String(s.result?.new_starts_at),
  });
  assert.ok(msg.body.includes(String(s.result?.old_starts_at)), `the ${eventType} message omits the old time: ${msg.body}`);
  assert.ok(msg.body.includes(String(s.result?.new_starts_at)), `the ${eventType} message omits the new time: ${msg.body}`);
});

Then("each participant may accept or withdraw", async function (this: DbWorld) {
  const [first, second] = st(this).seated;
  assert.ok(first && second, "two participants are needed");
  const cls = classId(this);
  await actAs(this, first);
  await this.attempt(() => askAsUser(`select public.respond_to_schedule_change($1, 'accepted') as r`, [cls]));
  assertSucceeded(this);
  await actAs(this, second);
  await this.attempt(() => askAsUser(`select public.respond_to_schedule_change($1, 'withdrawn') as r`, [cls]));
  assertSucceeded(this);
  const rows = await askAsService(
    `select user_id, response, seat_status from public.session_participants where session_id = $1`, [cls],
  );
  const by = new Map(rows.map((r) => [String(r.user_id), r]));
  assert.equal(by.get(personNamed(this, first).id)?.response, "accepted");
  assert.equal(by.get(personNamed(this, second).id)?.response, "withdrawn");
  assert.equal(by.get(personNamed(this, second).id)?.seat_status, "released", "a withdrawal should release the seat");
});

Then("a schedule-change record captures old, new, reason and notice hours", async function (this: DbWorld) {
  const s = st(this);
  const rows = await askAsService(
    `select old_starts_at, new_starts_at, reason, notice_hours, late, changed_by
       from public.session_schedule_changes where session_id = $1 and kind = 'reschedule'`,
    [classId(this)],
  );
  assert.equal(rows.length, 1, `${rows.length} reschedule records`);
  const r = rows[0]!;
  assert.equal(ms(r.old_starts_at), ms(s.originalStart), "old time not recorded");
  assert.equal(ms(r.new_starts_at), ms(s.requestedStart), "new time not recorded");
  assert.equal(r.reason, "The exam date moved");
  assert.ok(Math.abs(Number(r.notice_hours) - 72) < 0.2, `notice hours ${String(r.notice_hours)}, expected ~72`);
  assert.equal(r.late, false, "72 hours' notice is not late");
  assert.equal(r.changed_by, me(this).id);
});

Then("every participant's response is reset to pending", function (this: DbWorld) {
  const rows = st(this).responsesAfter;
  assert.equal(rows.length, st(this).seated.length, "the post-reschedule read missed participants");
  for (const r of rows) {
    assert.equal(r.response, "pending", `a participant's response stayed ${r.response}`);
    assert.equal(r.responded_at, null, "responded_at was not cleared");
  }
});

/* ── Late reschedule ────────────────────────────────────────────────────── */

Given("a session starts in less than {int} hours", async function (this: DbWorld, hours: number) {
  await makeClass(this, { pricePaise: 0, startsInMinutes: Math.max(hours - 14, 1) * 60 });
  await seatLearners(this, ["Chitra"]);
});

When("the mentor reschedules it", async function (this: DbWorld) {
  await reschedule(this, "partner", 5 * DAY_MINUTES);
  assertSucceeded(this);
});

Then("a {string} mark is recorded against the mentor", async function (this: DbWorld, mark: string) {
  assert.equal(mark, "late_reschedule", `this step knows the late_reschedule mark, not ${mark}`);
  assert.equal(Number((await mentorStats(this, "partner")).late_reschedule_count), 1, "no late-reschedule mark on the mentor");
  const [chg] = await askAsService(
    `select late from public.session_schedule_changes where session_id = $1 and kind = 'reschedule'`, [classId(this)],
  );
  assert.equal(chg?.late, true, "the schedule change was not recorded as late");
});

Then("the count is visible to admins", async function (this: DbWorld) {
  await freshPerson(this, "reviewing admin", "admin");
  await actAs(this, "reviewing admin");
  const rows = await askAsUser(
    `select late_reschedule_count from public.mentor_profiles where user_id = $1`, [personNamed(this, "partner").id],
  );
  assert.equal(rows.length, 1, "an admin cannot read the mentor's profile row");
  assert.equal(Number(rows[0]!.late_reschedule_count), 1);
});

/* ── States: who may reschedule, and the state machine ─────────────────── */

Given("a session in state {string}", async function (this: DbWorld, state: string) {
  const past = ["live", "completed", "not_held", "mentor_no_show"].includes(state);
  await makeClass(this, { pricePaise: 0, startsInMinutes: past ? -120 : 3 * DAY_MINUTES });
  await seatLearners(this, ["enrolled learner"]);
  await moveTo(this, state);
});

When("{string} attempts to reschedule it", async function (this: DbWorld, actor: string) {
  const who = actor === "an enrolled learner" ? "enrolled learner" : actor === "the mentor" ? "partner" : null;
  assert.ok(who, `unknown actor "${actor}"`);
  await reschedule(this, who, 5 * DAY_MINUTES);
});

When("something attempts to move it to {string}", async function (this: DbWorld, to: string) {
  // As the owner, past every function and 256's guard: only the transition
  // trigger stands in the way.
  await this.attempt(() => askAsService(
    `update public.sessions set status = $2 where id = $1 returning status`, [classId(this), to],
  ));
});

Then("the database raises {string}", function (this: DbWorld, code: string) {
  assert.notEqual(this.lastError, null, `expected ${code}, but the move succeeded`);
  assert.match(String(this.lastError), new RegExp(`^${code}\\b`), `expected ${code}, got: ${this.lastError}`);
});

/* ── Cannot reschedule into the past; the limit ─────────────────────────── */

When("the mentor sets a new start time earlier than now", async function (this: DbWorld) {
  if (!spec(this).currentClass) await makeClass(this, { pricePaise: 0, startsInMinutes: 3 * DAY_MINUTES });
  await reschedule(this, "partner", -60);
});

Given("a session has already been rescheduled twice", async function (this: DbWorld) {
  await makeClass(this, { pricePaise: 0, startsInMinutes: 5 * DAY_MINUTES });
  for (const days of [6, 7]) {
    await reschedule(this, "partner", days * DAY_MINUTES);
    assertSucceeded(this);
  }
  const [row] = await askAsService(`select reschedule_count from public.sessions where id = $1`, [classId(this)]);
  assert.equal(Number(row?.reschedule_count), 2);
});

When("the mentor reschedules a third time", async function (this: DbWorld) {
  await reschedule(this, "partner", 8 * DAY_MINUTES);
});

Then("the mentor is told to cancel instead", function (this: DbWorld) {
  assert.match(String(this.lastError), /cancel instead/i, `the refusal does not point to cancelling: ${this.lastError}`);
});

/* ── Cancelling ─────────────────────────────────────────────────────────── */

Given("I am the mentor of a confirmed session", async function (this: DbWorld) {
  await iAm(this, "partner");
  await makeClass(this, { pricePaise: 0, startsInMinutes: 3 * DAY_MINUTES, partner: "me", floor: 2 });
  await seatLearners(this, ["Deepa", "Esha"]);
  await moveTo(this, "confirmed");
});

When("I cancel it with a reason", async function (this: DbWorld) {
  await cancel(this, me(this).key);
  assertSucceeded(this);
});

Then("the session status becomes {string}", async function (this: DbWorld, status: string) {
  const [row] = await askAsService(`select status from public.sessions where id = $1`, [classId(this)]);
  assert.equal(row?.status, status);
});

Then("all participants receive {string} with the reason", async function (this: DbWorld, eventType: string) {
  const s = st(this);
  assert.deepEqual(
    [...s.recipients].sort(), s.seated.map((k) => personNamed(this, k).id).sort(),
    "the recipient set captured before cancelling is not every participant",
  );
  const [row] = await askAsService(`select title, cancelled_reason from public.sessions where id = $1`, [classId(this)]);
  const msg = render(eventType, { sessionTitle: row?.title, reason: row?.cancelled_reason, free: true });
  assert.ok(msg.body.includes(String(row?.cancelled_reason)), `the ${eventType} message omits the reason: ${msg.body}`);
});

Then("all seats are released", async function (this: DbWorld) {
  const rows = await askAsService(
    `select seat_status from public.session_participants where session_id = $1`, [classId(this)],
  );
  assert.ok(rows.length > 0);
  for (const r of rows) assert.equal(r.seat_status, "released");
});

Then("an abandonment flag is recorded against me", async function (this: DbWorld) {
  assert.equal(st(this).result?.abandonment_flagged, true);
  assert.equal(Number((await mentorStats(this, me(this).key)).abandonment_flags), 1);
});

Given("a session has not yet reached its floor", async function (this: DbWorld) {
  await makeClass(this, { pricePaise: 0, startsInMinutes: 3 * DAY_MINUTES, floor: 3 });
  await seatLearners(this, ["Farah"]);
});

When("the mentor cancels it", async function (this: DbWorld) {
  await cancel(this, "partner");
  assertSucceeded(this);
});

Then("no abandonment flag is recorded", async function (this: DbWorld) {
  assert.equal(Number((await mentorStats(this, "partner")).abandonment_flags), 0, "the mentor was flagged");
});

Given("a session is completed", async function (this: DbWorld) {
  await makeClass(this, { pricePaise: 0, startsInMinutes: -120 });
  await moveTo(this, "completed");
});

When("the mentor attempts to cancel it", async function (this: DbWorld) {
  await cancel(this, "partner");
});

/* ── Learner withdraws from a free session (depends on the waitlist) ─────── */

Given("I hold a confirmed seat in a free session", async function (this: DbWorld) {
  await makeClass(this, { pricePaise: 0, startsInMinutes: 3 * DAY_MINUTES, capacity: 2, floor: 1 });
  await iAm(this, "learner");
  await giveSeat(this, "me");
  await seatLearners(this, ["Gauri"]);
  await freshPerson(this, "waiting learner", "learner");
  await actAs(this, "waiting learner");
  await askAsUser(`select public.join_waitlist($1) as r`, [classId(this)]);
});

When("I withdraw before it starts", async function (this: DbWorld) {
  const cls = classId(this);
  await actAsMe(this);
  await this.attempt(() => askAsUser(`select public.respond_to_schedule_change($1, 'withdrawn') as r`, [cls]));
  assertSucceeded(this);
  st(this).myResponse = json(this.lastRows[0]?.r);
  // respondToChange then hands the seat to the waitlist (scheduling.ts:111-113).
  await this.attempt(() => askAsUser(`select public.offer_next_waitlist_seat($1, 12) as r`, [cls]));
  if (this.lastError) st(this).offerErrors.push(this.lastError);
  this.lastError = null;
  this.lastErrorCode = null;
});

Then("my seat is released and offered to the waitlist", async function (this: DbWorld) {
  const cls = classId(this);
  const [mine] = await askAsService(
    `select seat_status from public.session_participants where session_id = $1 and user_id = $2`, [cls, me(this).id],
  );
  assert.equal(mine?.seat_status, "released", "my seat was not released");
  const waiter = personNamed(this, "waiting learner").id;
  const [entry] = await askAsService(
    `select status from public.session_waitlist where session_id = $1 and user_id = $2`, [cls, waiter],
  );
  assert.equal(entry?.status, "offered", `the waitlist was not offered the seat (offer errors: ${st(this).offerErrors.join("; ") || "none"})`);
  // "Offered" per waitlist.feature:28 — the person is told, and the seat is held.
  // Told: the platform's outbox (271) names them under the offer's own key;
  // `notify()` sends exactly that list (src/lib/sessions/waitlistOffers.test.ts),
  // and is TypeScript this world cannot reach (README).
  const told = await askAsService(
    `select n.entity_id from public.session_waitlist w,
            lateral (select w.session_id::text || ':' || floor(extract(epoch from w.offered_at))::bigint::text as entity_id) n
      where w.session_id = $1 and w.user_id = $2 and w.status = 'offered' and w.offer_expires_at > now()`,
    [cls, waiter],
  );
  assert.equal(told.length, 1, "the waitlisted learner holds no live offer to be told about (waitlist.feature:28)");
  const owed = await askAsPlatform(`select user_id from public.waitlist_offer_notices($1)`, [cls]);
  assert.deepEqual(owed.map((r) => String(r.user_id)), [waiter], "the platform is not told to notify the waitlisted learner");
  const outsider = await freshPerson(this, "outsider", "learner");
  await actAs(this, "outsider");
  await this.attempt(() => askAsUser(
    `insert into public.session_participants (session_id, user_id, seat_status) values ($1, $2, 'confirmed') returning user_id`,
    [cls, outsider.id],
  ));
  assert.notEqual(this.lastError, null, "someone not on the waitlist took the seat being offered (waitlist.feature:28)");
});

Then("no refund is required because the session is free", async function (this: DbWorld) {
  const r = st(this).myResponse;
  assert.equal(r?.refund_required, false);
  assert.equal(Number(r?.refund_paise), 0);
});

Then("no penalty applies to me", async function (this: DbWorld) {
  const rows = await askAsService(
    `select action from public.audit_log where actor_id = $1 and entity_id = $2`, [me(this).id, classId(this)],
  );
  assert.equal(rows.length, 0, `withdrawing left marks against me: ${rows.map((r) => r.action).join(", ")}`);
});

/* ── Admin cancels on a mentor's behalf ─────────────────────────────────── */

Given("I am an admin and a mentor is unreachable", async function (this: DbWorld) {
  await iAm(this, "admin");
  await makeClass(this, { pricePaise: 0, startsInMinutes: 3 * DAY_MINUTES, floor: 1 });
  await seatLearners(this, ["Hema", "Indu"]);
});

When("I cancel their session with a reason", async function (this: DbWorld) {
  await cancel(this, me(this).key, "The Learning Partner cannot be reached");
  assertSucceeded(this);
});

Then("participants are notified", async function (this: DbWorld) {
  const s = st(this);
  assert.deepEqual([...s.recipients].sort(), s.seated.map((k) => personNamed(this, k).id).sort());
  const [row] = await askAsService(`select title, cancelled_reason, mentor_id from public.sessions where id = $1`, [classId(this)]);
  // cancelSession sets byAdmin when the actor is not the mentor (scheduling.ts:95).
  assert.notEqual(row?.mentor_id, me(this).id);
  const msg = render("session_cancelled", { sessionTitle: row?.title, reason: row?.cancelled_reason, free: true, byAdmin: true });
  assert.ok(msg.body.includes(String(row?.cancelled_reason)), msg.body);
  assert.match(msg.body, /Our team cancelled it/, `the message does not say staff cancelled it: ${msg.body}`);
});

Then("the audit log records me as the actor, not the mentor", async function (this: DbWorld) {
  const rows = await askAsService(
    `select actor_id, actor_role, metadata from public.audit_log where entity_type = 'session' and entity_id = $1 and action = 'session.cancelled'`,
    [classId(this)],
  );
  assert.equal(rows.length, 1, `${rows.length} cancellation audit rows`);
  const r = rows[0]!;
  assert.equal(r.actor_id, me(this).id, "the audit row does not name the admin");
  assert.equal(r.actor_role, "admin");
  assert.equal(json(r.metadata).on_behalf_of_mentor, true);
  const [s] = await askAsService(`select cancelled_by from public.sessions where id = $1`, [classId(this)]);
  assert.equal(s?.cancelled_by, me(this).id);
});

/* ── No-show and not-held, from the sweep ───────────────────────────────── */

Given("a session start time has passed by the 15-minute grace period", async function (this: DbWorld) {
  await makeClass(this, { pricePaise: 0, startsInMinutes: -20, floor: 1 });
  await seatLearners(this, ["Jaya"]);
  await moveTo(this, "confirmed");
});

Given("at least one learner has joined", async function (this: DbWorld) {
  await askAsService(
    `update public.session_participants set attended = true, joined_at = now() - interval '18 minutes'
      where session_id = $1 and user_id = $2`,
    [classId(this), personNamed(this, st(this).seated[0]!).id],
  );
});

Given("the mentor has not joined", async function (this: DbWorld) {
  const [row] = await askAsService(`select mentor_joined_at from public.sessions where id = $1`, [classId(this)]);
  assert.equal(row?.mentor_joined_at, null);
});

Then("the session is flagged {string}", async function (this: DbWorld, status: string) {
  const [row] = await askAsService(`select status from public.sessions where id = $1`, [classId(this)]);
  assert.equal(row?.status, status);
});

Then("an abandonment flag is recorded against the mentor", async function (this: DbWorld) {
  assert.equal(Number((await mentorStats(this, "partner")).abandonment_flags), 1);
});

Given("a session is flagged {string}", async function (this: DbWorld, status: string) {
  assert.equal(status, "mentor_no_show");
  await makeClass(this, { pricePaise: 0, startsInMinutes: -120, floor: 1 });
  await seatLearners(this, ["Kavya"]);
  await moveTo(this, "mentor_no_show");
});

Given("my session was flagged {string}", async function (this: DbWorld, status: string) {
  assert.equal(status, "mentor_no_show");
  await iAm(this, "partner");
  await makeClass(this, { pricePaise: 0, startsInMinutes: -120, floor: 1, partner: "me" });
  await seatLearners(this, ["Lata"]);
  await moveTo(this, "mentor_no_show");
});

When("the mentor attempts to mark it complete", async function (this: DbWorld) {
  await actAs(this, "partner");
  await this.attempt(() => askAsUser(`select public.complete_session($1) as r`, [classId(this)]));
});

Then("it does not count toward sessions delivered", async function (this: DbWorld) {
  const [row] = await askAsService(`select status from public.sessions where id = $1`, [classId(this)]);
  assert.equal(row?.status, "mentor_no_show");
  assert.equal(Number((await mentorStats(this, "partner")).sessions_completed), 0);
});

Given("no learner joined a session", async function (this: DbWorld) {
  await makeClass(this, { pricePaise: 0, startsInMinutes: -20, floor: 1 });
  await seatLearners(this, ["Meera"]);
});

Given("the mentor did not join", async function (this: DbWorld) {
  const [row] = await askAsService(`select mentor_joined_at from public.sessions where id = $1`, [classId(this)]);
  assert.equal(row?.mentor_joined_at, null);
});

Then("the session is marked {string}", async function (this: DbWorld, status: string) {
  const [row] = await askAsService(`select status from public.sessions where id = $1`, [classId(this)]);
  assert.equal(row?.status, status);
});

When("I submit a contest with an explanation", async function (this: DbWorld) {
  await actAsMe(this);
  await this.attempt(() => askAsUser(
    `select public.contest_no_show($1, $2) as r`, [classId(this), "My connection dropped; I was in the room by 10:20."],
  ));
  assertSucceeded(this);
});

Then("the flag remains until an admin resolves it", async function (this: DbWorld) {
  const [row] = await askAsService(
    `select status, no_show_contest, no_show_contested_at from public.sessions where id = $1`, [classId(this)],
  );
  assert.equal(row?.status, "mentor_no_show", "contesting cleared the flag by itself");
  assert.ok(row?.no_show_contest, "the contest was not recorded");
  // And the mentor cannot clear it themselves (015:472 / 132:59).
  await actAsMe(this);
  await this.attempt(() => askAsUser(`select public.complete_session($1) as r`, [classId(this)]));
  assert.match(String(this.lastError), /^SESSION_NO_SHOW\b/, `the mentor completed their own flagged class: ${this.lastError}`);
});

/* ══ sessions.feature — seats, completion, attendance, reviews (014, 108, 192) ══
 *   enrol      a direct insert of your own seat as `authenticated` —
 *              sessionsRepo.enrol (src/lib/db/repositories/sessions.ts:551),
 *              checked by `participants_self_enrol` and the capacity trigger
 *   attendance `participants_mentor_update` (RLS) — markAttendance
 *   review     an insert into session_ratings, checked by
 *              `enforce_rating_is_earned` (014:150)
 */

async function seatsLeft(cls: string): Promise<number> {
  const [row] = await askAsService(`select public.session_seats_left($1) as left`, [cls]);
  return Number(row?.left);
}

async function enrolAs(world: DbWorld, who: string): Promise<void> {
  const p = await actAs(world, who);
  await world.attempt(() => askAsUser(
    `insert into public.session_participants (session_id, user_id, seat_status)
     values ($1, $2, 'confirmed') returning user_id`,
    [classId(world), p.id],
  ));
}

interface SeatCount { before?: number }
const seatCounts = new WeakMap<DbWorld, SeatCount>();

Given("a session with {int} seats", async function (this: DbWorld, seats: number) {
  await makeClass(this, { pricePaise: 0, capacity: seats, floor: 1 });
  seatCounts.set(this, { before: await seatsLeft(classId(this)) });
});

When("I enrol twice", async function (this: DbWorld) {
  if (!spec(this).me) await iAm(this, "learner");
  await enrolAs(this, me(this).key);
  assertSucceeded(this);
  // The second attempt: the app pre-checks for a seat row (sessions.ts:552);
  // underneath it the primary key (session_id, user_id) refuses a duplicate.
  await enrolAs(this, me(this).key);
});

Then("I hold exactly one seat", async function (this: DbWorld) {
  const rows = await askAsService(
    `select seat_status from public.session_participants where session_id = $1 and user_id = $2`,
    [classId(this), me(this).id],
  );
  assert.equal(rows.length, 1, `${rows.length} seat rows for one learner`);
  assert.equal(rows[0]!.seat_status, "confirmed");
});

Then("the seat count increased by {int}", async function (this: DbWorld, n: number) {
  const before = seatCounts.get(this)?.before;
  assert.ok(before !== undefined, "no seat count was taken before enrolling");
  assert.equal(before - (await seatsLeft(classId(this))), n);
});

Given("a session at capacity", async function (this: DbWorld) {
  await makeClass(this, { pricePaise: 0, capacity: 2, floor: 1 });
  await fillClass(this);
  assert.equal(await seatsLeft(classId(this)), 0, "arrangement: the class should be full");
});

When("another learner tries to enrol", async function (this: DbWorld) {
  await freshPerson(this, "another learner", "learner");
  await enrolAs(this, "another learner");
});

Given("a session scheduled for tomorrow", async function (this: DbWorld) {
  await makeClass(this, { pricePaise: 0, startsInMinutes: DAY_MINUTES, floor: 1 });
});

When("the mentor marks it complete", async function (this: DbWorld) {
  await actAs(this, "partner");
  await this.attempt(() => askAsUser(`select public.complete_session($1) as r`, [classId(this)]));
});

Given("I am an enrolled learner", async function (this: DbWorld) {
  await makeClass(this, { pricePaise: 0, startsInMinutes: -10, floor: 1 });
  await iAm(this, "learner");
  await giveSeat(this, "me");
  await moveTo(this, "live");
});

When("I attempt to mark myself present", async function (this: DbWorld) {
  await actAsMe(this);
  const cls = classId(this);
  // An UPDATE that RLS filters to zero rows does not error — it changes
  // nothing and reports success (the trap CLAUDE.md names for 182). So the
  // refusal is judged by what the write DID: no row came back, and the row
  // is unchanged. Either is recorded as the refusal.
  await this.attempt(async () => {
    const rows = await askAsUser(
      `update public.session_participants set attended = true where session_id = $1 and user_id = $2 returning attended`,
      [cls, me(this).id],
    );
    const [after] = await askAsService(
      `select attended from public.session_participants where session_id = $1 and user_id = $2`, [cls, me(this).id],
    );
    if (after?.attended === true) return rows; // the write took: not refused
    if (rows.length === 0) throw new Error("RLS_FILTERED: the update matched no row the learner may change");
    return rows;
  });
});

Given("a completed session I did not attend", async function (this: DbWorld) {
  await makeClass(this, { pricePaise: 0, startsInMinutes: -120, floor: 1 });
  await iAm(this, "learner");
  await giveSeat(this, "me");
  await moveTo(this, "completed");
});

Given("a completed session I taught", async function (this: DbWorld) {
  await iAm(this, "partner");
  await makeClass(this, { pricePaise: 0, startsInMinutes: -120, floor: 1, partner: "me" });
  await seatLearners(this, ["Nisha"]);
  await askAsService(`update public.session_participants set attended = true where session_id = $1`, [classId(this)]);
  await moveTo(this, "completed");
});

Given("a scheduled session I am enrolled in", async function (this: DbWorld) {
  await makeClass(this, { pricePaise: 0, startsInMinutes: 3 * DAY_MINUTES, floor: 1 });
  await iAm(this, "learner");
  await giveSeat(this, "me");
});

When("I attempt to review it", async function (this: DbWorld) {
  const p = await actAsMe(this);
  const [s] = await askAsService(`select mentor_id from public.sessions where id = $1`, [classId(this)]);
  await this.attempt(() => askAsUser(
    `insert into public.session_ratings (session_id, rater_id, mentor_id, stars, review)
     values ($1, $2, $3, 5, 'Clear and well paced') returning id`,
    [classId(this), p.id, s?.mentor_id],
  ));
});

Then("no rating row is created", async function (this: DbWorld) {
  const rows = await askAsService(`select 1 from public.session_ratings where session_id = $1`, [classId(this)]);
  assert.equal(rows.length, 0, `${rows.length} rating rows exist`);
});