/**
 * Steps for the discovery-and-release features, on either target:
 *
 *   v15-terminology-and-relevance.feature   runtime terminology (098/099)
 *   vocational-learning.feature              the vocational release switch
 *   (and the database halves of the other discovery features — see the
 *   ledger, reports/spec-coverage/discovery.tsv, for which are cited instead)
 *
 * The doors are the ones the app uses, called the way it calls them:
 *
 *   read the nouns       `effective_runtime_terminology(p_role)` as the person,
 *                        with p_role = their active role — exactly
 *                        `config.runtimeTerminology(identity.activeRole)`
 *                        (src/lib/db/repositories/config.ts:80), which
 *                        `getConfig()` serves to every page (flags.ts:43)
 *   save the nouns       `admin_update_runtime_terminology(values, reason)` as a
 *                        platform-scoped admin — PATCH /api/admin/terminology
 *                        → config.updateRuntimeTerminology (config.ts:94)
 *   per-user override    `admin_set_flag_user_overrides(key, ids, 'set_on', reason)`
 *   master switch        `admin_set_flag_rollout(key, 'none', reason)` — the
 *                        kill switch (125), what the flag console calls
 *
 * ⚠️  ON PGLITE EVERY STATEMENT COMMITS. A saved vocabulary and an admin's
 *     rollout change would leak into later scenarios, so both are snapshotted
 *     and restored in `After` (spec-helpers' `restores`). On QA the
 *     scenario's rollback undoes them.
 */
import { Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { askAsAnon, askAsService, askAsUser, becomeUser, target, type DbWorld } from "./dbWorld";
import {
  actAs, assertSucceeded, flagOn, freshPerson, giveSeat, makeClass, personNamed, personOrNew, setFlag, spec,
} from "./spec-helpers";

/* ── Scenario state this file keeps ─────────────────────────────────────── */

interface DiscoveryState {
  /** The last vocabulary a person was served, by person key. */
  served: Map<string, Record<string, string>>;
  /** The values an admin is about to save (scenario 6). */
  pendingTerms?: Record<string, string>;
  /** Whether this scenario already saved a custom vocabulary. */
  customSaved: boolean;
}

const states = new WeakMap<DbWorld, DiscoveryState>();
function ds(world: DbWorld): DiscoveryState {
  let s = states.get(world);
  if (!s) { s = { served: new Map(), customSaved: false }; states.set(world, s); }
  return s;
}

/* ══ Runtime terminology (098/099) ═══════════════════════════════════════ */

const TERMINOLOGY_FLAG = "enableRuntimeTerminology";

/**
 * The canonical nouns: the `defaults` list inside `effective_runtime_terminology`
 * (099:24-32), which is also what src/config/terminology.ts falls back to.
 * "Canonical" is what a person must see whenever the flag resolves off.
 */
const CANONICAL: Readonly<Record<string, string>> = {
  partner: "Learning Partner", partners: "Learning Partners",
  advisor: "Industry Advisor", advisors: "Industry Advisors",
  learner: "Learner", learners: "Learners",
  session: "Session", sessions: "Sessions", class: "Class", classes: "Classes",
  campaign: "Learning request", campaigns: "Learning requests", pool: "Learning pool", pools: "Learning pools",
  workshop: "Hands-on Workshop", workshops: "Hands-on Workshops",
  webinar: "Webinar", webinars: "Webinars",
};

/**
 * A vocabulary in which every noun the scenarios name differs from the
 * canonical one — so "configured is shown" and "canonical is shown" can never
 * both be true of the same answer.
 */
const CUSTOM: Readonly<Record<string, string>> = {
  partner: "Coach", partners: "Coaches",
  learner: "Student", learners: "Students",
  session: "Meetup", sessions: "Meetups", class: "Lesson", classes: "Lessons",
  campaign: "Study request", campaigns: "Study requests", pool: "Study group", pools: "Study groups",
};

async function storedTerminology(): Promise<Record<string, string>> {
  const rows = await askAsService(`select key, value from public.runtime_terminology order by key`);
  return Object.fromEntries(rows.map((r) => [String(r.key), String(r.value)]));
}

/** A platform-scoped admin, made once per scenario. */
async function terminologyAdmin(world: DbWorld): Promise<string> {
  await personOrNew(world, "terminology admin", "admin", { name: "Terminology Admin" });
  return "terminology admin";
}

/**
 * On PGlite, put the vocabulary back as it was after the scenario: the save
 * commits there, and a scenario expecting the seeded words would otherwise
 * read this one's.
 */
async function restoreTerminologyAfter(world: DbWorld): Promise<void> {
  if (target().name !== "pglite") return;
  const before = await storedTerminology();
  spec(world).restores.push(async () => {
    for (const [key, value] of Object.entries(before)) {
      await askAsService(`update public.runtime_terminology set value = $2 where key = $1`, [key, value]);
    }
  });
}

/** Save `values` as the admin, through the admin door. Asserts it worked: arrangement. */
async function saveTerminology(world: DbWorld, values: Record<string, string>, reason: string): Promise<void> {
  await restoreTerminologyAfter(world);
  const admin = await terminologyAdmin(world);
  await actAs(world, admin);
  await world.attempt(() => askAsUser(
    `select public.admin_update_runtime_terminology($1::jsonb, $2) as r`, [JSON.stringify(values), reason],
  ));
  assertSucceeded(world);
}

async function ensureCustomTerminology(world: DbWorld): Promise<void> {
  if (ds(world).customSaved) return;
  await saveTerminology(world, { ...CUSTOM }, "spec: try the coaching vocabulary");
  ds(world).customSaved = true;
}

/** What the app serves `who` as their nouns, asked as them. */
async function openTheProduct(world: DbWorld, who: string, role: "learner" | "mentor"): Promise<Record<string, string>> {
  await actAs(world, who);
  const rows = await askAsUser(`select key, value from public.effective_runtime_terminology($1)`, [role]);
  const served = Object.fromEntries(rows.map((r) => [String(r.key), String(r.value)]));
  ds(world).served.set(who.toLowerCase(), served);
  return served;
}

function servedTo(world: DbWorld, who: string): Record<string, string> {
  const served = ds(world).served.get(who.toLowerCase());
  assert.ok(served, `nobody served "${who}" any terminology in this scenario — a When step must open the product first`);
  return served;
}

function assertCanonical(served: Record<string, string>, who: string): void {
  for (const [key, word] of Object.entries(CANONICAL)) {
    assert.equal(served[key], word, `${who} was shown "${served[key]}" for "${key}", not the canonical "${word}"`);
  }
}

/** Every key is what the table holds, and the custom words (which differ from canonical) are among them. */
async function assertConfigured(served: Record<string, string>, who: string, keys = Object.keys(CANONICAL)): Promise<void> {
  const stored = await storedTerminology();
  for (const key of keys) {
    assert.equal(served[key], stored[key], `${who} was shown "${served[key]}" for "${key}", not the configured "${stored[key]}"`);
    if (key in CUSTOM) {
      assert.notEqual(served[key], CANONICAL[key], `"${key}" is configured as its canonical word, so this cannot tell the two apart`);
    }
  }
}

/** Force the flag on for one person, through the admin door. */
async function forceOnFor(world: DbWorld, who: string): Promise<void> {
  const p = personNamed(world, who);
  const admin = await terminologyAdmin(world);
  await actAs(world, admin);
  await world.attempt(() => askAsUser(
    `select public.admin_set_flag_user_overrides($1, $2::text[], 'set_on', $3) as r`,
    [TERMINOLOGY_FLAG, [p.id], "spec: preview the new nouns with one learner"],
  ));
  assertSucceeded(world);
}

/* ── Givens ─────────────────────────────────────────────────────────────── */

Given("custom public terminology has been saved", async function (this: DbWorld) {
  await ensureCustomTerminology(this);
});

/** Master on and every other audience on — only the learner audience is off. */
Given("enableRuntimeTerminology is off for the learner", async function (this: DbWorld) {
  await setFlag(this, TERMINOLOGY_FLAG, { rollout: "all", learner: false, mentor: true, anonymous: true });
});

Given("enableRuntimeTerminology is on for learners", async function (this: DbWorld) {
  await ensureCustomTerminology(this);
  await setFlag(this, TERMINOLOGY_FLAG, { rollout: "all", learner: true });
});

Given("enableRuntimeTerminology is off for learners", async function (this: DbWorld) {
  await setFlag(this, TERMINOLOGY_FLAG, { rollout: "all", learner: false });
});

Given("enableRuntimeTerminology is on for Learning Partners", async function (this: DbWorld) {
  await ensureCustomTerminology(this);
  await setFlag(this, TERMINOLOGY_FLAG, { rollout: "all", mentor: true });
});

/**
 * "Off master" that a named person can still be let through: `listed` (125).
 * `enabled` is derived false under it, the learner audience inherits it
 * (null), and an override is evaluated before the `listed` refusal. (`none`
 * would beat the override — that is the next scenario.)
 */
Given("the learner audience follows an off master rollout", async function (this: DbWorld) {
  await ensureCustomTerminology(this);
  await setFlag(this, TERMINOLOGY_FLAG, { rollout: "listed", learner: null });
});

Given("enableRuntimeTerminology is forced on for one learner user id", async function (this: DbWorld) {
  await freshPerson(this, "learner", "learner", { name: "Previewing Learner" });
  await forceOnFor(this, "learner");
});

/**
 * The override is in place and WORKING before the master goes off — otherwise
 * "the master wins" could pass merely because the override never applied.
 */
Given("enableRuntimeTerminology is forced on for one learner", async function (this: DbWorld) {
  await ensureCustomTerminology(this);
  await setFlag(this, TERMINOLOGY_FLAG, { rollout: "listed", learner: null });
  await freshPerson(this, "learner", "learner", { name: "Previewing Learner" });
  await forceOnFor(this, "learner");
  await assertConfigured(await openTheProduct(this, "learner", "learner"), "the overridden learner, before the master switch moved");
});

Given("a platform administrator changes the public word for Learning Partner", async function (this: DbWorld) {
  await terminologyAdmin(this);
  ds(this).pendingTerms = { partner: "Coach", partners: "Coaches" };
});

/* ── Whens ──────────────────────────────────────────────────────────────── */

When("the learner opens the product", async function (this: DbWorld) {
  await personOrNew(this, "learner", "learner", { name: "Ordinary Learner" });
  await openTheProduct(this, "learner", "learner");
});

When("that learner opens the product", async function (this: DbWorld) {
  await openTheProduct(this, "learner", "learner");
});

When("a Learning Partner opens the product", async function (this: DbWorld) {
  await personOrNew(this, "partner", "partner", { name: "the Learning Partner" });
  await openTheProduct(this, "partner", "mentor");
});

When("the master enableRuntimeTerminology switch is off", async function (this: DbWorld) {
  // Register the restore of the current row first: the admin door below
  // commits on PGlite and is not one of setFlag's own writes.
  await setFlag(this, TERMINOLOGY_FLAG, {});
  await actAs(this, await terminologyAdmin(this));
  await this.attempt(() => askAsUser(
    `select public.admin_set_flag_rollout($1, 'none', $2) as r`, [TERMINOLOGY_FLAG, "spec: emergency stop for the new nouns"],
  ));
  assertSucceeded(this);
});

When("the terminology is saved with a reason", async function (this: DbWorld) {
  const values = ds(this).pendingTerms;
  assert.ok(values, "no administrator prepared a change in this scenario");
  // As the product saves it: PATCH /api/admin/terminology requires EVERY key
  // and forwards the whole vocabulary (route.ts:12-13), so the RPC receives
  // the 18 stored words with the change applied — not just the changed ones.
  const full = { ...(await storedTerminology()), ...values };
  await saveTerminology(this, full, "Pilot institutions call their partners coaches");
});

/* ── Thens ──────────────────────────────────────────────────────────────── */

Then("canonical public terminology is shown", async function (this: DbWorld) {
  assertCanonical(servedTo(this, "learner"), "the learner");
});

Then("the configured learner, session, class, campaign and pool nouns are shown", async function (this: DbWorld) {
  await assertConfigured(servedTo(this, "learner"), "the learner", [
    "learner", "learners", "session", "sessions", "class", "classes", "campaign", "campaigns", "pool", "pools",
  ]);
});

Then("configured public terminology is shown for that Learning Partner", async function (this: DbWorld) {
  await assertConfigured(servedTo(this, "partner"), "the Learning Partner");
});

Then("configured public terminology is shown only to that learner", async function (this: DbWorld) {
  await assertConfigured(servedTo(this, "learner"), "the overridden learner");
  await freshPerson(this, "another learner", "learner", { name: "Another Learner" });
  assertCanonical(await openTheProduct(this, "another learner", "learner"), "a learner without the override");
});

/** After the kill switch, re-read as the overridden learner: the earlier answer was the arrangement's. */
Then("canonical terminology is shown", async function (this: DbWorld) {
  assertCanonical(await openTheProduct(this, "learner", "learner"), "the overridden learner, after the master switch went off");
});

Then("an audit event records the changed keys", async function (this: DbWorld) {
  const admin = personNamed(this, "terminology admin");
  const rows = await askAsService(
    `select reason, metadata from public.audit_log
      where actor_id = $1 and action = 'terminology.updated' and entity_type = 'runtime_terminology'
      order by created_at desc limit 1`,
    [admin.id],
  );
  assert.equal(rows.length, 1, "saving the terminology wrote no terminology.updated audit row for the administrator");
  const meta = (typeof rows[0]!.metadata === "string" ? JSON.parse(rows[0]!.metadata) : rows[0]!.metadata) as {
    keys?: Record<string, string>;
  };
  const keys = Object.keys(meta.keys ?? {}).sort();
  assert.deepEqual(keys, Object.keys(ds(this).pendingTerms ?? {}).sort(), `the audit row names ${JSON.stringify(keys)}`);
  assert.ok(String(rows[0]!.reason ?? "").trim().length > 0, "the audit row carries no reason");
});

/**
 * The stable identifier is the ROLE, not the word: a Learning Partner is still
 * a `mentor` membership, and the new word is not a role the database accepts.
 */
Then("the database role remains mentor", async function (this: DbWorld) {
  const partner = await freshPerson(this, "renamed partner", "partner", { name: "A Partner After The Rename" });
  const roles = await askAsService(
    `select role from public.role_memberships where user_id = $1 and status = 'active' order by role`, [partner.id],
  );
  assert.deepEqual(roles.map((r) => String(r.role)), ["learner", "mentor"], "a Learning Partner's membership is not the `mentor` role");
  const word = (ds(this).pendingTerms?.partner ?? "Coach").toLowerCase();
  await this.attempt(() => askAsService(
    `insert into public.role_memberships (user_id, role, status) values ($1, $2, 'active')`, [partner.id, word],
  ));
  assert.notEqual(this.lastError, null, `the database accepted "${word}" as a role — the public word leaked into the identifier`);
});

/**
 * API paths are files, not rows, so no saved word can move one. What CAN go
 * wrong is a route renamed to follow the vocabulary; the accepted route
 * manifest (docs/route-manifest.json, enforced by `verify:routes`) still names
 * the `mentor` API paths, every one of them exists on disk, and none is named
 * for the public word.
 */
Then("existing API paths remain unchanged", function (this: DbWorld) {
  const root = process.cwd();
  const manifest = JSON.parse(readFileSync(join(root, "docs/route-manifest.json"), "utf8")) as Record<string, unknown>;
  const routes = Object.values(manifest).filter(Array.isArray).flat().map(String);
  const mentorApi = routes.filter((r) => r.startsWith("/api/mentor/"));
  assert.ok(mentorApi.length > 0, "the route manifest names no /api/mentor/ path");
  for (const r of mentorApi) {
    const dir = join(root, "src/app", ...r.split("/").filter(Boolean));
    assert.ok(existsSync(join(dir, "route.ts")), `${r} is in the manifest but ${dir}/route.ts does not exist`);
  }
  const word = (ds(this).pendingTerms?.partner ?? "Coach").toLowerCase();
  const renamed = routes.filter((r) => r.toLowerCase().split("/").includes(word));
  assert.deepEqual(renamed, [], `routes are named for the public word "${word}"`);
});

/* ══ Vocational tracks (067) ═════════════════════════════════════════════ */

const VOCATIONAL_FLAG = "enableVocationalLearning";
const VOCATIONAL = ["solar_technician", "industrial_fitter", "field_service", "gig_worker_readiness"] as const;

/** What discovery offers: `config.listVerticals(false)` (config.ts:131), as the caller, under RLS. */
async function discoverableVerticals(world: DbWorld, who: string | null): Promise<string[]> {
  if (who) await actAs(world, who); else await becomeUser(null);
  const sql = `select key from public.verticals where enabled = true order by sort_order`;
  await world.attempt(() => (who ? askAsUser(sql) : askAsAnon(sql)));
  assertSucceeded(world);
  const keys = world.lastRows.map((r) => String(r.key));
  assert.ok(keys.length > 0, "discovery offered no verticals at all, so an absence proves nothing");
  return keys;
}

/** On PGlite, put the four tracks' switches back after the scenario. */
async function restoreVerticalsAfter(world: DbWorld): Promise<void> {
  if (target().name !== "pglite") return;
  const rows = await askAsService(`select key, enabled from public.verticals where key = any($1::text[])`, [[...VOCATIONAL]]);
  spec(world).restores.push(async () => {
    for (const r of rows) await askAsService(`update public.verticals set enabled = $2 where key = $1`, [r.key, r.enabled]);
  });
}

/** `sessionsRepo.create` (sessions.ts:503): a direct insert of the partner's own class, as them. */
async function submitClassAs(world: DbWorld, who: string, vertical: string): Promise<void> {
  const p = await actAs(world, who);
  await world.attempt(() => askAsUser(
    `insert into public.sessions
       (id, campaign_id, mentor_id, title, vertical_key, description, price_paise, scheduled_at,
        duration_minutes, timezone, floor_learners, capacity, status)
     values (gen_random_uuid(), null, $1, 'Rooftop solar installation readiness', $2, null, 0,
             now() + interval '5 days', 60, 'Asia/Kolkata', 1, 10, 'scheduled')
     returning id`,
    [p.id, vertical],
  ));
}

Then("solar technician, industrial fitter, field service and gig-worker tracks are absent from discovery", async function (this: DbWorld) {
  await personOrNew(this, "learner", "learner", { name: "Curious Learner" });
  for (const who of ["learner", null]) {
    const offered = await discoverableVerticals(this, who);
    const leaked = offered.filter((k) => (VOCATIONAL as readonly string[]).includes(k));
    assert.deepEqual(leaked, [], `with the switch off, discovery offers ${leaked.join(", ")} to ${who ?? "a signed-out visitor"}`);
  }
});

/** The console's flag control is the rollout door (FlagsConsole.tsx onSetRollout → admin_set_flag_rollout). */
When("an administrator enables the flag", async function (this: DbWorld) {
  await setFlag(this, VOCATIONAL_FLAG, {}); // registers the PGlite restore of the row as it is now
  await setFlag(this, VOCATIONAL_FLAG, { learner: null, mentor: null, anonymous: null });
  const admin = await personOrNew(this, "release admin", "admin", { name: "Release Admin" });
  await actAs(this, admin.key);
  await this.attempt(() => askAsUser(
    `select public.admin_set_flag_rollout($1, 'all', $2) as r`, [VOCATIONAL_FLAG, "spec: open the vocational pilot"],
  ));
  assertSucceeded(this);
});

/**
 * "May be enabled": with the release switch on, operations can turn a track
 * on at runtime (the console's vertical toggle, `admin_set_flag('vertical', …)`)
 * and it is then both discoverable and publishable — no deployment involved.
 */
Then("those tracks may be enabled without a code deployment", async function (this: DbWorld) {
  await restoreVerticalsAfter(this);
  await actAs(this, "release admin");
  await this.attempt(() => askAsUser(
    `select public.admin_set_flag('vertical', 'solar_technician', true, 'spec: first vocational track') as r`,
  ));
  assertSucceeded(this);
  await personOrNew(this, "learner", "learner", { name: "Curious Learner" });
  const offered = await discoverableVerticals(this, "learner");
  assert.ok(offered.includes("solar_technician"), `the enabled track is not discoverable: ${offered.join(", ")}`);
  await freshPerson(this, "solar partner", "partner", { name: "Solar Partner", domain: "solar_technician" });
  await submitClassAs(this, "solar partner", "solar_technician");
  assertSucceeded(this);
});

When("a Learning Partner submits a class in a vocational vertical directly", async function (this: DbWorld) {
  // Verified in the track, so the only thing standing in the way is the switch.
  await freshPerson(this, "solar partner", "partner", { name: "Solar Partner", domain: "solar_technician" });
  await submitClassAs(this, "solar partner", "solar_technician");
});

/* ══ Skill endorsements (077) ════════════════════════════════════════════ */

/**
 * `endorse_mentor_skill` (077:252) is the endorsement door. The arrangement
 * makes every OTHER check pass — the flag on, a verified partner, an active
 * topic — so the only thing left to refuse is attendance: the learner held a
 * seat in the partner's completed class and never attended it.
 */
Given("a learner did not attend a completed class", async function (this: DbWorld) {
  await flagOn(this, "enableMentorSkillEndorsements");
  const cls = await makeClass(this, { pricePaise: 0 });
  await freshPerson(this, "learner", "learner", { name: "Absent Learner" });
  await giveSeat(this, "learner", cls);
  // The class ran: scheduled → live → completed, the only path 015's
  // transition trigger allows to `completed`.
  await askAsService(`update public.sessions set status = 'live' where id = $1`, [cls]);
  await askAsService(
    `update public.sessions set status = 'completed', completed_at = now() where id = $1`, [cls],
  );
  const [seat] = await askAsService(
    `select attended from public.session_participants where session_id = $1 and user_id = $2`,
    [cls, personNamed(this, "learner").id],
  );
  assert.equal(seat?.attended, false, "arrangement: the learner's seat should be marked as not attended");
});

When("they try to endorse that Learning Partner for the class skill", async function (this: DbWorld) {
  // The class's skill: an active topic (026). Created if the target has none.
  const [topic] = await askAsService(
    `insert into public.topics (slug, label) values ('spec-polity-answer-writing', 'Polity answer writing')
     on conflict (slug) do update set status = 'active', merged_into = null returning slug`,
  );
  assert.ok(topic, "arrangement: no active topic exists to endorse");
  await actAs(this, "learner");
  await this.attempt(() => askAsUser(
    `select public.endorse_mentor_skill($1, $2, null, true) as id`, [personNamed(this, "partner").id, topic.slug],
  ));
});