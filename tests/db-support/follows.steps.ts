/**
 * Steps for tests/features/follows-and-progress.feature, on the real-Postgres
 * world. The SQL under test is 025 (`follow_mentor`, `followers_of`,
 * `learner_progress`) with `is_verified_mentor` (012) and
 * `is_blocked_between` (017); no later migration redefines them.
 */
import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { askAsService, askAsUser, type DbWorld } from "./dbWorld";
import { actAs, actAsMe, assertSucceeded, freshPerson, iAm, personNamed, spec } from "./spec-helpers";

async function ensureMe(world: DbWorld): Promise<void> {
  if (!spec(world).me) await iAm(world, "learner");
}

const asArray = (v: unknown): string[] =>
  (Array.isArray(v) ? v : JSON.parse(String(v ?? "[]"))) as string[];

async function followersOf(mentorId: string): Promise<string[]> {
  const [row] = await askAsService(`select public.followers_of($1) as ids`, [mentorId]);
  return asArray(row?.ids);
}

async function follow(world: DbWorld, mentorKey: string): Promise<void> {
  await actAsMe(world);
  const mentor = personNamed(world, mentorKey);
  await world.attempt(() => askAsUser(`select public.follow_mentor($1) as r`, [mentor.id]));
}

/* ── Following ──────────────────────────────────────────────────────────── */

When("I follow a verified mentor", async function (this: DbWorld) {
  await ensureMe(this);
  await freshPerson(this, "mentor", "partner");
  await follow(this, "mentor");
});

Then("I am on their follower list", async function (this: DbWorld) {
  assertSucceeded(this);
  const ids = await followersOf(personNamed(this, "mentor").id);
  assert.ok(ids.includes(personNamed(this, "me").id), `expected me among the followers, got ${JSON.stringify(ids)}`);
});

Then("following again changes nothing", async function (this: DbWorld) {
  await follow(this, "mentor");
  assertSucceeded(this);
  const [row] = await askAsService(
    `select count(*)::int as n from public.mentor_follows where follower_id = $1 and mentor_id = $2`,
    [personNamed(this, "me").id, personNamed(this, "mentor").id],
  );
  assert.equal(Number(row?.n), 1, "a second follow must not add a second row");
});

/** A learner who has applied: a `pending` mentor membership, no verified title. */
When("I attempt to follow a mentor whose application is still pending", async function (this: DbWorld) {
  await ensureMe(this);
  const applicant = await freshPerson(this, "applicant", "learner");
  await askAsService(
    `insert into public.role_memberships (user_id, role, status) values ($1, 'mentor', 'pending')`,
    [applicant.id],
  );
  await follow(this, "applicant");
});

/* ── Blocks ─────────────────────────────────────────────────────────────── */

/**
 * "Either of us" is judged in BOTH directions: I follow two mentors, I block
 * the first, and the second blocks me. Every Then below is asserted for both.
 */
Given("I follow a mentor", async function (this: DbWorld) {
  await ensureMe(this);
  await freshPerson(this, "mentor", "partner");
  await follow(this, "mentor");
  assertSucceeded(this);
});

When("either of us blocks the other", async function (this: DbWorld) {
  await freshPerson(this, "second mentor", "partner");
  await follow(this, "second mentor");
  assertSucceeded(this);
  const me = personNamed(this, "me");
  const first = personNamed(this, "mentor");
  const second = personNamed(this, "second mentor");
  await actAsMe(this);
  await askAsUser(`insert into public.user_blocks (blocker_id, blocked_id) values ($1, $2)`, [me.id, first.id]);
  await actAs(this, "second mentor");
  await askAsUser(`insert into public.user_blocks (blocker_id, blocked_id) values ($1, $2)`, [second.id, me.id]);
});

Then("I am excluded from their notification list", async function (this: DbWorld) {
  const me = personNamed(this, "me").id;
  for (const key of ["mentor", "second mentor"]) {
    const ids = await followersOf(personNamed(this, key).id);
    assert.ok(!ids.includes(me), `${key}: a blocked pair must not be on the follower list (got ${JSON.stringify(ids)})`);
  }
});

Then("attempting to follow them again is rejected with {string}", async function (this: DbWorld, code: string) {
  for (const key of ["mentor", "second mentor"]) {
    await follow(this, key);
    assert.notEqual(this.lastError, null, `${key}: following again succeeded despite the block`);
    assert.match(this.lastError ?? "", new RegExp(`^${code}\\b`), `${key}: expected ${code}, got ${this.lastError}`);
  }
});

/* ── A learner's history is private ─────────────────────────────────────── */

When("I request another learner's progress", async function (this: DbWorld) {
  await ensureMe(this);
  const other = await freshPerson(this, "other learner", "learner");
  await actAsMe(this);
  await this.attempt(() => askAsUser(`select public.learner_progress($1) as p`, [other.id]));
});

Then("an admin may read it", async function (this: DbWorld) {
  await freshPerson(this, "admin", "admin");
  await actAs(this, "admin");
  const other = personNamed(this, "other learner");
  await this.attempt(() => askAsUser(`select public.learner_progress($1) as p`, [other.id]));
  assertSucceeded(this);
  const p = this.lastRows[0]?.p;
  const body = (typeof p === "string" ? JSON.parse(p) : p) as Record<string, unknown> | null;
  assert.ok(body && "completed" in body && "upcoming" in body, `expected a progress projection, got ${JSON.stringify(p)}`);
});
