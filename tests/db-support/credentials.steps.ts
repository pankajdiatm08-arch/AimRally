/**
 * Steps for the credential, topic, profile-link, public-profile and
 * verification features, on either target:
 *
 *   tests/features/credentials-and-topics.feature   (026, 032, 113, 129, 145, 260)
 *   tests/features/profile-links.feature            (012, 115)
 *   tests/features/mentor-profile.feature           (012, 128)
 *   tests/features/verification.feature             (005, 011, 026)
 *
 * The doors are the ones the app uses, called the way it calls them:
 *
 *   publish a class       a direct insert as `authenticated` — `sessionsRepo.create`
 *                         (sessions.ts:503), checked by 260's trigger and 014's policy
 *   submit verification   a direct insert of my own `pending` row
 *                         (verification.ts:124) + `request_mentor_role` (service.ts:101)
 *   review verification   `admin_review_verification` (011:134)
 *   topics                `set_my_topics` / `upsert_topic` (026), `block_topic` (032,
 *                         the route's door) and `admin_block_topic` (026, the old one)
 *   add a profile link    `validateProfileLink` (pure, links.ts) and then a direct
 *                         insert as `authenticated` (mentors.ts:200) — the route's order
 *   change a link         a direct update of url/hostname ONLY, so the reset is
 *                         proven to be the trigger's (012:107), not the caller's
 *   review a link         `admin_review_profile_link` (012:251)
 *   public profile        `get_public_mentor` (128:105), as a signed-out visitor
 */
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { askAsAnon, askAsService, askAsUser, becomeUser, type DbWorld, type Rows } from "./dbWorld";
import {
  ALL_SCOPES, actAs, actAsMe, assertRefused, assertSucceeded, attemptAll, flagOn, freshPerson, iAm, makeClass, me,
  personNamed, spec,
} from "./spec-helpers";
import { validateProfileLink } from "../../src/lib/mentors/links";

/* ── Scenario state ─────────────────────────────────────────────────────── */

interface CredState {
  /** Per-scenario token, so a topic this scenario types is its own. */
  token: string;
  submissionId?: string;
  linkId?: string;
  linkUrl?: string;
  topicSlug?: string;
  topicLabel?: string;
  /** Titles as first written, for "survive unchanged". */
  titles: Map<string, string>;
  reads: { label: string; rows: Rows; error: string | null }[];
  payload?: Record<string, unknown> | null;
}

const states = new WeakMap<DbWorld, CredState>();
function cs(world: DbWorld): CredState {
  let s = states.get(world);
  if (!s) {
    s = { token: `q${randomUUID().replace(/-/g, "").slice(0, 7)}`, titles: new Map(), reads: [] };
    states.set(world, s);
  }
  return s;
}

/** `json` comes back parsed from one driver and as text from another. */
function json(value: unknown): Record<string, unknown> | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return JSON.parse(value) as Record<string, unknown>;
  return value as Record<string, unknown>;
}

/** The slug 026's `topic_slug` makes (ASCII). */
function slugOf(label: string): string {
  return label.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/-{2,}/g, "-").replace(/^-+|-+$/g, "");
}

/* ── Doors ──────────────────────────────────────────────────────────────── */

/** `sessionsRepo.create` (sessions.ts:503): my own class, as `authenticated`. */
async function publish(world: DbWorld, vertical: string): Promise<void> {
  const p = await actAsMe(world);
  await world.attempt(() => askAsUser(
    `insert into public.sessions
       (id, mentor_id, title, vertical_key, price_paise, scheduled_at, duration_minutes,
        timezone, floor_learners, capacity, status)
     values ($1, $2, $3, $4, 49900, now() + interval '3 days', 60, 'Asia/Kolkata', 1, 10, 'scheduled')
     returning id`,
    [randomUUID(), p.id, `Spec class in ${vertical}`, vertical],
  ));
}

/**
 * `submitVerification` (service.ts:66-106): my own pending row, then the
 * pending mentor membership. ROLE_ALREADY_REQUESTED is swallowed there too.
 */
async function submit(
  world: DbWorld, who: string, vertical: string, title: string, service = "selected_not_joined",
): Promise<string> {
  await flagOn(world, "enableMentorRoleSelfRequest");
  const p = await actAs(world, who);
  // This helper models the application *after* its dedicated phone-OTP
  // journey. 298 makes that precondition true in the same shared role
  // authority that the real service reaches; the OTP mechanics have their
  // own focused feature coverage.
  await askAsService(`update public.profiles set phone_verified = true where id = $1`, [p.id]);
  const id = randomUUID();
  await world.attempt(() => askAsUser(
    `insert into public.verification_submissions
       (id, user_id, claimed_title, exam, stage, vertical_key, service_status, status)
     values ($1, $2, $3, $4, 'Mains', $5, $6, 'pending') returning id`,
    [id, p.id, title, vertical.toUpperCase(), vertical, service],
  ));
  assertSucceeded(world);
  await world.attempt(() => askAsUser(`select public.request_mentor_role() as r`));
  if (world.lastError && !/^ROLE_ALREADY_REQUESTED/.test(world.lastError)) assertSucceeded(world);
  world.lastError = null;
  world.lastErrorCode = null;
  cs(world).submissionId = id;
  return id;
}

