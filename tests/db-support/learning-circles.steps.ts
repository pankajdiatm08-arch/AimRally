/**
 * Steps for `tests/features/learning-circles.feature` (066), on either target.
 *
 * Every door is the RPC the app calls — `upsert_learning_circle_profile`,
 * `list_learning_circle_candidates`, `express_learning_circle_interest` and
 * `list_learning_circle_matches`. Both tables are `using (false)` for select
 * (066:57-58), so no person can read a row directly; a projection is the
 * whole surface.
 *
 * ⚠️  ISOLATION. PGlite scenarios share one schema, and a candidate list is
 *     "everyone opted in in my city". So each scenario gets its OWN city code
 *     and its OWN active topic (a fresh slug, written as the owner) — a
 *     candidate from another scenario cannot appear, and an absence cannot be
 *     explained by somebody else's fixture.
 *
 * ⚠️  "SAME AREA ONLY" IS `radius_km <= 5`. `circle_candidate_eligible`
 *     (066:90-96) treats a radius of five or less as "same coarse area" —
 *     the only location filter that needs no coordinates.
 */
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { askAsService, askAsUser, type DbWorld, type Rows } from "./dbWorld";
import {
  actAs, assertSucceeded, flagOn, freshPerson, iAm, me, personNamed, spec,
} from "./spec-helpers";

/* ── Per-scenario state ─────────────────────────────────────────────────── */

interface CircleProfile {
  alias: string;
  areaLabel: string | null;
  radiusKm: number;
  languages: string[];
  topics: string[];
}

interface CircleState {
  flagOn: boolean;
  cityCode: string;
  topic: string | null;
  profiles: Map<string, CircleProfile>;
  /** B's view of A before A expressed interest — "not told" is "unchanged". */
  viewBefore?: Record<string, unknown>;
  lastMatched?: boolean;
  pairs: [string, string][];
}

