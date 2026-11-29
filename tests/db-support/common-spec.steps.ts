/**
 * ═══════════════════════════════════════════════════════════════════════
 *  GENERIC STEPS FOR AUTOMATING @spec SCENARIOS — every domain may use them
 * ═══════════════════════════════════════════════════════════════════════
 *  People, feature flags, classes relative to now, the sweep, and the
 *  outcome of the last attempt (success, or a refusal by its code). Each is
 *  a thin wrapper over `spec-helpers.ts`; a domain step file imports the
 *  helpers, never these steps.
 *
 *  ⚠️  ONE STEP TEXT, ONE DEFINITION, ACROSS THE WHOLE FOLDER. Cucumber fails
 *      a run on an ambiguous match, and every file in tests/db-support/ is
 *      loaded together. Before adding a step anywhere in this folder, check
 *      that no pattern here already matches your text — in particular the
 *      `{word}` patterns below ("Vikas is signed in", "the question is
 *      refused with code …"). See README.md, "Automating a @spec scenario".
 *
 *  The outcome steps judge `world.lastError`, which `world.attempt(…)` sets
 *  (dbWorld.ts). So a domain When-step does its action inside `attempt`, and
 *  these Then-steps say whether it was refused and why.
 */
import { Given, Then, When } from "@cucumber/cucumber";
import { becomeUser, type DbWorld } from "./dbWorld";
import {
  DAY_MINUTES, actAs, assertRefused, assertSucceeded, flagOff, flagOn, freshPerson, iAm,
  makeClass, persona, runSweeps, spec,
} from "./spec-helpers";

/* ── People: "I", and named people ──────────────────────────────────────── */

Given("I am a signed-in learner", async function (this: DbWorld) {
  await iAm(this, "learner");
});

Given("a learner is signed in", async function (this: DbWorld) {
  await iAm(this, "learner");
});

/** A Learning Partner with a verified title and a live BPSC credential. */
Given("I am a verified mentor", async function (this: DbWorld) {
  await iAm(this, "partner");
});

Given("I am signed in as a mentor", async function (this: DbWorld) {
  await iAm(this, "partner");
});

/** Internal staff, all four scopes, granted by somebody else. */
Given("I am signed in as an admin", async function (this: DbWorld) {
  await iAm(this, "admin");
});

/** A seeded persona from mock-data/ (rahul, anita, sanjay, pkumar …). */
Given("I am signed in as the persona {string}", async function (this: DbWorld, username: string) {
  const p = await persona(this, username, "me");
  spec(this).me = p.key;
  await becomeUser(p.id);
});

Given("I am signed out", async function (this: DbWorld) {
  await becomeUser(null);
});

Given("a learner named {string}", async function (this: DbWorld, name: string) {
  await freshPerson(this, name, "learner");
});

Given("a Learning Partner named {string}", async function (this: DbWorld, name: string) {
  await freshPerson(this, name, "partner");
});

Given("a staff admin named {string}", async function (this: DbWorld, name: string) {
  await freshPerson(this, name, "admin");
});

Given("a staff admin named {string} with only the {string} scope", async function (this: DbWorld, name: string, scope: string) {
  await freshPerson(this, name, "admin", { scopes: [scope] });
});

/** Someone a Given already created — "Vikas is signed in". */
Given("{word} is signed in", async function (this: DbWorld, name: string) {
  await actAs(this, name);
  spec(this).me = name;
});

/* ── Feature flags, for this scenario only ──────────────────────────────── */

/** On for everyone, ancestors included (see `flagOn`). */
Given("the flag {string} is on", async function (this: DbWorld, key: string) {
  await flagOn(this, key);
});

/** The kill switch: rollout = 'none'. */
Given("the flag {string} is off", async function (this: DbWorld, key: string) {
  await flagOff(this, key);
});

/* ── Classes, relative to now ───────────────────────────────────────────── */

Given("a free class starting in {int} day(s)", async function (this: DbWorld, days: number) {
  await makeClass(this, { pricePaise: 0, startsInMinutes: days * DAY_MINUTES });
});

Given("a priced class starting in {int} day(s)", async function (this: DbWorld, days: number) {
  await makeClass(this, { startsInMinutes: days * DAY_MINUTES });
});

Given("a class priced at {int} paise starting in {int} day(s)", async function (this: DbWorld, paise: number, days: number) {
  await makeClass(this, { pricePaise: paise, startsInMinutes: days * DAY_MINUTES });
});

Given("a free class starting in {int} hour(s)", async function (this: DbWorld, hours: number) {
  await makeClass(this, { pricePaise: 0, startsInMinutes: hours * 60 });
});

Given("a priced class starting in {int} hour(s)", async function (this: DbWorld, hours: number) {
  await makeClass(this, { startsInMinutes: hours * 60 });
});

/* ── The sweep: whatever this feature registered (see registerSweep) ────── */

When("the sweep runs", async function (this: DbWorld) {
  await runSweeps(this);
});

/* ── Outcome of the last attempt ────────────────────────────────────────── */

Then("it succeeds", function (this: DbWorld) {
  assertSucceeded(this);
});

Then("it is rejected", function (this: DbWorld) {
  assertRefused(this);
});

Then("it is refused", function (this: DbWorld) {
  assertRefused(this);
});

Then("the database refuses the write", function (this: DbWorld) {
  assertRefused(this);
});

Then("it is rejected with {string}", function (this: DbWorld, code: string) {
  assertRefused(this, code);
});

Then("it is rejected with code {string}", function (this: DbWorld, code: string) {
  assertRefused(this, code);
});

Then("it is refused with {string}", function (this: DbWorld, code: string) {
  assertRefused(this, code);
});

Then("it is refused with code {string}", function (this: DbWorld, code: string) {
  assertRefused(this, code);
});

/** "the request is rejected with …", "the order is rejected with …" */
Then("the {word} is rejected with {string}", function (this: DbWorld, _what: string, code: string) {
  assertRefused(this, code);
});

Then("the {word} is rejected with code {string}", function (this: DbWorld, _what: string, code: string) {
  assertRefused(this, code);
});

Then("the {word} is refused with {string}", function (this: DbWorld, _what: string, code: string) {
  assertRefused(this, code);
});

Then("the {word} is refused with code {string}", function (this: DbWorld, _what: string, code: string) {
  assertRefused(this, code);
});

Then("the database refuses the write with code {string}", function (this: DbWorld, code: string) {
  assertRefused(this, code);
});