/** `admin_review_verification` as `admin` (a fresh staff admin unless named). */
async function review(world: DbWorld, decision: "approve" | "reject", note: string, ack = false, admin = "admin"): Promise<void> {
  const sub = cs(world).submissionId;
  assert.ok(sub, "no submission in this scenario");
  if (!spec(world).people.has(admin.toLowerCase())) await freshPerson(world, admin, "admin");
  await actAs(world, admin);
  await world.attempt(() => askAsUser(
    `select public.admin_review_verification($1, $2, $3, $4) as r`, [sub, decision, note, ack],
  ));
}

async function submissionRow(world: DbWorld): Promise<Record<string, unknown>> {
  const [row] = await askAsService(
    `select status, conduct_acknowledged_by, conduct_acknowledged_at, reviewer_id
       from public.verification_submissions where id = $1`,
    [cs(world).submissionId],
  );
  assert.ok(row, "the submission does not exist");
  return row;
}

/** The route's order (route.ts:36-40): validate (pure), then insert as me. */
async function addLink(world: DbWorld, url: string): Promise<void> {
  const check = validateProfileLink(url);
  if (!check.ok) {
    world.lastRows = [];
    world.lastError = `${check.code}: ${check.message}`;
    world.lastErrorCode = null;
    return;
  }
  const p = await actAsMe(world);
  const id = randomUUID();
  await world.attempt(() => askAsUser(
    `insert into public.mentor_profile_links (id, user_id, platform, url, hostname, status)
     values ($1, $2, $3, $4, $5, 'pending_review') returning id`,
    [id, p.id, check.platform, check.url, check.hostname],
  ));
  if (!world.lastError) {
    cs(world).linkId = id;
    cs(world).linkUrl = check.url;
  }
}

/** A GitHub profile URL the allowlist accepts (letters, digits and hyphens only). */
const githubUrl = (world: DbWorld, n: number | string) =>
  `https://github.com/spec${me(world).id.replace(/-/g, "").slice(0, 10)}-${n}`;

async function linkRow(world: DbWorld): Promise<Record<string, unknown>> {
  const [row] = await askAsService(
    `select status, url, reviewer_id, reviewer_note, reviewed_at from public.mentor_profile_links where id = $1`,
    [cs(world).linkId],
  );
  assert.ok(row, "the link does not exist");
  return row;
}

/** `get_public_mentor` signed out, the way the public page reads it. Asserts the read worked. */
async function publicProfile(world: DbWorld, who: string): Promise<Record<string, unknown> | null> {
  await becomeUser(null);
  await world.attempt(() => askAsAnon(`select public.get_public_mentor($1) as p`, [personNamed(world, who).id]));
  assertSucceeded(world);
  return json(world.lastRows[0]?.p);
}

/* ═══ credentials-and-topics.feature ═══════════════════════════════════════ */

Given("I am verified in {string} only", async function (this: DbWorld, domain: string) {
  await iAm(this, "partner", { domain });
});

When("I publish a session in {string}", async function (this: DbWorld, vertical: string) {
  await publish(this, vertical);
});

Given("I am a learner only", async function (this: DbWorld) {
  await iAm(this, "learner");
});

When("I attempt to publish in {string}", async function (this: DbWorld, vertical: string) {
  await publish(this, vertical);
});

Given("I hold verified credentials in {string} and {string}", async function (this: DbWorld, a: string, b: string) {
  const p = await iAm(this, "partner", { domain: a });
  const second = `${b.toUpperCase()} 2025 Qualifier`;
  await askAsService(
    `insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class)
     values ($1, $2, $3, 'document')`,
    [p.id, b, second],
  );
  const rows = await askAsService(
    `select domain, verified_title from public.mentor_credentials where user_id = $1`, [p.id],
  );
  for (const r of rows) cs(this).titles.set(String(r.domain), String(r.verified_title));
  const [mp] = await askAsService(`select verified_title from public.mentor_profiles where user_id = $1`, [p.id]);
  cs(this).titles.set("mentor_profiles", String(mp?.verified_title));
  assert.equal(cs(this).titles.size, 3, `arrangement: expected two credentials and a profile title, got ${JSON.stringify([...cs(this).titles])}`);
});

When("an admin re-approves the cuet one with a different title", async function (this: DbWorld) {
  await submit(this, "me", "cuet", "CUET 2025 Topper");
  await review(this, "approve", "re-approval with a different wording");
  assertSucceeded(this);
});