const states = new WeakMap<DbWorld, CircleState>();
const lc = (w: DbWorld): CircleState => {
  let s = states.get(w);
  if (!s) {
    s = {
      flagOn: false, cityCode: `c${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      topic: null, profiles: new Map(), pairs: [],
    };
    states.set(w, s);
  }
  return s;
};

const CITY_LABEL = "Patna";
const MY_AREA = "Kankarbagh";
const OTHER_AREA = "Rajendra Nagar";
const LANGS = ["en", "hi"];

/** The feature on, for learners — what `circle_feature_enabled` (066:60) reads. */
async function circlesOn(world: DbWorld): Promise<void> {
  const s = lc(world);
  if (s.flagOn) return;
  await flagOn(world, "enableLearningCircles");
  s.flagOn = true;
}

/** This scenario's own active topic — `upsert` refuses a slug `topics` does not hold as active. */
async function scenarioTopic(world: DbWorld): Promise<string> {
  const s = lc(world);
  if (s.topic) return s.topic;
  const slug = `circle-${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  await askAsService(
    `insert into public.topics (slug, label, status) values ($1, $2, 'active') on conflict (slug) do nothing`,
    [slug, `Circle topic ${slug.slice(-6)}`],
  );
  s.topic = slug;
  return slug;
}

interface SaveOptions {
  areaLabel?: string | null;
  radiusKm?: number;
  adult?: boolean;
  enabled?: boolean;
}

/** `upsert_learning_circle_profile` as `who`, inside `world.attempt`. */
async function saveProfile(world: DbWorld, who: string, opts: SaveOptions = {}): Promise<void> {
  const s = lc(world);
  const topic = await scenarioTopic(world);
  const known = s.profiles.get(who);
  const profile: CircleProfile = known ?? {
    alias: `${who} circle`.slice(0, 40),
    areaLabel: opts.areaLabel === undefined ? MY_AREA : opts.areaLabel,
    radiusKm: opts.radiusKm ?? 10,
    languages: LANGS,
    topics: [topic],
  };
  if (known && opts.areaLabel !== undefined) profile.areaLabel = opts.areaLabel;
  if (known && opts.radiusKm !== undefined) profile.radiusKm = opts.radiusKm;
  await actAs(world, who);
  await world.attempt(() => askAsUser(
    `select public.upsert_learning_circle_profile(
       $1::text, $2::text, $3::text, $4::text, $5::int, $6::boolean, $7::boolean,
       $8::text[], $9::text[], $10::text, $11::text, $12::boolean, $13::boolean) as r`,
    [
      profile.alias, s.cityCode, CITY_LABEL, profile.areaLabel, profile.radiusKm, true, false,
      profile.languages, profile.topics, "Weekday evenings and Sunday mornings",
      "Preparing for the prelims and want a steady study group", opts.adult ?? true, opts.enabled ?? true,
    ],
  ));
  if (world.lastError === null) s.profiles.set(who, profile);
}

/** Save, and insist it worked — arrangement, not the thing under test. */
async function optedIn(world: DbWorld, who: string, opts: SaveOptions = {}): Promise<void> {
  await circlesOn(world);
  if (!spec(world).people.has(who.toLowerCase())) await freshPerson(world, who, "learner");
  await saveProfile(world, who, opts);
  assertSucceeded(world);
}

async function candidatesOf(world: DbWorld, who: string): Promise<Rows> {
  await actAs(world, who);
  await world.attempt(() => askAsUser(`select * from public.list_learning_circle_candidates(50)`));
  assertSucceeded(world);
  return world.lastRows;
}

async function matchesOf(world: DbWorld, who: string): Promise<Rows> {
  await actAs(world, who);
  await world.attempt(() => askAsUser(`select * from public.list_learning_circle_matches()`));
  assertSucceeded(world);
  return world.lastRows;
}

const rowFor = (rows: Rows, peerKey: string, world: DbWorld) =>
  rows.find((r) => String(r.peer_id) === personNamed(world, peerKey).id);

async function expressInterest(world: DbWorld, who: string, peer: string): Promise<void> {
  await actAs(world, who);
  await world.attempt(() => askAsUser(
    `select public.express_learning_circle_interest($1) as r`, [personNamed(world, peer).id],
  ));
  const r = world.lastRows[0]?.r;
  const parsed = typeof r === "string" ? JSON.parse(r) : (r as Record<string, unknown> | undefined);
  lc(world).lastMatched = parsed?.matched === true;
}

async function mutualMatch(world: DbWorld, a: string, b: string): Promise<void> {
  await optedIn(world, a);
  await optedIn(world, b);
  await expressInterest(world, a, b);
  assertSucceeded(world);
  await expressInterest(world, b, a);
  assertSucceeded(world);
  assert.equal(lc(world).lastMatched, true, `arrangement: ${a} and ${b} did not become a mutual match`);
  assert.ok(rowFor(await matchesOf(world, a), b, world), `arrangement: ${a} is not shown the match with ${b}`);
  assert.ok(rowFor(await matchesOf(world, b), a, world), `arrangement: ${b} is not shown the match with ${a}`);
  lc(world).pairs.push([a, b]);
}

/* ── Participation is adult and opt-in ──────────────────────────────────── */

Given("I am an active learner", async function (this: DbWorld) {
  const p = await iAm(this, "learner");
  const [row] = await askAsService(
    `select status from public.role_memberships where user_id = $1 and role = 'learner'`, [p.id],
  );
  assert.equal(row?.status, "active", "arrangement: the fresh learner's membership is not active");
  // On, so a refusal below is the adult rule and not the feature switch.
  await circlesOn(this);
});

When("I save a profile without adult confirmation", async function (this: DbWorld) {
  await saveProfile(this, me(this).key, { adult: false });
});

/* ── Candidate output is coarse and data-minimised ──────────────────────── */

const PEER_PHONE = () => `+919${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;

Given("two compatible learners opted in in the same city", async function (this: DbWorld) {
  await optedIn(this, "A");
  await freshPerson(this, "B", "learner");
  // A phone on B's profile, so "contains no phone" is judged against a real one.
  await askAsService(`update public.profiles set phone = $2 where id = $1`, [personNamed(this, "B").id, PEER_PHONE()]);
  await optedIn(this, "B");
});

When("one lists candidates", async function (this: DbWorld) {
  await actAs(this, "A");
  await this.attempt(() => askAsUser(`select * from public.list_learning_circle_candidates(50)`));
});

Then("the result may say {string} or {string}", function (this: DbWorld, first: string, second: string) {
  assertSucceeded(this);
  const row = rowFor(this.lastRows, "B", this);
  assert.ok(row, `the compatible learner is not among the candidates (${this.lastRows.length} rows)`);
  for (const r of this.lastRows) {
    assert.ok([first, second].includes(String(r.distance_band)), `a candidate's location reads "${String(r.distance_band)}"`);
  }
});

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE = /(\+?91[- .]?)?[6-9][0-9]{9}/;
const LOCATION_COLUMN = /address|area_label|^area$|lat|lng|lon|coord|geo|point|phone|mobile|email|_km$|metre|meter/i;

