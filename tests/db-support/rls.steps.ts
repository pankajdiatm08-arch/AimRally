/**
 * Step definitions for `rls-against-real-postgres.feature`, on either target.
 *
 * Every arrangement uses the owner role (RLS bypassed) because a test must
 * be able to create state the application forbids. Every ASSERTION uses the
 * `authenticated` role, because that is the only way a policy is consulted at
 * all — a superuser bypasses RLS, and so does a table owner.
 *
 * On QA every row written here is inside the scenario's transaction and is
 * rolled back after it (see targets/qa.ts). The people differ by target:
 * PGlite creates four fresh ones per scenario; QA casts four seeded personas
 * (see personas.ts) — so the same assertion runs against invented people on
 * one target and real seeded ones on the other.
 *
 * (This file was `pgliteRls.steps.ts` until the QA target existed.)
 */
import { Given, When, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { askAsService, askAsUser, becomeUser, qaCast, type DbWorld } from "./dbWorld";

/** The four people every scenario here needs. */
const PEOPLE = ["learner", "partner", "cohort_staff", "staff"] as const;

Given("the seeded people exist", async function (this: DbWorld) {
  /**
   * ON QA: THE SEEDED PERSONAS, NOT INVENTED ONES. Their ids come from
   * `mock-data/profiles.csv` (QA was loaded from it) and each was checked in
   * BeforeAll to still be what these scenarios assume — a learner who is only
   * a learner, a partner with a BPSC credential, a real cohort administrator,
   * the internal staff admin. Nothing is created for them.
   */
  const seeded = qaCast();
  if (seeded) {
    for (const who of PEOPLE) {
      this.ids.set(who, seeded[who].id);
      this.names.set(who, seeded[who].fullName);
    }
    return;
  }

  for (const who of PEOPLE) {
    const id = this.id(who);
    this.names.set(who, `${who} person`);
    /**
     * ⚠️  THE EMAIL CARRIES THE SCENARIO'S OWN ID.
     *
     *     Scenarios share one schema (migrations run once per process — see
     *     targets/pglite.ts) and each generates fresh uuids, but a fixed
     *     address collides on `profiles_email_key` the second time round. The
     *     first run failed on exactly that.
     *
     * ⚠️  AND THE PROFILE IS CREATED BY THE TRIGGER, NOT BY THIS STEP.
     *     `on_auth_user_created` (005) reads
     *     raw_user_meta_data->>'full_name' and inserts the profile itself. So
     *     the harness inserts the auth user and lets the trigger run — which
     *     means every scenario here also exercises that trigger, rather than
     *     racing it with a second insert of the same row.
     */
    const email = `${who}-${id.slice(0, 8)}@harness.local`;
    await askAsService(
      // The ::text cast is required: jsonb_build_object gives Postgres nothing
      // to infer a bare parameter's type from, and it says so —
      // "could not determine data type of parameter $3".
      //
      // Kept OUT of the SQL string: a backtick inside a template literal ends
      // it, which broke this file once and pglite-shim.mjs once, the same way.
      `insert into auth.users (id, email, raw_user_meta_data)
       values ($1, $2, jsonb_build_object('full_name', $3::text))
       on conflict (id) do nothing`,
      [id, email, `${who} person`]
    );

    /**
     * ⚠️  BECOMING AN ADMIN IS ENFORCED BY THE DATABASE, AND MY FIRST SEED
     *     WAS REFUSED BY IT:
     *
     *         admin role requires granted_by — it can never be self-created
     *
     *     CLAUDE.md states three database-enforced conditions: `granted_by`
     *     present, `granted_by` ≠ the target, and the target `is_internal`
     *     with an email domain in `admin_email_domains`. The mock driver
     *     enforced none of them, so this harness is the first thing in the
     *     project to have met them — and the refusal above is the invariant
     *     demonstrating itself rather than an obstacle.
     *
     *     Order matters: internal flag and allowlisted domain BEFORE the
     *     membership, or the trigger refuses again for a different reason.
     */
    const role = who === "staff" ? "admin" : who === "partner" ? "mentor" : "learner";

    if (role === "admin") {
      await askAsService(
        `insert into public.admin_email_domains (domain, note)
         values ('harness.local', 'pglite harness') on conflict (domain) do nothing`
      );
      await askAsService(`update public.profiles set is_internal = true where id = $1`, [id]);
      await askAsService(
        `insert into public.role_memberships (user_id, role, status, granted_by)
         values ($1, 'admin', 'active', $2) on conflict (user_id, role) do nothing`,
        // Granted by somebody else, because self-granting is the thing the
        // trigger exists to stop.
        [id, this.id("partner")]
      );
    } else {
      await askAsService(
        `insert into public.role_memberships (user_id, role, status)
         values ($1, $2, 'active') on conflict (user_id, role) do nothing`,
        [id, role]
      );
    }
  }

  /**
   * Staff need a scope row for has_scope() to answer anything.
   *
   * ⚠️  `granted_by` IS NOT NULL HERE TOO, and the harness was refused for
   *     omitting it. Same invariant as the membership, enforced twice —
   *     deliberately, since these are the rows that decide who may move money.
   */
  await askAsService(
    `insert into public.admin_profiles (user_id, scopes, granted_by)
     values ($1, '{verification,finance,safety,platform}', $2)
     on conflict (user_id) do nothing`,
    [this.id("staff"), this.id("partner")]
  );

  // A verified partner, so they can own a class.
  await askAsService(
    `insert into public.mentor_profiles (user_id, verified_title, domain)
     values ($1, 'BPSC 2024 Mains Qualifier', 'bpsc') on conflict (user_id) do nothing`,
    [this.id("partner")]
  );
});

async function ensureSession(world: DbWorld): Promise<string> {
  const sessionId = world.id("session");
  await askAsService(
    `insert into public.sessions
       (id, mentor_id, title, vertical_key, scheduled_at, timezone,
        price_paise, capacity, status)
     values ($1, $2, 'Harness class', 'bpsc', now() + interval '7 days',
             'Asia/Kolkata', 99900, 10, 'scheduled')
     on conflict (id) do nothing`,
    [sessionId, world.id("partner")]
  );
  return sessionId;
}

Given("a paid order exists for the learner on the partner's class", async function (this: DbWorld) {
  const sessionId = await ensureSession(this);
  await askAsService(
    // `payer_user_id` is NOT NULL (024) — usually the learner, but a third
    // party may pay. The seed omitted it and Postgres refused; the mock CSV
    // had no such constraint to enforce.
    `insert into public.payment_orders
       (id, session_id, learner_id, mentor_id, payer_user_id, amount_paise,
        platform_fee_paise, mentor_amount_paise, status, gateway, paid_at)
     values ($1, $2, $3, $4, $3, 99900, 0, 99900, 'paid_held', 'mock', now())
     on conflict (id) do nothing`,
    [this.id("order"), sessionId, this.id("learner"), this.id("partner")]
  );
});

Given("the learner is enrolled on the partner's class", async function (this: DbWorld) {
  const sessionId = await ensureSession(this);
  await askAsService(
    `insert into public.session_participants (session_id, user_id)
     values ($1, $2) on conflict do nothing`,
    [sessionId, this.id("learner")]
  );
});

Given("the vertical {string} exists and is dormant", async function (this: DbWorld, key: string) {
  await askAsService(
    `insert into public.verticals (key, label, category, enabled, sort_order)
     values ($1, $2, 'wellness', false, 900)
     on conflict (key) do update set enabled = false`,
    [key, key.toUpperCase()]
  );
});

Given("an audit row exists", async function (this: DbWorld) {
  const rows = await askAsService(
    `insert into public.audit_log (actor_id, action, entity_type, entity_id)
     values ($1, 'harness.probe', 'harness', $2) returning id`,
    [this.id("staff"), this.id("entity")]
  );
  this.ids.set("auditId", String(rows[0]!.id));
});

async function makeCampaign(world: DbWorld, status: string): Promise<string> {
  const id = world.id(`campaign_${status}`);
  await askAsService(
    `insert into public.campaigns
       (id, originator_id, title, vertical_key, per_learner_paise,
        viability_paise, floor_learners, status, expires_at)
     values ($1, $2, 'Harness campaign', 'bpsc', 50000, 150000, 3, $3,
             now() + interval '14 days')
     on conflict (id) do update set status = $3`,
    [id, world.id("learner"), status]
  );
  return id;
}

Given("a cancelled campaign exists", async function (this: DbWorld) {
  this.ids.set("campaignId", await makeCampaign(this, "cancelled"));
});

Given("a gathering campaign exists", async function (this: DbWorld) {
  this.ids.set("campaignId", await makeCampaign(this, "gathering_learners"));
});

/* ── When ────────────────────────────────────────────────────────────── */

When("{string} reads payment_orders directly", async function (this: DbWorld, who: string) {
  await becomeUser(this.id(who));
  await this.attempt(() => askAsUser(
    `select id from public.payment_orders where id = $1`, [this.id("order")]
  ));
});

When("{string} reads the learner's profile row directly", async function (this: DbWorld, who: string) {
  await becomeUser(this.id(who));
  await this.attempt(() => askAsUser(
    `select id, full_name from public.profiles where id = $1`, [this.id("learner")]
  ));
});

When("{string} calls session_display_names for that class", async function (this: DbWorld, who: string) {
  await becomeUser(this.id(who));
  await this.attempt(() => askAsUser(
    `select user_id, full_name from public.session_display_names($1)`, [this.id("session")]
  ));
});

When("{string} reads verticals directly", async function (this: DbWorld, who: string) {
  await becomeUser(this.id(who));
  await this.attempt(() => askAsUser(`select key from public.verticals`));
});

When("anybody tries to update that audit row", async function (this: DbWorld) {
  await becomeUser(this.id("staff"));
  // Owner role, deliberately: the trigger must refuse even the strongest
  // caller. If only RLS stopped this, the append-only claim would be a
  // permission rather than an invariant.
  await this.attempt(() => askAsService(
    `update public.audit_log set action = 'tampered' where id = $1`,
    [this.ids.get("auditId")]
  ));
});

When("anybody tries to delete that audit row", async function (this: DbWorld) {
  await this.attempt(() => askAsService(
    `delete from public.audit_log where id = $1`, [this.ids.get("auditId")]
  ));
});

When("a refund of {int} paise is attempted", async function (this: DbWorld, paise: number) {
  await this.attempt(() => askAsService(
    `insert into public.refunds (order_id, amount_paise, reason, requested_by)
     values ($1, $2, 'harness: a negative refund must be refused', $3)
     returning id`,
    [this.id("order"), paise, this.id("staff")]
  ));
});

When("its status is set to {string}", async function (this: DbWorld, status: string) {
  await this.attempt(() => askAsService(
    `update public.campaigns set status = $2 where id = $1 returning status`,
    [this.ids.get("campaignId"), status]
  ));
});

/* ── Then ────────────────────────────────────────────────────────────── */

Then("no rows come back", function (this: DbWorld) {
  assert.equal(this.lastError, null, `expected a clean query, got: ${this.lastError}`);
  assert.equal(
    this.lastRows.length, 0,
    `expected RLS to filter every row, got ${this.lastRows.length}`
  );
});

Then("exactly {int} row comes back", function (this: DbWorld, n: number) {
  assert.equal(this.lastError, null, `expected a clean query, got: ${this.lastError}`);
  assert.equal(this.lastRows.length, n);
});

/**
 * By the learner's real display name on the target — "learner person" on
 * PGlite, the seeded persona's name on QA — not by a fragment of it, so a
 * projection returning somebody else's name cannot satisfy it.
 */
Then("the learner's name is among the results", function (this: DbWorld) {
  assert.equal(this.lastError, null, `expected a clean call, got: ${this.lastError}`);
  const expected = this.names.get("learner");
  assert.ok(expected, "the scenario never established who the learner is");
  const names = this.lastRows.map((r) => String(r.full_name ?? ""));
  assert.ok(
    names.includes(expected),
    `expected the learner's name (${expected}), got ${JSON.stringify(names)}`
  );
});

/**
 * ⚠️  BOTH OF THESE MUST ASSERT THE QUERY SUCCEEDED FIRST, AND MINE DID NOT.
 *
 *     Without the error check, a `permission denied for table verticals` sets
 *     `lastRows = []` and the absence assertion PASSES — reporting that RLS
 *     hid a dormant vertical when in fact the role could not open the table.
 *     That is how an access-control suite goes green while proving nothing,
 *     and it happened here on the first run: "gym should be present, got []"
 *     was a swallowed privilege error, not a policy decision.
 */
Then("{string} is not among the results", function (this: DbWorld, key: string) {
  assert.equal(this.lastError, null, `expected a clean query, got: ${this.lastError}`);
  const keys = this.lastRows.map((r) => String(r.key));
  assert.ok(keys.length > 0, "the query returned nothing at all — absence proves nothing here");
  assert.ok(!keys.includes(key), `${key} should be absent, got ${JSON.stringify(keys)}`);
});

Then("{string} is among the results", function (this: DbWorld, key: string) {
  assert.equal(this.lastError, null, `expected a clean query, got: ${this.lastError}`);
  const keys = this.lastRows.map((r) => String(r.key));
  assert.ok(keys.includes(key), `${key} should be present, got ${JSON.stringify(keys)}`);
});

Then("the database refuses it", function (this: DbWorld) {
  assert.notEqual(
    this.lastError, null,
    "expected the database to raise, but the statement succeeded"
  );
});

Then("the change is accepted", function (this: DbWorld) {
  assert.equal(this.lastError, null, `expected the change to be allowed, got: ${this.lastError}`);
});