Then("both original titles survive unchanged", async function (this: DbWorld) {
  const rows = await askAsService(
    `select domain, verified_title from public.mentor_credentials where user_id = $1`, [me(this).id],
  );
  const now = new Map(rows.map((r) => [String(r.domain), String(r.verified_title)]));
  for (const domain of ["bpsc", "cuet"]) {
    assert.equal(now.get(domain), cs(this).titles.get(domain), `the ${domain} credential's title changed`);
  }
  const [mp] = await askAsService(`select verified_title from public.mentor_profiles where user_id = $1`, [me(this).id]);
  assert.equal(String(mp?.verified_title), cs(this).titles.get("mentor_profiles"), "the profile's verified title changed");
});

/** My own pending row, as `verification.submit` writes it — refusals kept, not thrown. */
async function tryToApply(world: DbWorld, vertical: string): Promise<void> {
  const p = await actAsMe(world);
  await world.attempt(() => askAsUser(
    `insert into public.verification_submissions
       (id, user_id, claimed_title, exam, stage, vertical_key, service_status, status)
     values ($1, $2, $3, $4, 'Mains', $5, 'selected_not_joined', 'pending') returning id`,
    [randomUUID(), p.id, `${vertical.toUpperCase()} 2025 Qualifier`, vertical.toUpperCase(), vertical],
  ));
}

Given("I have an open application in {string}", async function (this: DbWorld, vertical: string) {
  await iAm(this, "learner");
  await submit(this, "me", vertical, `${vertical.toUpperCase()} 2025 Qualifier`);
});

When("I apply again in {string}", async function (this: DbWorld, vertical: string) {
  await tryToApply(this, vertical);
});

Then("an application in {string} is allowed", async function (this: DbWorld, vertical: string) {
  await tryToApply(this, vertical);
  assertSucceeded(this);
});

Given("I hold an active mentor role and no credentials at all", async function (this: DbWorld) {
  const p = await iAm(this, "learner");
  await askAsService(
    `with membership as (
       insert into public.role_memberships (user_id, role, status, onboarded_at)
       values ($1, 'mentor', 'active', now()) returning 1
     )
     insert into public.mentor_profiles (user_id) values ($1)`,
    [p.id],
  );
  const creds = await askAsService(`select 1 from public.mentor_credentials where user_id = $1`, [p.id]);
  assert.equal(creds.length, 0, "arrangement: I should hold no credentials");
});

/* ── Topics ─────────────────────────────────────────────────────────────── */

Given("a learner has saved {string}", async function (this: DbWorld, label: string) {
  await freshPerson(this, "the learner", "learner");
  await actAs(this, "the learner");
  await this.attempt(() => askAsUser(`select public.set_my_topics('learner', $1::text[]) as r`, [[label]]));
  assertSucceeded(this);
  cs(this).topicSlug = slugOf(label);
});

When("anyone else reads their topics", async function (this: DbWorld) {
  const subject = personNamed(this, "the learner").id;
  const sql = `select topic_slug from public.learner_topics where user_id = $1`;
  await freshPerson(this, "someone else", "learner");
  await actAs(this, "someone else");
  await this.attempt(() => askAsUser(sql, [subject]));
  cs(this).reads.push({ label: "another learner", rows: this.lastRows, error: this.lastError });
  await becomeUser(null);
  await this.attempt(() => askAsAnon(sql, [subject]));
  cs(this).reads.push({ label: "a signed-out visitor", rows: this.lastRows, error: this.lastError });
});

Then("they are not returned", async function (this: DbWorld) {
  // The row exists: an empty read below is RLS, not an absence.
  const own = await askAsService(
    `select 1 from public.learner_topics where user_id = $1 and topic_slug = $2`,
    [personNamed(this, "the learner").id, cs(this).topicSlug],
  );
  assert.equal(own.length, 1, "arrangement: the learner's topic was never saved");
  for (const r of cs(this).reads) {
    // A permission error would also return nothing; that would be a false green.
    assert.equal(r.error, null, `${r.label}'s read was refused outright, not filtered: ${r.error}`);
    assert.equal(r.rows.length, 0, `${r.label} can read the learner's topics: ${JSON.stringify(r.rows)}`);
  }
});

Given("an admin blocked a topic", async function (this: DbWorld) {
  const label = `banned wording ${cs(this).token}`;
  await freshPerson(this, "admin", "admin");
  await actAs(this, "admin");
  await this.attempt(() => askAsUser(`select public.upsert_topic($1) as slug`, [label]));
  assertSucceeded(this);
  const slug = String(this.lastRows[0]?.slug);
  // `block_topic` (032) is the door POST /api/admin/topics uses.
  await this.attempt(() => askAsUser(`select public.block_topic($1, 'abusive wording') as r`, [slug]));
  assertSucceeded(this);
  cs(this).topicLabel = label;
  cs(this).topicSlug = slug;
});