Then("it contains no exact address, area text, coordinates, phone or email", async function (this: DbWorld) {
  assertSucceeded(this);
  assert.ok(this.lastRows.length > 0, "nothing was returned — there is nothing to judge");
  const [peer] = await askAsService(`select email, phone from public.profiles where id = $1`, [personNamed(this, "B").id]);
  assert.ok(peer?.email && peer?.phone, "arrangement: the peer has no email or phone to look for");
  const areaTexts = [MY_AREA, OTHER_AREA].map((t) => t.toLowerCase());

  for (const row of this.lastRows) {
    for (const [column, value] of Object.entries(row)) {
      assert.ok(!LOCATION_COLUMN.test(column), `a candidate carries a "${column}" column`);
      if (column === "score") continue; // the ranking — the one number a candidate carries
      if (column !== "peer_id") {
        assert.ok(typeof value !== "number", `"${column}" is a number (${String(value)}) — a coordinate or a distance?`);
      }
      const text = JSON.stringify(value ?? "").toLowerCase();
      for (const area of areaTexts) assert.ok(!text.includes(area), `"${column}" carries the area text "${area}"`);
      assert.ok(!text.includes(String(peer.email).toLowerCase()), `"${column}" carries the peer's email`);
      assert.ok(!text.includes(String(peer.phone).replace(/^\+/, "")), `"${column}" carries the peer's phone`);
      assert.ok(!EMAIL.test(text), `"${column}" carries an email address: ${text}`);
      assert.ok(!PHONE.test(text.replace(/-/g, "")) || column === "peer_id", `"${column}" carries a phone number: ${text}`);
    }
  }
});

/* ── One-sided interest remains private ─────────────────────────────────── */

Given("learner {word} expresses interest in learner {word}", async function (this: DbWorld, a: string, b: string) {
  await optedIn(this, a);
  await optedIn(this, b);
  // What B sees of A BEFORE A says anything: "not told" means this is unchanged.
  const before = rowFor(await candidatesOf(this, b), a, this);
  assert.ok(before, `arrangement: ${b} does not see ${a} as a candidate at all`);
  lc(this).viewBefore = before;
  await expressInterest(this, a, b);
  assertSucceeded(this);
  assert.equal(lc(this).lastMatched, false, "a one-sided interest was reported as a match");
});

Then("learner {word} is not told that learner {word} selected them", async function (this: DbWorld, b: string, a: string) {
  // Their candidate card for A is exactly what it was before A chose them.
  const after = rowFor(await candidatesOf(this, b), a, this);
  assert.ok(after, `${a} vanished from ${b}'s candidates — an absence would also say something`);
  assert.deepEqual(after, lc(this).viewBefore, `${b}'s view of ${a} changed after ${a} expressed interest`);
  // No match is shown to them.
  assert.equal(rowFor(await matchesOf(this, b), a, this), undefined, `${b} is shown a match with ${a}`);
  // The interest row itself is unreadable to them (066:58).
  await actAs(this, b);
  const direct = await askAsUser(`select id from public.learning_circle_interests`);
  assert.equal(direct.length, 0, `${b} can read learning-circle interest rows directly`);
  // And nothing was sent to them.
  const notices = await askAsService(`select event_type from public.notification_log where user_id = $1`, [personNamed(this, b).id]);
  assert.equal(notices.length, 0, `${b} was notified: ${notices.map((n) => String(n.event_type)).join(", ")}`);
});

When("learner {word} independently expresses interest in learner {word}", async function (this: DbWorld, b: string, a: string) {
  await expressInterest(this, b, a);
  assertSucceeded(this);
  lc(this).pairs.push([a, b]);
});

Then("both learners receive a mutual match", async function (this: DbWorld) {
  const [a, b] = lc(this).pairs.at(-1)!;
  assert.equal(lc(this).lastMatched, true, "the reciprocal interest did not report a match");
  assert.ok(rowFor(await matchesOf(this, a), b, this), `${a} is not shown the match with ${b}`);
  assert.ok(rowFor(await matchesOf(this, b), a, this), `${b} is not shown the match with ${a}`);
});

/* ── Same-area-only is not presented as exact distance ──────────────────── */