When("anyone types that wording", async function (this: DbWorld) {
  await freshPerson(this, "anyone", "learner");
  await actAs(this, "anyone");
  const label = cs(this).topicLabel!;
  await attemptAll(this, [
    { label: "upsert_topic", run: () => askAsUser(`select public.upsert_topic($1) as slug`, [label]) },
    { label: "set_my_topics", run: () => askAsUser(`select public.set_my_topics('learner', $1::text[]) as r`, [[label]]) },
  ]);
});

Given("I am an admin with only the verification scope", async function (this: DbWorld) {
  await iAm(this, "admin", { scopes: ["verification"] });
});

When("I attempt to block a topic", async function (this: DbWorld) {
  await actAsMe(this);
  const [row] = await askAsUser(`select public.upsert_topic($1) as slug`, [`some topic ${cs(this).token}`]);
  const slug = String(row?.slug);
  await attemptAll(this, [
    { label: "block_topic (032, the route's door)", run: () => askAsUser(`select public.block_topic($1, 'a reason given') as r`, [slug]) },
    { label: "admin_block_topic (026)", run: () => askAsUser(`select public.admin_block_topic($1, 'a reason given') as r`, [slug]) },
  ]);
});

/* ═══ verification.feature ═════════════════════════════════════════════════ */

Given("the vertical {string} is enabled", async function (this: DbWorld, key: string) {
  const [row] = await askAsService(`select enabled from public.verticals where key = $1`, [key]);
  assert.equal(row?.enabled, true, `the vertical ${key} is not enabled on this target`);
});

Given("I am a signed-in learner with interests {string} and {string}", async function (this: DbWorld, a: string, b: string) {
  const p = await iAm(this, "learner");
  await this.attempt(() => askAsUser(
    `insert into public.learner_interests (user_id, vertical_key) select $1, unnest($2::text[]) returning vertical_key`,
    [p.id, [a, b]],
  ));
  assertSucceeded(this);
});

Given("my learner profile records education stage {string}", async function (this: DbWorld, stage: string) {
  const p = await actAsMe(this);
  await this.attempt(() => askAsUser(
    `update public.learner_profiles set education_stage = $2 where user_id = $1 returning user_id`, [p.id, stage],
  ));
  assertSucceeded(this);
  assert.equal(this.lastRows.length, 1, "my learner profile was not updated");
});

Given("my verification submission for {string} is approved", async function (this: DbWorld, title: string) {
  await submit(this, "me", "bpsc", title);
  await review(this, "approve", "evidence matches the claim");
  assertSucceeded(this);
});

Then("my mentor profile verified title is {string}", async function (this: DbWorld, title: string) {
  const [row] = await askAsService(`select verified_title from public.mentor_profiles where user_id = $1`, [me(this).id]);
  assert.equal(row?.verified_title, title);
});

Then("my display title equals my verified title", async function (this: DbWorld) {
  const [row] = await askAsService(
    `select verified_title, display_title from public.mentor_profiles where user_id = $1`, [me(this).id],
  );
  assert.ok(row?.verified_title, "no verified title");
  assert.equal(row?.display_title, row?.verified_title);
});

When("I attempt to change my verified title to {string}", async function (this: DbWorld, title: string) {
  const p = await actAsMe(this);
  // mentor_self_update (006) lets me write my own row, so only 005's trigger stands in the way.
  await this.attempt(() => askAsUser(
    `update public.mentor_profiles set verified_title = $2, display_title = $2 where user_id = $1 returning user_id`,
    [p.id, title],
  ));
});

Then("the request is rejected", function (this: DbWorld) {
  assertRefused(this);
});

Then("my verified title is still {string}", async function (this: DbWorld, title: string) {
  const [row] = await askAsService(`select verified_title from public.mentor_profiles where user_id = $1`, [me(this).id]);
  assert.equal(row?.verified_title, title);
});

Given("a mentor submits verification with service status {string}", async function (this: DbWorld, status: string) {
  await submit(this, "me", "bpsc", "BPSC 2024 Mains Qualifier", status);
});

When("an admin opens the review queue", async function (this: DbWorld) {
  if (!spec(this).people.has("admin")) await freshPerson(this, "admin", "admin");
  await actAs(this, "admin");
  // listByStatus (verification.ts:171) is a plain read; RLS lets an admin see the queue.
  await this.attempt(() => askAsUser(
    `select id, service_status from public.verification_submissions where id = $1 and status = 'pending'`,
    [cs(this).submissionId],
  ));
  assertSucceeded(this);
});

Then("the submission shows a conduct-rule compliance warning", function (this: DbWorld) {
  const row = this.lastRows[0];
  assert.ok(row, "the admin cannot see the submission in the queue");
  // The warning is `requiresConductAcknowledgement = serviceStatus === "serving"` (service.ts:170).
  assert.equal(row.service_status, "serving");
});

When("the admin approves it without acknowledging the conduct rules", async function (this: DbWorld) {
  await review(this, "approve", "looks right", false);
});

When("the admin approves it with an explicit acknowledgement", async function (this: DbWorld) {
  await review(this, "approve", "conduct rules acknowledged", true);
  assertSucceeded(this);
});

Then("the request is rejected with reason {string}", function (this: DbWorld, code: string) {
  assertRefused(this, code);
});

Then("the submission is still {string}", async function (this: DbWorld, status: string) {
  assert.equal((await submissionRow(this)).status, status);
});

Then("the submission is {string}", async function (this: DbWorld, status: string) {
  assert.equal((await submissionRow(this)).status, status);
});

Then("the acknowledging admin is recorded against the submission", async function (this: DbWorld) {
  const row = await submissionRow(this);
  assert.equal(row.conduct_acknowledged_by, personNamed(this, "admin").id);
  assert.ok(row.conduct_acknowledged_at, "no acknowledgement time recorded");
});

Given("I am an admin who has submitted my own verification", async function (this: DbWorld) {
  // "I" already exist (the Background). Make me internal staff the way 005 demands.
  const p = me(this);
  const grantor = await freshPerson(this, "my grantor", "learner");
  await askAsService(
    `with allow as (
       insert into public.admin_email_domains (domain, note)
       values ('harness.local', 'db-world spec harness') on conflict (domain) do nothing returning 1
     )
     update public.profiles set is_internal = true where id = $1`,
    [p.id],
  );
  await askAsService(
    `with membership as (
       insert into public.role_memberships (user_id, role, status, granted_by)
       values ($1, 'admin', 'active', $2) returning 1
     )
     insert into public.admin_profiles (user_id, scopes, granted_by) values ($1, $3::text[], $2)`,
    [p.id, grantor.id, [...ALL_SCOPES]],
  );
  await submit(this, "me", "bpsc", "BPSC 2024 Mains Qualifier");
});

Given("my verification status is {string}", async function (this: DbWorld, status: string) {
  assert.equal(status, "pending", "only a pending status is arranged here");
  await submit(this, "me", "bpsc", "BPSC 2024 Mains Qualifier");
  const [m] = await askAsService(
    `select status from public.role_memberships where user_id = $1 and role = 'mentor'`, [me(this).id],
  );
  assert.equal(m?.status, "pending", "arrangement: submitting should leave the mentor role pending");
});

Given("a demand campaign is {string}", async function (this: DbWorld, status: string) {
  const originator = await freshPerson(this, "the campaign starter", "learner");
  const id = randomUUID();
  await askAsService(
    `insert into public.campaigns
       (id, originator_id, title, vertical_key, per_learner_paise, viability_paise, floor_learners, status, expires_at)
     values ($1, $2, 'Spec pool: BPSC answer writing', 'bpsc', 9900, 29700, 3, $3, now() + interval '7 days')`,
    [id, originator.id, status],
  );
  this.ids.set("campaign", id);
});

When("I attempt to accept that campaign", async function (this: DbWorld) {
  await actAsMe(this);
  // mentorAcceptCampaign → campaignsRepo.acceptAsMentor (campaigns.ts:658) → the RPC.
  await this.attempt(() => askAsUser(
    `select public.mentor_accept_campaign($1, 'An outline for the class') as r`, [this.ids.get("campaign")],
  ));
});

Then("the campaign still has no mentor", async function (this: DbWorld) {
  const [row] = await askAsService(`select mentor_id, status from public.campaigns where id = $1`, [this.ids.get("campaign")]);
  assert.equal(row?.mentor_id, null);
  assert.equal(row?.status, "open_to_mentors");
});

When("I attempt to approve my own submission", async function (this: DbWorld) {
  await review(this, "approve", "approving myself", false, "me");
});

/* ═══ profile-links.feature ════════════════════════════════════════════════ */

Given("I have a link with status {string}", async function (this: DbWorld, status: string) {
  assert.equal(status, "pending_review", "a mentor can only ever create a pending link");
  await addLink(this, githubUrl(this, "own"));
  assertSucceeded(this);
});

When("I attempt to set its status to {string} directly", async function (this: DbWorld, status: string) {
  await actAsMe(this);
  await this.attempt(() => askAsUser(
    `update public.mentor_profile_links set status = $2 where id = $1 returning id`, [cs(this).linkId, status],
  ));
});

Then("the link is still {string}", async function (this: DbWorld, status: string) {
  assert.equal((await linkRow(this)).status, status);
});

Given("I already have {int} profile links", async function (this: DbWorld, n: number) {
  const p = me(this);
  await askAsService(
    `insert into public.mentor_profile_links (user_id, platform, url, hostname, status)
     select $1, 'github', $2 || '-' || g, 'github.com', 'pending_review'
       from generate_series(1, $3::int) g`,
    [p.id, githubUrl(this, "seed"), n],
  );
});

When("I add a ninth", async function (this: DbWorld) {
  await addLink(this, githubUrl(this, "ninth"));
});