Given("my preference is {string}", async function (this: DbWorld, preference: string) {
  assert.equal(preference, "same area only", `this step knows only "same area only", not "${preference}"`);
  await iAm(this, "learner");
  await optedIn(this, "me", { areaLabel: MY_AREA, radiusKm: 5 });
});

When("another learner is in the same city but a different coarse area", async function (this: DbWorld) {
  // They would take anyone in the city — so only MY preference can exclude them.
  await optedIn(this, "other", { areaLabel: OTHER_AREA, radiusKm: 50 });
});

Then("they are not returned as candidates", async function (this: DbWorld) {
  const rows = await candidatesOf(this, "me");
  assert.equal(rowFor(rows, "other", this), undefined, "a learner in a different area is returned under same-area-only");
  // The control: someone in MY area, otherwise identical, IS returned — so the
  // absence above is the area rule and not an empty or unreadable list.
  await optedIn(this, "neighbour", { areaLabel: MY_AREA, radiusKm: 50 });
  const control = await candidatesOf(this, "me");
  assert.ok(rowFor(control, "neighbour", this), "control failed: a same-area learner is not returned either");
  assert.equal(rowFor(control, "other", this), undefined, "a learner in a different area is returned under same-area-only");
});

Then("no kilometre distance is calculated or shown", async function (this: DbWorld) {
  // Shown: the rows — a same-area neighbour guarantees there is one.
  if (!spec(this).people.has("neighbour")) await optedIn(this, "neighbour", { areaLabel: MY_AREA, radiusKm: 50 });
  const rows = await candidatesOf(this, "me");
  assert.ok(rows.length > 0, "nothing was returned — there is nothing to judge");
  for (const row of rows) {
    for (const [column, value] of Object.entries(row)) {
      assert.ok(!/km|kilomet|metre|meter|distance_m|miles/i.test(column), `a candidate carries a "${column}" column`);
      assert.ok(!/\d\s*(km|kilomet|metre|meter|mi\b)/i.test(JSON.stringify(value ?? "")), `"${column}" shows a distance: ${String(value)}`);
    }
    assert.ok(["same area", "same city"].includes(String(row.distance_band)), `the location reads "${String(row.distance_band)}"`);
  }
  // Calculated: there is nothing to calculate FROM — no coordinate is stored …
  const cols = await askAsService(
    `select column_name from information_schema.columns
      where table_schema = 'public' and table_name = 'learning_circle_profiles'`,
  );
  assert.ok(cols.length > 0, "could not read the profile table's columns");
  const coordinate = cols.map((c) => String(c.column_name)).filter((c) => /lat|lng|lon|coord|geo|point|location|postcode|pin/i.test(c));
  assert.deepEqual(coordinate, [], `the profile stores coordinates: ${coordinate.join(", ")}`);
  // … and neither the eligibility rule nor the list calls a distance function.
  const defs = await askAsService(
    `select p.proname, pg_get_functiondef(p.oid) as def from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname in ('circle_candidate_eligible', 'list_learning_circle_candidates')`,
  );
  assert.equal(defs.length, 2, "could not read the candidate functions");
  for (const d of defs) {
    assert.ok(
      !/earth_distance|ll_to_earth|st_distance|st_dwithin|haversine|<@>|\bacos\s*\(|\bsin\s*\(|\bradians\s*\(/i.test(String(d.def)),
      `${String(d.proname)} calculates a distance`,
    );
  }
});

/* ── Opting out withdraws active visibility ─────────────────────────────── */

Given("two learners have a mutual match", async function (this: DbWorld) {
  // Two pairs, so "either learner" is both of them: in the first pair the
  // first to choose opts out, in the second the one who completed the match.
  await mutualMatch(this, "A", "B");
  await mutualMatch(this, "C", "D");
});

When("either learner disables their learning-circle profile", async function (this: DbWorld) {
  const [[a], [, d]] = lc(this).pairs as [[string, string], [string, string]];
  for (const who of [a, d]) {
    await saveProfile(this, who, { enabled: false });
    assertSucceeded(this);
  }
});

Then("the match is no longer returned to either learner", async function (this: DbWorld) {
  for (const [a, b] of lc(this).pairs) {
    assert.equal(rowFor(await matchesOf(this, a), b, this), undefined, `${a} is still shown the match with ${b}`);
    assert.equal(rowFor(await matchesOf(this, b), a, this), undefined, `${b} is still shown the match with ${a}`);
  }
});