Given("my profile link was approved", async function (this: DbWorld) {
  await addLink(this, githubUrl(this, "approved"));
  assertSucceeded(this);
  await freshPerson(this, "admin", "admin");
  await actAs(this, "admin");
  await this.attempt(() => askAsUser(
    `select public.admin_review_profile_link($1, 'approve', 'a real profile') as r`, [cs(this).linkId],
  ));
  assertSucceeded(this);
  const row = await linkRow(this);
  assert.equal(row.status, "approved", "arrangement: the link should be approved");
  const before = await publicProfile(this, "me");
  const links = (before?.links ?? []) as { url: string }[];
  assert.ok(links.some((l) => l.url === cs(this).linkUrl), "arrangement: the approved link is not on the public profile");
});

When("I change it", async function (this: DbWorld) {
  await actAsMe(this);
  const next = githubUrl(this, "repointed");
  // url and hostname only: the reset below must be the trigger's own work.
  await this.attempt(() => askAsUser(
    `update public.mentor_profile_links set url = $2, hostname = 'github.com' where id = $1 returning id`,
    [cs(this).linkId, next],
  ));
  assertSucceeded(this);
  assert.equal(this.lastRows.length, 1, "the change did not touch my link");
  cs(this).linkUrl = next;
});

Then("its status becomes {string}", async function (this: DbWorld, status: string) {
  assert.equal((await linkRow(this)).status, status);
});

Then("it is hidden from my public profile until an admin approves it", async function (this: DbWorld) {
  const payload = await publicProfile(this, "me");
  assert.ok(payload, "arrangement: I am a verified mentor and should have a public profile");
  const links = (payload.links ?? []) as unknown[];
  assert.equal(links.length, 0, `the changed link is still public: ${JSON.stringify(links)}`);
});

Then("the previous reviewer decision is cleared", async function (this: DbWorld) {
  const row = await linkRow(this);
  assert.equal(row.reviewer_id, null);
  assert.equal(row.reviewer_note, null);
  assert.equal(row.reviewed_at, null);
});

When("I add the profile link {string}", async function (this: DbWorld, url: string) {
  await addLink(this, url);
});

Then("no link is created", async function (this: DbWorld) {
  const rows = await askAsService(`select url from public.mentor_profile_links where user_id = $1`, [me(this).id]);
  assert.equal(rows.length, 0, `a link was created: ${JSON.stringify(rows)}`);
});

When("I add an allowlisted profile link", async function (this: DbWorld) {
  await addLink(this, githubUrl(this, "new"));
  assertSucceeded(this);
});

Then("its status is {string}", async function (this: DbWorld, status: string) {
  assert.equal((await linkRow(this)).status, status);
});

async function myPublicLinks(world: DbWorld): Promise<string[]> {
  const payload = await publicProfile(world, "me");
  assert.ok(payload, "arrangement: I am a verified mentor and should have a public profile");
  return ((payload.links ?? []) as { url: string }[]).map((l) => l.url);
}

Then("it does not appear on my public profile", async function (this: DbWorld) {
  const urls = await myPublicLinks(this);
  assert.ok(!urls.includes(cs(this).linkUrl!), `the pending link is public: ${JSON.stringify(urls)}`);
});

/** `admin_review_profile_link` (012:251), the door POST /api/admin/profile-links uses. */
async function reviewLink(world: DbWorld, linkId: string, decision: "approve" | "reject", note: string): Promise<void> {
  if (!spec(world).people.has("admin")) await freshPerson(world, "admin", "admin");
  await actAs(world, "admin");
  await world.attempt(() => askAsUser(
    `select public.admin_review_profile_link($1, $2, $3) as r`, [linkId, decision, note],
  ));
  assertSucceeded(world);
}

When("an admin approves it", async function (this: DbWorld) {
  await reviewLink(this, cs(this).linkId!, "approve", "a real profile");
});

Then("it appears on my public profile", async function (this: DbWorld) {
  const urls = await myPublicLinks(this);
  assert.ok(urls.includes(cs(this).linkUrl!), `the approved link is not public: ${JSON.stringify(urls)}`);
});

Given("I have 8 links and one of them was rejected", async function (this: DbWorld) {
  const p = me(this);
  await askAsService(
    `insert into public.mentor_profile_links (user_id, platform, url, hostname, status)
     select $1, 'github', $2 || '-' || g, 'github.com', case when g = 1 then 'rejected' else 'pending_review' end
       from generate_series(1, 8) g`,
    [p.id, githubUrl(this, "seed")],
  );
  const [row] = await askAsService(
    `select count(*) filter (where status = 'rejected')::int as rejected, count(*)::int as total
       from public.mentor_profile_links where user_id = $1`,
    [p.id],
  );
  assert.deepEqual([Number(row?.total), Number(row?.rejected)], [8, 1], "arrangement: expected 8 links, one rejected");
});

When("I add another allowlisted link", async function (this: DbWorld) {
  await addLink(this, githubUrl(this, "another"));
});

Then("it is accepted", async function (this: DbWorld) {
  assertSucceeded(this);
  assert.equal((await linkRow(this)).status, "pending_review");
});

When("an admin approves or rejects a profile link", async function (this: DbWorld) {
  await addLink(this, githubUrl(this, "to-approve"));
  assertSucceeded(this);
  const approved = { id: cs(this).linkId!, url: cs(this).linkUrl!, note: "a real profile" };
  await actAsMe(this);
  await addLink(this, githubUrl(this, "to-reject"));
  assertSucceeded(this);
  const rejected = { id: cs(this).linkId!, url: cs(this).linkUrl!, note: "not the mentor's own profile" };
  await reviewLink(this, approved.id, "approve", approved.note);
  await reviewLink(this, rejected.id, "reject", rejected.note);
  this.ids.set("approved link", approved.id);
  this.ids.set("rejected link", rejected.id);
  cs(this).reads = [
    { label: `profile_link.approved|${approved.url}|${approved.note}`, rows: [{ id: approved.id }], error: null },
    { label: `profile_link.rejected|${rejected.url}|${rejected.note}`, rows: [{ id: rejected.id }], error: null },
  ];
});

Then("an audit row records actor, action, the URL and the reason", async function (this: DbWorld) {
  const admin = personNamed(this, "admin").id;
  for (const r of cs(this).reads) {
    const [action, url, note] = r.label.split("|");
    const rows = await askAsService(
      `select actor_id, action, reason, metadata from public.audit_log
        where entity_type = 'mentor_profile_link' and entity_id = $1`,
      [String(r.rows[0]!.id)],
    );
    assert.equal(rows.length, 1, `expected one audit row for the ${action} link, found ${rows.length}`);
    const row = rows[0]!;
    assert.equal(row.actor_id, admin, "the audit row does not name the admin");
    assert.equal(row.action, action);
    assert.equal(json(row.metadata)?.url, url, `the audit row's URL is ${JSON.stringify(row.metadata)}`);
    assert.equal(row.reason, note, "the audit row does not carry the reason");
  }
});

/* ── Topics (more) ──────────────────────────────────────────────────────── */

async function meOrNewLearner(world: DbWorld): Promise<void> {
  if (spec(world).me) await actAsMe(world); else await iAm(world, "learner");
}

When("I type {string} as a topic", async function (this: DbWorld, label: string) {
  await meOrNewLearner(this);
  const slug = slugOf(label);
  // QA's seed may already hold the word; "created" then means "exists for me now".
  const before = await askAsService(`select 1 from public.topics where slug = $1`, [slug]);
  this.ids.set("topic existed before", before.length ? "yes" : "no");
  await this.attempt(() => askAsUser(`select public.upsert_topic($1) as slug`, [label]));
  cs(this).topicSlug = slug;
  cs(this).topicLabel = label;
});

Then("it is created", async function (this: DbWorld) {
  assertSucceeded(this);
  assert.equal(this.lastRows[0]?.slug, cs(this).topicSlug);
  const [row] = await askAsService(`select status, created_by from public.topics where slug = $1`, [cs(this).topicSlug]);
  assert.ok(row, "no topic row exists");
  assert.equal(row.status, "active", "the topic is not usable straight away");
  if (this.ids.get("topic existed before") === "no") assert.equal(row.created_by, me(this).id, "the topic is not recorded as mine");
});

Then("no admin, flag or approval was involved", async function (this: DbWorld) {
  const roles = await askAsService(
    `select role from public.role_memberships where user_id = $1 and status = 'active'`, [me(this).id],
  );
  assert.deepEqual(roles.map((r) => r.role), ["learner"], "the caller was not a plain learner");
  // No review status to clear: 032 has no `pending` value, a topic is active on creation.
  const [row] = await askAsService(`select status from public.topics where slug = $1`, [cs(this).topicSlug]);
  assert.equal(row?.status, "active");
});

Then("it is immediately available to everyone else", async function (this: DbWorld) {
  await freshPerson(this, "someone else", "learner");
  await actAs(this, "someone else");
  await this.attempt(() => askAsUser(`select public.search_topics($1, 50) as r`, [cs(this).topicLabel]));
  assertSucceeded(this);
  const found = ((json(this.lastRows[0]?.r) as unknown as { slug: string }[] | null) ?? []).map((t) => t.slug);
  assert.ok(found.includes(cs(this).topicSlug!), `another learner's typeahead does not offer it: ${JSON.stringify(found)}`);
  await becomeUser(null);
  await this.attempt(() => askAsAnon(`select slug from public.topics where slug = $1`, [cs(this).topicSlug]));
  assertSucceeded(this);
  assert.equal(this.lastRows.length, 1, "a signed-out visitor cannot read the topic");
});

async function saveMyTopics(world: DbWorld, labels: string[]): Promise<void> {
  await meOrNewLearner(world);
  await world.attempt(() => askAsUser(`select public.set_my_topics('learner', $1::text[]) as r`, [labels]));
}

async function myTopicSlugs(world: DbWorld): Promise<string[]> {
  const rows = await askAsService(`select topic_slug from public.learner_topics where user_id = $1`, [me(world).id]);
  return rows.map((r) => String(r.topic_slug)).sort();
}

Given("my topics are {string} and {string}", async function (this: DbWorld, a: string, b: string) {
  await saveMyTopics(this, [a, b]);
  assertSucceeded(this);
  assert.deepEqual(await myTopicSlugs(this), [slugOf(a), slugOf(b)].sort(), "arrangement: the first list did not save");
});

When("I save {string} and {string}", async function (this: DbWorld, a: string, b: string) {
  await saveMyTopics(this, [a, b]);
});

Then("my topics are exactly {string} and {string}", async function (this: DbWorld, a: string, b: string) {
  assertSucceeded(this);
  assert.deepEqual(await myTopicSlugs(this), [slugOf(a), slugOf(b)].sort());
});

When("a learner attempts to set a session's topics", async function (this: DbWorld) {
  const cls = await makeClass(this);
  await freshPerson(this, "a learner", "learner");
  await actAs(this, "a learner");
  // PUT /api/topics with a sessionId → topicsRepo.setForSession → the RPC (026:447).
  await this.attempt(() => askAsUser(`select public.set_session_topics($1, $2::text[]) as r`, [cls, ["answer writing"]]));
});

/* ═══ mentor-profile.feature ═══════════════════════════════════════════════ */

Given("a mentor who was verified and whose mentor role is now suspended", async function (this: DbWorld) {
  const m = await freshPerson(this, "the mentor", "partner");
  assert.ok(await publicProfile(this, "the mentor"), "arrangement: a verified mentor should have a public profile");
  await askAsService(
    `update public.role_memberships set status = 'suspended', status_reason = 'spec: suspended'
      where user_id = $1 and role = 'mentor'`,
    [m.id],
  );
});

When("I request their public profile", async function (this: DbWorld) {
  cs(this).payload = await publicProfile(this, "the mentor");
});

Then("the response is 404", function (this: DbWorld) {
  // mentorsRepo.publicProfile returns null for a null payload, and the page calls notFound().
  assert.equal(cs(this).payload, null, `a public profile came back: ${JSON.stringify(cs(this).payload)}`);
});

Given("a verified mentor", async function (this: DbWorld) {
  const m = await freshPerson(this, "the mentor", "partner");
  // A phone on the profile, so "no phone number" is a real test rather than an empty one.
  await this.attempt(() => askAsService(`update public.profiles set phone = '+919812345678' where id = $1 returning id`, [m.id]));
  this.lastError = null;
  this.lastErrorCode = null;
});

When("I fetch their public profile as an anonymous visitor", async function (this: DbWorld) {
  cs(this).payload = await publicProfile(this, "the mentor");
});

Then("the payload contains their name, title, domain and statistics", function (this: DbWorld) {
  const p = cs(this).payload;
  assert.ok(p, "no public profile came back for a verified mentor");
  assert.equal(p.full_name, personNamed(this, "the mentor").name);
  assert.ok(p.verified_title, "no title");
  assert.equal(p.domain, "bpsc");
  for (const k of ["sessions_completed", "learners_taught", "rating_count", "abandonment_flags"]) {
    assert.ok(k in p, `no ${k} in the payload`);
  }
});

Then("the payload does not contain an email address", async function (this: DbWorld) {
  const text = JSON.stringify(cs(this).payload);
  const [row] = await askAsService(`select email from public.profiles where id = $1`, [personNamed(this, "the mentor").id]);
  assert.ok(row?.email, "arrangement: the mentor has an email address");
  assert.ok(!text.includes(String(row.email)), "the payload contains the mentor's email address");
  assert.ok(!/"email"\s*:/.test(text), "the payload has an email field");
  assert.ok(!text.includes("@"), `the payload contains an @: ${text}`);
});

Then("the payload does not contain a phone number", async function (this: DbWorld) {
  const text = JSON.stringify(cs(this).payload);
  const [row] = await askAsService(`select to_jsonb(p) as p from public.profiles p where id = $1`, [personNamed(this, "the mentor").id]);
  const profile = json(row?.p) ?? {};
  for (const [k, v] of Object.entries(profile)) {
    if (/phone|mobile/i.test(k) && typeof v === "string" && v.length >= 6) {
      assert.ok(!text.includes(v), `the payload contains the mentor's ${k}`);
      assert.ok(!text.includes(v.slice(-10)), `the payload contains the last ten digits of the mentor's ${k}`);
    }
  }
  assert.ok(!/"(phone|mobile)[a-z_]*"\s*:/i.test(text), "the payload has a phone field");
});
