/**
 * Steps for four access-control features, on either target:
 *
 *   admin-scopes.feature        023 (require_scope / has_scope / admin_set_scopes),
 *                               the finance RPCs at their latest definitions
 *                               (release_payout 267, resolve_dispute 266, the rest 023)
 *   account-recovery.feature    025 (begin/complete_phone_recovery, admin_recover_account)
 *   phone-verification.feature  013 (request_phone_otp / verify_phone_otp)
 *   safety.feature              017 (file/resolve_safety_report, user_blocks, the
 *                               enrolment trigger) and 010 (pool invites)
 *
 * The doors are the ones the app uses, called the way it calls them:
 *
 *   finance / scope RPCs   as the signed-in admin (`store()`), role `authenticated`
 *   phone recovery         as the platform (`serviceStore()`, recovery.ts:70,110):
 *                          206 made these service_role-only, so `askAsPlatform`
 *   admin recovery         as the signed-in admin (recovery.ts:129)
 *   phone verification     as the signed-in learner (otp/service.ts:51,78)
 *   reports / blocks       as the signed-in person (repositories/safety.ts)
 *   pool invite            a direct insert into campaign_invites as the inviter
 *                          (repositories/campaigns.ts:679), after the member check
 *                          the service makes (campaigns/service.ts:196-198)
 *
 * ⚠️  THE OTP HASHES ARE COMPUTED HERE THE WAY THE APP COMPUTES THEM. The
 *     database stores and compares whatever hash it is handed (206), so a
 *     scenario that wants "the stored value is the hash of THIS code" has to
 *     hash the code itself:
 *       recovery            `hashOtpCode` — imported, the product's own module
 *       phone verification  sha256("<phone>:<code>") — otp/service.ts:25-29,
 *                           a private function there, so restated below
 *     Normalisation is the product's `normalisePhone`, imported.
 *
 * ⚠️  A FIXED PHONE NUMBER IS SHARED STATE. The spec names "9876543210", and
 *     both the rate limit (3 per NUMBER per hour) and the one-verified-phone
 *     index are global. `freeNumber` therefore unverifies anyone OUTSIDE this
 *     scenario who holds that number and ages their recent challenges out of
 *     the window. On QA that is inside the rolled-back transaction; on PGlite
 *     it only ever touches earlier scenarios' harness people. Every other
 *     scenario uses a random number of its own.
 */
import { createHash, randomInt, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { askAsService, askAsUser, type DbWorld, type Rows } from "./dbWorld";
import {
  actAs, actAsMe, askAsPlatform, assertRefused, assertSucceeded, attemptAll, flagOn, freshPerson,
  giveSeat, iAm, makeClass, me, personNamed, personOrNew, refusalCode, spec, DAY_MINUTES,
  type Person, type PersonKind, type PersonOptions,
} from "./spec-helpers";
import { normalisePhone } from "../../src/lib/otp/provider";
import { hashOtpCode } from "../../src/lib/otp/hash";

/* ── Scenario state this file keeps ─────────────────────────────────────── */

interface Outcome { label: string; error: string | null; code: string | null; json: Record<string, unknown> | null }

interface AccessState {
  /** The OTP flow in play: one Then ("the sixth attempt …") serves both features. */
  otp?: { flow: "recovery" | "phone"; phone: string; code: string; challengeId?: string };
  /** Each attempt a Then must judge together (recovery's "identical in every case"). */
  outcomes: Outcome[];
  /** "no role, scope or payout account has changed" */
  snapshot?: string;
  /** Last result of a successful door, parsed. */
  last?: Record<string, unknown>;
  dispute?: string;
  reports: string[];
  /** Admin recovery: the evidence that succeeded. */
  evidence?: string;
  scopesBefore?: string[];
  inviteId?: string;
}

const states = new WeakMap<DbWorld, AccessState>();
function st(world: DbWorld): AccessState {
  let s = states.get(world);
  if (!s) { s = { outcomes: [], reports: [] }; states.set(world, s); }
  return s;
}

/** `json` comes back parsed from one driver and as text from another. */
function json(value: unknown): Record<string, unknown> {
  if (typeof value === "string") return JSON.parse(value) as Record<string, unknown>;
  return (value ?? {}) as Record<string, unknown>;
}

/** "I", made fresh as `kind` if no step established who that is yet. */
async function meOrNew(world: DbWorld, kind: PersonKind, opts: PersonOptions = {}): Promise<Person> {
  if (spec(world).me) return actAsMe(world);
  return iAm(world, kind, opts);
}

/** A valid Indian mobile nobody else in any scenario will draw: +919 and nine random digits. */
function randomMobile(): string {
  return `+919${String(randomInt(0, 1_000_000_000)).padStart(9, "0")}`;
}

function sixDigits(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

function otherCode(code: string, n = 1): string {
  return String((Number(code) + n) % 1_000_000).padStart(6, "0");
}

/**
 * 272: a refusal that WRITES (a wrong code counted, a recovery expired) is
 * returned as `{ ok: false, code, message }` instead of raised, because a
 * raise rolled the write back and the attempt cap never tripped. The app's
 * repositories throw it (`assertVerdict`, repositories/support.ts); this does
 * the same, so a scenario sees the refusal the app sees.
 */
async function asTheAppReadsIt(rows: Promise<Rows>): Promise<Rows> {
  const done = await rows;
  const v = json(done[0]?.r);
  if (v.ok === false) throw new Error(String(v.message ?? v.code));
  return done;
}

/** otp/service.ts:25-29 — sha256 of "<phone>:<code>", hex. Private there, so restated. */
function phoneOtpHash(phone: string, code: string): string {
  return createHash("sha256").update(`${phone}:${code}`).digest("hex");
}

/* ═══════════════════════════════════════════════════════════════════════
 *  ADMIN SCOPES
 * ═══════════════════════════════════════════════════════════════════════ */

Given("an admin {string} holds only the {word} scope", async function (this: DbWorld, name: string, scope: string) {
  await freshPerson(this, name, "admin", { scopes: [scope] });
});

Given("an admin {string} holds all four scopes", async function (this: DbWorld, name: string) {
  await freshPerson(this, name, "admin");
});

/** Every finance door the outline names, against an id that does not exist. */
const FINANCE_ACTIONS: Record<string, string> = {
  "release a payout": `select public.release_payout($1::uuid, 1) as r`,
  "resolve a dispute": `select public.resolve_dispute($1::uuid, 'mentor', 'The partner delivered every milestone.') as r`,
  "close a recovery case": `select public.resolve_recovery_case($1::uuid, 'waived', 'Waived after review.') as r`,
  "submit chargeback evidence": `select public.submit_chargeback_evidence($1::uuid) as r`,
  "resolve a discrepancy": `select public.resolve_discrepancy($1::uuid, 'Checked the gateway statement against the order.') as r`,
  "read a mentor dispute rate": `select public.mentor_dispute_rate($1::uuid, 10) as r`,
};

/**
 * The scope check is the first statement of every one of these, so an id
 * that names nothing still reaches it — and if the check were missing the
 * answer would be NOT_FOUND (or, for the rate, a result), never SCOPE_REQUIRED.
 */
async function financeAction(world: DbWorld, action: string): Promise<void> {
  const sql = FINANCE_ACTIONS[action];
  if (!sql) throw new Error(`[access] no finance action called "${action}" (known: ${Object.keys(FINANCE_ACTIONS).join(", ")})`);
  await actAsMe(world);
  await world.attempt(() => askAsUser(sql, [randomUUID()]));
}

When("he attempts to release a payout", async function (this: DbWorld) {
  await financeAction(this, "release a payout");
});

When("he attempts to {string}", async function (this: DbWorld, action: string) {
  await financeAction(this, action);
});

When("they call a finance RPC", async function (this: DbWorld) {
  await financeAction(this, "release a payout");
});

Then("the message names the {word} scope", function (this: DbWorld, scope: string) {
  assertRefused(this, "SCOPE_REQUIRED");
  assert.match(String(this.lastError), new RegExp(`\\b${scope}\\b`), `the refusal does not name the ${scope} scope: ${this.lastError}`);
});

When("the release_payout RPC is called directly, bypassing the route", async function (this: DbWorld) {
  // There is no route in this world at all: the call goes straight to the
  // definer as the signed-in admin, exactly as a forgotten route guard would.
  await financeAction(this, "release a payout");
});

Then("it still raises {string}", function (this: DbWorld, code: string) {
  assertRefused(this, code);
});

/**
 * A held order the platform could release today, shaped as money267.test.ts
 * shapes one: a partner with verified KYC, a completed class, and a paid_held
 * order on it. Returns the order id.
 */
async function releasableOrder(world: DbWorld, tag: string): Promise<string> {
  const partner = await freshPerson(world, `${tag} partner`, "partner", { name: "the Learning Partner" });
  const payer = await freshPerson(world, `${tag} payer`, "learner");
  const short = randomUUID().replace(/-/g, "").slice(0, 12);
  await askAsService(
    `insert into public.payout_accounts (user_id, gateway_account_ref, kyc_status) values ($1, $2, 'verified')`,
    [partner.id, `acc_spec${short}`],
  );
  const cls = await makeClass(world, { pricePaise: 10000, startsInMinutes: DAY_MINUTES, capacity: 5, partner: partner.key }, `${tag} class`);
  const [order] = await askAsService(
    `insert into public.payment_orders (session_id, learner_id, payer_user_id, mentor_id, gateway_order_id, gateway_payment_id,
                                        gateway, amount_paise, platform_fee_paise, mentor_amount_paise, status, paid_at)
     values ($1, $2, $2, $3, $4, $5, 'razorpay', 10000, 0, 10000, 'paid_held', now()) returning id`,
    [cls, payer.id, partner.id, `order_spec${short}`, `pay_spec${short}`],
  );
  // Delivered: the class ran and finished. Three writes, in the order a class lives them.
  await askAsService(`update public.sessions set scheduled_at = now() - interval '3 hours' where id = $1`, [cls]);
  await askAsService(`update public.sessions set status = 'live' where id = $1`, [cls]);
  await askAsService(`update public.sessions set status = 'completed', completed_at = now() - interval '2 hours' where id = $1`, [cls]);
  return String(order!.id);
}

When("she releases a payout", async function (this: DbWorld) {
  const order = await releasableOrder(this, "release");
  await actAsMe(this);
  await this.attempt(() => askAsUser(`select public.release_payout($1::uuid, 1) as r`, [order]));
});

When("she attempts to change her own scopes", async function (this: DbWorld) {
  const self = await actAsMe(this);
  await this.attempt(() => askAsUser(
    `select public.admin_set_scopes($1, $2::text[], $3) as r`,
    [self.id, ["verification"], "Narrowing my own access for a test."],
  ));
});

When("he attempts to grant himself finance via another admin's record", async function (this: DbWorld) {
  // Another admin's record: Meera's. Vikas holds no platform scope.
  const other = personNamed(this, "Meera");
  await actAsMe(this);
  await this.attempt(() => askAsUser(
    `select public.admin_set_scopes($1, $2::text[], $3) as r`,
    [other.id, ["verification", "finance", "safety", "platform"], "Granting finance through a colleague's record."],
  ));
});

async function scopesOf(id: string): Promise<string[]> {
  const [row] = await askAsService(`select scopes from public.admin_profiles where user_id = $1`, [id]);
  return (row?.scopes as string[] | undefined) ?? [];
}

When("she grants {word} the {word} scope with a reason", async function (this: DbWorld, who: string, scope: string) {
  const target = personNamed(this, who);
  const before = await scopesOf(target.id);
  st(this).scopesBefore = before;
  await actAsMe(this);
  await this.attempt(() => askAsUser(
    `select public.admin_set_scopes($1, $2::text[], $3) as r`,
    [target.id, [...before, scope], `${who} now reconciles the payout queue.`],
  ));
  assertSucceeded(this);
});

Then("an audit row records actor, target, the old set and the new set", async function (this: DbWorld) {
  const actor = me(this);
  const target = personNamed(this, "Vikas");
  const rows = await askAsService(
    `select actor_id, entity_id, reason, metadata from public.audit_log
      where action = 'admin.scopes_changed' and entity_id = $1 and actor_id = $2`,
    [target.id, actor.id],
  );
  assert.equal(rows.length, 1, `expected one admin.scopes_changed audit row for ${target.key}, found ${rows.length}`);
  const meta = json(rows[0]!.metadata);
  assert.deepEqual(meta.from, st(this).scopesBefore, `the audit row's old set is ${JSON.stringify(meta.from)}`);
  assert.deepEqual(meta.to, await scopesOf(target.id), `the audit row's new set is ${JSON.stringify(meta.to)}`);
  assert.ok(String(rows[0]!.reason ?? "").length > 0, "the audit row carries no reason");
});

Then("{word} can release a payout on his next request", async function (this: DbWorld, who: string) {
  const order = await releasableOrder(this, "next request");
  await actAs(this, who);
  await this.attempt(() => askAsUser(`select public.release_payout($1::uuid, 1) as r`, [order]));
  assertSucceeded(this);
  assert.equal(Number(json(this.lastRows[0]?.r).amount_paise), 10000, `released ${JSON.stringify(this.lastRows[0]?.r)}`);
});

When("an admin attempts to save the scope set {string}", async function (this: DbWorld, typed: string) {
  const scopes = typed.split(",").map((s) => s.trim()).filter(Boolean);
  // A platform admin (Meera) saving Vikas's set — the only door that writes scopes.
  await actAs(this, "Meera");
  await this.attempt(() => askAsUser(
    `select public.admin_set_scopes($1, $2::text[], $3) as r`,
    [personNamed(this, "Vikas").id, scopes, "Saving a scope set for a test."],
  ));
});

Given("{word} holds the {word} scope", async function (this: DbWorld, who: string, scope: string) {
  const scopes = await scopesOf(personNamed(this, who).id);
  assert.ok(scopes.includes(scope), `${who} holds ${JSON.stringify(scopes)}, not ${scope}`);
});

Given("{word} is a party to the disputed session", async function (this: DbWorld, who: string) {
  const cls = await makeClass(this, { pricePaise: 0, capacity: 5 }, "disputed class");
  await giveSeat(this, who, cls);
  const [row] = await askAsService(
    `insert into public.session_disputes (session_id, tranche, status, opened_at) values ($1, 1, 'open', now()) returning id`,
    [cls],
  );
  st(this).dispute = String(row!.id);
});

When("she attempts to resolve its dispute", async function (this: DbWorld) {
  const dispute = st(this).dispute;
  assert.ok(dispute, "no disputed session in this scenario");
  // "she" is Meera: this scenario never signs anyone in, it names her.
  await actAs(this, "Meera");
  await this.attempt(() => askAsUser(
    `select public.resolve_dispute($1::uuid, 'mentor', 'The partner delivered every milestone on time.') as r`, [dispute],
  ));
});

/* ═══════════════════════════════════════════════════════════════════════
 *  ACCOUNT RECOVERY
 * ═══════════════════════════════════════════════════════════════════════ */

/** begin_phone_recovery, as recovery.ts:60-71 calls it: through serviceStore(). */
async function beginRecovery(phone: string, code: string): Promise<Rows> {
  return askAsPlatform(`select public.begin_phone_recovery($1, $2) as r`, [phone, hashOtpCode(phone, code)]);
}

async function completeRecovery(phone: string, code: string): Promise<Rows> {
  return asTheAppReadsIt(askAsPlatform(`select public.complete_phone_recovery($1, $2) as r`, [phone, hashOtpCode(phone, code)]));
}

async function recordOutcome(world: DbWorld, label: string, run: () => Promise<Rows>): Promise<void> {
  await world.attempt(run);
  st(world).outcomes.push({
    label, error: world.lastError, code: world.lastErrorCode,
    json: world.lastError ? null : json(world.lastRows[0]?.r),
  });
}

/** What a number with no account behind it gets — the answer every other case must equal. */
async function referenceAnswer(world: DbWorld): Promise<void> {
  await recordOutcome(world, "a number on no account (reference)", () => beginRecovery(randomMobile(), sixDigits()));
}

/** A person whose phone is on their profile; verified unless said otherwise. */
async function withPhone(world: DbWorld, who: Person, verified = true): Promise<string> {
  const phone = randomMobile();
  await askAsService(`update public.profiles set phone = $2, phone_verified = $3 where id = $1`, [who.id, phone, verified]);
  return phone;
}

When("recovery is started for {string}", async function (this: DbWorld, which: string) {
  let phone: string;
  switch (which) {
    case "a number on a real account": {
      phone = await withPhone(this, await freshPerson(this, "account holder", "learner"));
      break;
    }
    case "a number on no account":
      phone = randomMobile();
      break;
    case "a number that has hit its limit": {
      phone = await withPhone(this, await freshPerson(this, "account holder", "learner"));
      for (let i = 0; i < 3; i++) await beginRecovery(phone, sixDigits());
      const [n] = await askAsService(
        `select count(*)::int as n from public.account_recovery_requests
          where user_id = $1 and created_at > now() - interval '24 hours'`,
        [personNamed(this, "account holder").id],
      );
      assert.equal(Number(n?.n), 3, "arrangement: the account should have used its three recoveries today");
      break;
    }
    case "a number that is not even valid":
      // recovery.ts:63-66 answers this one without reaching the database at
      // all; the database is asked anyway, so its answer is judged too.
      phone = "12345";
      assert.equal(normalisePhone(phone), null, "the product would normalise this 'invalid' number");
      break;
    default:
      throw new Error(`[access] no recovery case called "${which}"`);
  }
  await recordOutcome(this, which, () => beginRecovery(phone, sixDigits()));
  await referenceAnswer(this);
});

Then("the response is identical in every case", function (this: DbWorld) {
  const [asked, reference] = st(this).outcomes;
  assert.ok(asked && reference, "recovery was not started");
  assert.deepEqual(asked.json, reference.json,
    `"${asked.label}" answered ${JSON.stringify(asked.json)}; a number on no account answered ${JSON.stringify(reference.json)}`);
});

Then("no error distinguishes one from another", function (this: DbWorld) {
  for (const o of st(this).outcomes) {
    assert.equal(o.error, null, `"${o.label}" raised ${o.error} (SQLSTATE ${o.code}) — an error is itself a signal`);
  }
});

async function recoverySnapshot(id: string): Promise<string> {
  const [row] = await askAsService(
    `select json_build_object(
        'roles',   (select coalesce(json_agg(json_build_object('role', role, 'status', status) order by role), '[]'::json)
                      from public.role_memberships where user_id = $1),
        'scopes',  (select scopes from public.admin_profiles where user_id = $1),
        'payout',  (select coalesce(json_agg(json_build_object('ref', gateway_account_ref, 'kyc', kyc_status,
                                                               'held', payouts_held) order by gateway_account_ref), '[]'::json)
                      from public.payout_accounts where user_id = $1),
        'email',   (select email from public.profiles where id = $1)
     )::text as s`,
    [id],
  );
  return String(row!.s);
}

Given("my phone is verified on my account", async function (this: DbWorld) {
  // A partner, so there is a role and a payout account that could change.
  const self = await iAm(this, "partner");
  await askAsService(
    `insert into public.payout_accounts (user_id, gateway_account_ref, kyc_status) values ($1, $2, 'verified')`,
    [self.id, `acc_spec${randomUUID().replace(/-/g, "").slice(0, 12)}`],
  );
  const phone = await withPhone(this, self);
  st(this).otp = { flow: "recovery", phone, code: sixDigits() };
  st(this).snapshot = await recoverySnapshot(self.id);
});

When("I start recovery and enter the code", async function (this: DbWorld) {
  const otp = st(this).otp!;
  await beginRecovery(otp.phone, otp.code);
  await this.attempt(() => completeRecovery(otp.phone, otp.code));
});

Then("I am signed in to my existing profile", async function (this: DbWorld) {
  assertSucceeded(this);
  const r = json(this.lastRows[0]?.r);
  // The route issues the session for exactly this id (auth/recover/route.ts:101-124).
  assert.equal(r.user_id, me(this).id, `recovery resolved to ${String(r.user_id)}, not my profile`);
  assert.equal(r.status, "completed");
  const [n] = await askAsService(`select count(*)::int as n from public.profiles where phone = $1`, [st(this).otp!.phone]);
  assert.equal(Number(n?.n), 1, "recovery made a second profile for the number");
});

Then("no role, scope or payout account has changed", async function (this: DbWorld) {
  assert.equal(await recoverySnapshot(me(this).id), st(this).snapshot, "recovery changed a role, a scope, a payout account or the email");
});

Given("a recovery is in progress", async function (this: DbWorld) {
  const self = await iAm(this, "learner");
  const phone = await withPhone(this, self);
  const code = sixDigits();
  st(this).otp = { flow: "recovery", phone, code };
  await beginRecovery(phone, code);
});

When("I enter a wrong code {int} times", async function (this: DbWorld, n: number) {
  const otp = st(this).otp!;
  for (let i = 1; i <= n; i++) {
    await this.attempt(() => completeRecovery(otp.phone, otherCode(otp.code, i)));
    assertRefused(this, "OTP_INCORRECT");
  }
});

/** One Then for both features: the flow in play decides which door is knocked on. */
Then("the sixth attempt is rejected with {string}", async function (this: DbWorld, code: string) {
  const otp = st(this).otp;
  assert.ok(otp, "no code is in play in this scenario");
  if (otp.flow === "recovery") {
    await this.attempt(() => completeRecovery(otp.phone, otherCode(otp.code, 6)));
  } else {
    await actAsMe(this);
    await this.attempt(() => asTheAppReadsIt(askAsUser(`select public.verify_phone_otp($1, $2) as r`, [otp.phone, phoneOtpHash(otp.phone, otherCode(otp.code, 6))])));
  }
  assertRefused(this, code);
});

Then("the recovery is expired", async function (this: DbWorld) {
  const rows = await askAsService(
    `select status, attempts from public.account_recovery_requests where user_id = $1 order by created_at desc limit 1`,
    [me(this).id],
  );
  assert.equal(rows[0]?.status, "expired", `the recovery is ${String(rows[0]?.status)} with ${String(rows[0]?.attempts)} attempt(s) counted`);
});

Given("a recovery has been started", async function (this: DbWorld) {
  const self = await iAm(this, "learner");
  const phone = await withPhone(this, self);
  const code = sixDigits();
  st(this).otp = { flow: "recovery", phone, code };
  await beginRecovery(phone, code);
});

async function storedRecoveryHash(world: DbWorld): Promise<string> {
  const rows = await askAsService(
    `select code_hash from public.account_recovery_requests where user_id = $1 order by created_at desc limit 1`,
    [me(world).id],
  );
  assert.equal(rows.length, 1, "no recovery request was stored");
  return String(rows[0]!.code_hash);
}

Then("the stored value is a hash, not the code", async function (this: DbWorld) {
  const otp = st(this).otp!;
  const stored = await storedRecoveryHash(this);
  assert.match(stored, /^[0-9a-f]{64}$/, `the stored value is not a sha-256 hex digest: ${stored}`);
  assert.ok(!stored.includes(otp.code), "the stored value contains the code");
  assert.equal(stored, hashOtpCode(otp.phone, otp.code), "the stored value is not the HMAC of this code");
});

Then("it is salted with the phone number", async function (this: DbWorld) {
  const otp = st(this).otp!;
  const stored = await storedRecoveryHash(this);
  assert.notEqual(stored, hashOtpCode(randomMobile(), otp.code), "the same code on another number hashes the same");
  assert.notEqual(stored, createHash("sha256").update(otp.code).digest("hex"), "the stored value is the bare hash of the code");
});

Given("my phone is on my profile but not verified", async function (this: DbWorld) {
  const self = await iAm(this, "learner");
  st(this).otp = { flow: "recovery", phone: await withPhone(this, self, false), code: sixDigits() };
});

When("recovery is started for it", async function (this: DbWorld) {
  const otp = st(this).otp!;
  await recordOutcome(this, "an unverified phone on my profile", () => beginRecovery(otp.phone, otp.code));
  await referenceAnswer(this);
});

Then("no recovery request is created", async function (this: DbWorld) {
  const [n] = await askAsService(`select count(*)::int as n from public.account_recovery_requests where user_id = $1`, [me(this).id]);
  assert.equal(Number(n?.n), 0, `an unverified phone opened ${String(n?.n)} recovery request(s)`);
});

Then("the response is unchanged", function (this: DbWorld) {
  const [asked, reference] = st(this).outcomes;
  assert.equal(asked?.error, null, `starting recovery raised ${asked?.error}`);
  assert.deepEqual(asked?.json, reference?.json,
    `an unverified phone answered ${JSON.stringify(asked?.json)}; a number on no account answered ${JSON.stringify(reference?.json)}`);
});

When("recovery is started {int} times in a day for one account", async function (this: DbWorld, n: number) {
  const self = await iAm(this, "learner");
  const phone = await withPhone(this, self);
  for (let i = 0; i < n; i++) {
    await this.attempt(() => beginRecovery(phone, sixDigits()));
    assertSucceeded(this); // silent, every time: a refusal would be the oracle
  }
});

Then("only {int} requests exist", async function (this: DbWorld, n: number) {
  const [row] = await askAsService(
    `select count(*)::int as n from public.account_recovery_requests where user_id = $1 and created_at > now() - interval '24 hours'`,
    [me(this).id],
  );
  assert.equal(Number(row?.n), n, `${String(row?.n)} recovery requests exist for one account in a day`);
});

Given("I am a platform admin", async function (this: DbWorld) {
  await iAm(this, "admin", { scopes: ["platform"] });
});

// "I am an admin with only the verification scope" is defined, identically,
// in credentials.steps.ts:289 — one text, one definition.

const REAL_EVIDENCE = "Matched the name and photograph on the verification document on a video call.";

async function adminRecover(world: DbWorld, target: Person, evidence = REAL_EVIDENCE): Promise<void> {
  await actAsMe(world);
  await world.attempt(() => askAsUser(
    `select public.admin_recover_account($1, $2, $3) as r`,
    [target.id, `recovered-${randomUUID().slice(0, 8)}@example.com`, evidence],
  ));
}

When("I attempt to recover another admin's account to a new email", async function (this: DbWorld) {
  const other = await freshPerson(this, "another admin", "admin");
  await adminRecover(this, other);
});

When("I attempt an admin recovery", async function (this: DbWorld) {
  await meOrNew(this, "admin", { scopes: ["platform"] });
  await adminRecover(this, await personOrNew(this, "recovery target", "learner"));
});

When("I attempt an admin recovery with the evidence {string}", async function (this: DbWorld, evidence: string) {
  await meOrNew(this, "admin", { scopes: ["platform"] });
  await adminRecover(this, await personOrNew(this, "recovery target", "learner"), evidence);
});

Then("a recovery with a real description of what was checked succeeds", async function (this: DbWorld) {
  await adminRecover(this, personNamed(this, "recovery target"));
  assertSucceeded(this);
  st(this).evidence = REAL_EVIDENCE;
});

Then("the audit row names me, the target and the evidence", async function (this: DbWorld) {
  const rows = await askAsService(
    `select reason from public.audit_log
      where action = 'recovery.admin_approved' and actor_id = $1 and entity_id = $2`,
    [me(this).id, personNamed(this, "recovery target").id],
  );
  assert.equal(rows.length, 1, `expected one recovery.admin_approved audit row naming me and the target, found ${rows.length}`);
  assert.equal(rows[0]!.reason, st(this).evidence, "the audit row does not carry the evidence");
});

When("I attempt to recover my own account", async function (this: DbWorld) {
  const self = await meOrNew(this, "admin", { scopes: ["platform"] });
  await adminRecover(this, self);
});

/* ═══════════════════════════════════════════════════════════════════════
 *  PHONE VERIFICATION
 * ═══════════════════════════════════════════════════════════════════════ */

Given("OTP delivery is in dry-run mode", function (this: DbWorld) {
  // Dry run means the code goes to the console rather than a handset, so a
  // test may hold it. This world holds it by generating it itself — no SMS
  // provider is reached from here in any mode.
  st(this).otp = undefined;
});

/**
 * The spec's fixed number is shared by every scenario: unverify anyone
 * outside this one who holds it, and age their recent challenges out of the
 * per-number window. (See the header.)
 */
async function freeNumber(world: DbWorld, phone: string): Promise<void> {
  const ours = [...spec(world).people.values()].map((p) => p.id);
  await askAsService(
    `with unverified as (
       -- phone itself is unique on profiles (002), not only once verified (013)
       update public.profiles set phone = null, phone_verified = false
        where phone = $1 and not (id = any($2::uuid[])) returning 1
     )
     update public.phone_verifications set created_at = created_at - interval '2 hours'
      where phone = $1 and created_at > now() - interval '1 hour' and not (user_id = any($2::uuid[]))`,
    [phone, ours],
  );
}

/** request_phone_otp as `who`, the way sendOtp does (otp/service.ts:38-51). */
async function requestCode(world: DbWorld, who: string, phone: string, code: string): Promise<void> {
  await actAs(world, who);
  await world.attempt(() => askAsUser(`select public.request_phone_otp($1, $2, 600) as r`, [phone, phoneOtpHash(phone, code)]));
}

async function verifyCode(world: DbWorld, who: string, phone: string, code: string): Promise<void> {
  await actAs(world, who);
  await world.attempt(() => asTheAppReadsIt(askAsUser(`select public.verify_phone_otp($1, $2) as r`, [phone, phoneOtpHash(phone, code)])));
}

async function myRequest(world: DbWorld, typed: string): Promise<void> {
  const phone = normalisePhone(typed);
  assert.ok(phone, `the product refuses to normalise "${typed}"`);
  await freeNumber(world, phone);
  const code = sixDigits();
  st(world).otp = { flow: "phone", phone, code };
  await requestCode(world, me(world).key, phone, code);
  if (!world.lastError) st(world).otp!.challengeId = String(json(world.lastRows[0]?.r).id);
}

When("I request a code for {string}", async function (this: DbWorld, typed: string) {
  await myRequest(this, typed);
});

When("I request a code for that number", async function (this: DbWorld) {
  const otp = st(this).otp;
  assert.ok(otp, "no number in play");
  await myRequest(this, otp.phone);
});

Then("the number is normalised to {string}", async function (this: DbWorld, expected: string) {
  assertSucceeded(this);
  const rows = await askAsService(`select phone from public.phone_verifications where id = $1 and user_id = $2`, [st(this).otp!.challengeId, me(this).id]);
  assert.equal(rows[0]?.phone, expected, `the challenge was stored for ${String(rows[0]?.phone)}`);
});

Then("no code is returned in the response", function (this: DbWorld) {
  const r = json(this.lastRows[0]?.r);
  const code = st(this).otp!.code;
  assert.deepEqual(Object.keys(r).sort(), ["expires_in_seconds", "id", "sends_remaining"], `the response carries ${JSON.stringify(Object.keys(r))}`);
  assert.ok(!Object.values(r).some((v) => String(v) === code), "the response carries the code");
});

When("I submit the correct code", async function (this: DbWorld) {
  const otp = st(this).otp!;
  await verifyCode(this, me(this).key, otp.phone, otp.code);
});

Then("my profile shows phone_verified true", async function (this: DbWorld) {
  assertSucceeded(this);
  await actAsMe(this);
  // The read the mentor route makes (register/mentor/route.ts:24 → identity.getProfile).
  const rows = await askAsUser(`select phone, phone_verified from public.profiles where id = $1`, [me(this).id]);
  assert.equal(rows.length, 1, "I cannot read my own profile");
  assert.equal(rows[0]!.phone_verified, true, "phone_verified is not true");
  assert.equal(rows[0]!.phone, st(this).otp!.phone);
});

Then("I can apply to become a mentor", async function (this: DbWorld) {
  // The gate itself is register/mentor/route.ts:26 (`profile.phoneVerified`),
  // read above. Behind it the route calls request_mentor_role (125), which
  // must now take me — a pending mentor membership, added beside the learner one.
  await flagOn(this, "enableMentorRoleSelfRequest");
  await actAsMe(this);
  await this.attempt(() => askAsUser(`select public.request_mentor_role() as r`));
  assertSucceeded(this);
  const rows = await askAsService(
    `select role, status from public.role_memberships where user_id = $1 order by role`, [me(this).id],
  );
  assert.deepEqual(rows.map((r) => `${String(r.role)}:${String(r.status)}`), ["learner:active", "mentor:pending"]);
});

When("I request a code", async function (this: DbWorld) {
  await myRequest(this, randomMobile());
  assertSucceeded(this);
});

Then("the stored challenge holds only a hash", async function (this: DbWorld) {
  const otp = st(this).otp!;
  const [row] = await askAsService(`select code_hash from public.phone_verifications where id = $1`, [otp.challengeId]);
  const stored = String(row?.code_hash);
  assert.match(stored, /^[0-9a-f]{64}$/, `the stored value is not a sha-256 hex digest: ${stored}`);
  assert.equal(stored, phoneOtpHash(otp.phone, otp.code), "the stored value is not the hash of this code");
});

Then("the plaintext code appears nowhere in the database", async function (this: DbWorld) {
  const otp = st(this).otp!;
  const self = me(this);
  // Every text column of the challenge, and everything written about me alongside it.
  const rows = await askAsService(
    `select 'challenge' as source, phone || ' ' || code_hash as text from public.phone_verifications where user_id = $1::uuid
     union all
     select 'audit', coalesce(action, '') || ' ' || coalesce(reason, '') || ' ' || coalesce(metadata::text, '')
       from public.audit_log where actor_id = $1::uuid or entity_id = $1::uuid::text
     union all
     select 'notification', row_to_json(n)::text from public.notification_log n where n.user_id = $1::uuid`,
    [self.id],
  );
  const leaks = rows.filter((r) => String(r.text).includes(otp.code));
  assert.deepEqual(leaks.map((r) => r.source), [], `the plaintext code ${otp.code} is stored`);
  // And not even its owner can read the challenge row (013: no client read).
  await actAsMe(this);
  const visible = await askAsUser(`select id from public.phone_verifications where id = $1`, [otp.challengeId]);
  assert.equal(visible.length, 0, "the challenge row is readable by a client");
});

Given("I have requested {int} codes for {string} within the hour", async function (this: DbWorld, n: number, typed: string) {
  for (let i = 0; i < n; i++) {
    await myRequest(this, typed);
    assertSucceeded(this);
  }
});

When("I request a fourth", async function (this: DbWorld) {
  const otp = st(this).otp!;
  await requestCode(this, me(this).key, otp.phone, sixDigits());
});

When("a different account requests a code for the same number", async function (this: DbWorld) {
  await freshPerson(this, "a different account", "learner");
  await requestCode(this, "a different account", st(this).otp!.phone, sixDigits());
});

Then("it is also rejected", function (this: DbWorld) {
  assertRefused(this, "OTP_RATE_LIMITED");
});

Given("a code has been issued", async function (this: DbWorld) {
  await myRequest(this, randomMobile());
  assertSucceeded(this);
});

When("I submit {int} incorrect codes", async function (this: DbWorld, n: number) {
  const otp = st(this).otp!;
  for (let i = 1; i <= n; i++) {
    await verifyCode(this, me(this).key, otp.phone, otherCode(otp.code, i));
    assertRefused(this, "OTP_INCORRECT");
  }
});

Then("the correct code no longer works until a new one is requested", async function (this: DbWorld) {
  const otp = st(this).otp!;
  await verifyCode(this, me(this).key, otp.phone, otp.code);
  assertRefused(this, "OTP_TOO_MANY_ATTEMPTS");
  // On QA the whole scenario is ONE rolled-back transaction, so `now()` is the
  // same for the old and the new code and "the latest code" was a tie — the
  // exhausted one could win (12 Oct, QA only). Real requests are separate
  // transactions; age the first code a minute, as real time would.
  await askAsService(
    `update public.phone_verifications set created_at = created_at - interval '1 minute' where id = $1`,
    [otp.challengeId],
  );
  const fresh = sixDigits();
  await requestCode(this, me(this).key, otp.phone, fresh);
  assertSucceeded(this);
  await verifyCode(this, me(this).key, otp.phone, fresh);
  assertSucceeded(this);
});

Given("a code was issued more than {int} minutes ago", async function (this: DbWorld, minutes: number) {
  await myRequest(this, randomMobile());
  assertSucceeded(this);
  await askAsService(
    `update public.phone_verifications
        set created_at = now() - make_interval(mins => $2 + 1), expires_at = now() - interval '1 minute'
      where id = $1`,
    [st(this).otp!.challengeId, minutes],
  );
});

When("I submit it", async function (this: DbWorld) {
  const otp = st(this).otp!;
  await verifyCode(this, me(this).key, otp.phone, otp.code);
});

Given("another account has already verified {string}", async function (this: DbWorld, typed: string) {
  const phone = normalisePhone(typed)!;
  await freeNumber(this, phone);
  await freshPerson(this, "another account", "learner");
  const code = sixDigits();
  await requestCode(this, "another account", phone, code);
  assertSucceeded(this);
  await verifyCode(this, "another account", phone, code);
  assertSucceeded(this);
  st(this).otp = { flow: "phone", phone, code };
  await actAsMe(this);
});

Then("the database refuses a second verified row for that number", async function (this: DbWorld) {
  // As the owner, past every function: only the unique indexes stand in the
  // way — 013's partial one-verified-phone index and 002's `phone unique`,
  // either of which Postgres may check first.
  await this.attempt(() => askAsService(
    `update public.profiles set phone = $2, phone_verified = true where id = $1 returning id`,
    [me(this).id, st(this).otp!.phone],
  ));
  assertRefused(this, "23505");
  assert.match(String(this.lastError), /idx_profiles_one_verified_phone|profiles_phone_key/, `refused, but not by a phone index: ${this.lastError}`);
});

When("I verify my number", async function (this: DbWorld) {
  await myRequest(this, randomMobile());
  assertSucceeded(this);
  const otp = st(this).otp!;
  await verifyCode(this, me(this).key, otp.phone, otp.code);
  assertSucceeded(this);
});

Then("an audit row records the action {string}", async function (this: DbWorld, action: string) {
  const rows = await askAsService(
    `select metadata from public.audit_log where action = $1 and actor_id = $2::uuid and entity_id = $2::uuid::text`,
    [action, me(this).id],
  );
  assert.equal(rows.length, 1, `expected one ${action} audit row for me, found ${rows.length}`);
  st(this).last = json(rows[0]!.metadata);
});

Then("it records only the last {int} digits, never the full number", async function (this: DbWorld, n: number) {
  const phone = st(this).otp!.phone;
  const meta = st(this).last ?? {};
  assert.equal(meta.phone_last4, phone.slice(-n), `the audit row records ${JSON.stringify(meta)}`);
  const text = JSON.stringify(meta);
  assert.ok(!text.includes(phone.slice(-10)), `the audit row carries the full number: ${text}`);
});

/* ═══════════════════════════════════════════════════════════════════════
 *  SAFETY
 * ═══════════════════════════════════════════════════════════════════════ */

const DETAIL = "Repeatedly asked for my phone number in the class chat.";

async function fileReport(world: DbWorld, reported: Person, session: string | null): Promise<void> {
  await actAsMe(world);
  await world.attempt(() => askAsUser(
    `select public.file_safety_report($1, $2, 'harassment', $3) as r`, [reported.id, session, DETAIL],
  ));
}

Given("I attended a session", async function (this: DbWorld) {
  await meOrNew(this, "learner");
  const cls = await makeClass(this, { pricePaise: 0, capacity: 5 });
  await freshPerson(this, "the participant", "learner");
  await giveSeat(this, "me", cls);
  await giveSeat(this, "the participant", cls);
});

When("I report a participant with a category and detail", async function (this: DbWorld) {
  await fileReport(this, personNamed(this, "the participant"), spec(this).currentClass);
  assertSucceeded(this);
  st(this).reports.push(String(json(this.lastRows[0]?.r).report_id));
});

Then("an admin case is created with session, timestamp and reporter", async function (this: DbWorld) {
  await personOrNew(this, "safety admin", "admin", { scopes: ["safety"] });
  await actAs(this, "safety admin");
  const rows = await askAsUser(
    `select session_id, created_at, reporter_id, reported_id, status from public.safety_reports where id = $1`, [st(this).reports[0]],
  );
  assert.equal(rows.length, 1, "the safety admin cannot see the case");
  const r = rows[0]!;
  assert.equal(r.session_id, spec(this).currentClass, "the case does not name the session");
  assert.ok(r.created_at, "the case has no timestamp");
  assert.equal(r.reporter_id, me(this).id, "the case does not name the reporter");
  assert.equal(r.status, "open");
});

Then("the reported party is not told who reported them", async function (this: DbWorld) {
  const reported = await actAs(this, "the participant");
  const visible = await askAsUser(`select reporter_id from public.safety_reports where id = $1`, [st(this).reports[0]]);
  assert.equal(visible.length, 0, "the reported party can read the report, and with it the reporter");
  const told = await askAsService(
    `select payload::text as p from public.notification_log
      where user_id = $1::uuid and (entity_id = $2::text or payload::text like '%' || $3::text || '%')`,
    [reported.id, st(this).reports[0], me(this).id],
  );
  assert.equal(told.length, 0, "the reported party was sent a notification about the report or naming the reporter");
});

When("I report myself", async function (this: DbWorld) {
  const self = await meOrNew(this, "learner");
  await fileReport(this, self, null);
});

When("I report someone from a session I never joined", async function (this: DbWorld) {
  const cls = await makeClass(this, { pricePaise: 0, capacity: 5 }, "someone else's class");
  const someone = await freshPerson(this, "someone", "learner");
  await giveSeat(this, someone.key, cls);
  await fileReport(this, someone, cls);
});

/** A block, written the way the repository writes it (safety.ts:83-88). */
async function block(world: DbWorld, blocker: string, blocked: string): Promise<void> {
  const b = await actAs(world, blocker);
  await world.attempt(() => askAsUser(
    `insert into public.user_blocks (blocker_id, blocked_id, reason) values ($1, $2, 'spec: keep us apart') returning blocker_id`,
    [b.id, personNamed(world, blocked).id],
  ));
  assertSucceeded(world);
}

/** A seat in a free class, as the free-class path writes it (sessions.ts enrol). */
function enrol(world: DbWorld, who: string, cls: string): () => Promise<Rows> {
  return async () => {
    const p = await actAs(world, who);
    return askAsUser(
      `insert into public.session_participants (session_id, user_id, seat_status) values ($1, $2, 'confirmed') returning user_id`,
      [cls, p.id],
    );
  };
}

Given("I block a mentor", async function (this: DbWorld) {
  await meOrNew(this, "learner");
  await makeClass(this, { pricePaise: 0, capacity: 5, partner: "the mentor" });
  await block(this, "me", "the mentor");
});

When("I attempt to enrol in their session by posting directly to the API", async function (this: DbWorld) {
  await this.attempt(enrol(this, "me", spec(this).currentClass!));
  // Refused for the right reason, or the generic Then below would pass on any refusal.
  if (this.lastError && refusalCode(this.lastError) !== "BLOCKED") {
    throw new Error(`the enrolment was refused, but not by the block: ${this.lastError}`);
  }
});

Given("a learner blocked a mentor", async function (this: DbWorld) {
  // The learner teaches a class too (one human, two roles), so "neither can
  // enrol in the other's session" has a session of theirs to try.
  await freshPerson(this, "the learner", "partner", { name: "the learner" });
  await freshPerson(this, "the mentor", "partner", { name: "the mentor" });
  await block(this, "the learner", "the mentor");
});

Then("the mentor cannot invite that learner to a pool", async function (this: DbWorld) {
  const creator = await freshPerson(this, "pool creator", "learner");
  const mentor = personNamed(this, "the mentor");
  const learner = personNamed(this, "the learner");
  const [pool] = await askAsService(
    `insert into public.campaigns (originator_id, title, vertical_key, per_learner_paise, viability_paise, floor_learners, status, expires_at)
     values ($1, 'Spec pool for a block', 'bpsc', 10000, 30000, 3, 'gathering_learners', now() + interval '14 days') returning id`,
    [creator.id],
  );
  // A member, because membership is the permission to invite (campaigns/service.ts:196-198).
  await askAsService(
    `insert into public.campaign_members (campaign_id, user_id, invite_depth) values ($1, $2, 0), ($1, $3, 0)`,
    [pool!.id, creator.id, mentor.id],
  );
  const id = randomUUID();
  await actAs(this, "the mentor");
  await this.attempt(() => askAsUser(
    `insert into public.campaign_invites (id, campaign_id, token, inviter_id, invitee_id, status, depth, expires_at)
     values ($1, $2, $3, $4, $5, 'sent', 1, now() + interval '14 days') returning id`,
    [id, pool!.id, randomUUID().replace(/-/g, ""), mentor.id, learner.id],
  ));
  const made = await askAsService(`select 1 from public.campaign_invites where id = $1`, [id]);
  assert.notEqual(this.lastError, null, `the mentor's pool invite to the learner who blocked them was accepted (${made.length} row written)`);
});

Then("neither can enrol in the other's session", async function (this: DbWorld) {
  const mentorsClass = await makeClass(this, { pricePaise: 0, capacity: 5, partner: "the mentor" }, "the mentor's class");
  const learnersClass = await makeClass(this, { pricePaise: 0, capacity: 5, partner: "the learner" }, "the learner's class");
  await attemptAll(this, [
    { label: "the learner into the mentor's class", run: enrol(this, "the learner", mentorsClass) },
    { label: "the mentor into the learner's class", run: enrol(this, "the mentor", learnersClass) },
  ]);
  assertRefused(this, "BLOCKED");
});

/** Reports against `mentor`, written as the owner: `upheld` / `dismissed` / `open`. Returns their ids. */
async function reportsAgainst(world: DbWorld, mentor: Person, statuses: string[], ageDays = 10): Promise<string[]> {
  const reporter = await personOrNew(world, "a reporter", "learner");
  const rows = await askAsService(
    `insert into public.safety_reports (reporter_id, reported_id, category, detail, status, resolution, resolved_at, created_at)
     select $1, $2, 'harassment', $3, s, case when s = 'open' then null else 'decided earlier' end,
            case when s = 'open' then null else now() end, now() - make_interval(days => $5)
       from unnest($4::text[]) with ordinality as t(s, n)
     returning id`,
    [reporter.id, mentor.id, DETAIL, statuses, ageDays],
  );
  return rows.map((r) => String(r.id));
}

async function resolveReport(world: DbWorld, report: string, outcome: "upheld" | "dismissed"): Promise<void> {
  await personOrNew(world, "safety admin", "admin", { scopes: ["safety"] });
  await actAs(world, "safety admin");
  await world.attempt(() => askAsUser(
    `select public.resolve_safety_report($1, $2, $3) as r`, [report, outcome, `Reviewed the recording: ${outcome}.`],
  ));
}

async function mentorStatus(world: DbWorld, key: string): Promise<{ mentor: string | undefined; learner: string | undefined }> {
  const rows = await askAsService(`select role, status from public.role_memberships where user_id = $1`, [personNamed(world, key).id]);
  const of = (role: string) => rows.find((r) => r.role === role)?.status as string | undefined;
  return { mentor: of("mentor"), learner: of("learner") };
}

Given("a mentor has {int} upheld reports within {int} days", async function (this: DbWorld, n: number, days: number) {
  const mentor = await freshPerson(this, "the mentor", "partner");
  await reportsAgainst(this, mentor, Array(n).fill("upheld"), Math.max(1, days - 30));
  st(this).reports = await reportsAgainst(this, mentor, ["open"], 1);
});

When("an admin upholds a third", async function (this: DbWorld) {
  await resolveReport(this, st(this).reports[0]!, "upheld");
  assertSucceeded(this);
  st(this).last = json(this.lastRows[0]?.r);
});

Then("their mentor membership status becomes {string}", async function (this: DbWorld, status: string) {
  const s = await mentorStatus(this, "the mentor");
  assert.equal(s.mentor, status, `the mentor membership is ${String(s.mentor)}`);
  // Suspending the mentor role takes nothing else: the learner identity stays.
  assert.equal(s.learner, "active", `the learner membership became ${String(s.learner)}`);
});

Then("the suspension happens in the same transaction as the decision", async function (this: DbWorld) {
  // The deciding call itself reports the suspension it made, and its audit
  // row records it — nothing ran between the decision and the status.
  assert.equal(st(this).last?.mentor_suspended, true, `the decision returned ${JSON.stringify(st(this).last)}`);
  const rows = await askAsService(
    `select metadata from public.audit_log where action = 'safety.upheld' and entity_id = $1`, [st(this).reports[0]],
  );
  assert.equal(rows.length, 1, "the decision wrote no audit row");
  assert.equal(json(rows[0]!.metadata).suspended, true, `the decision's audit row says ${JSON.stringify(rows[0]!.metadata)}`);
});

Given("a mentor has {int} upheld and {int} dismissed reports", async function (this: DbWorld, upheld: number, dismissed: number) {
  const mentor = await freshPerson(this, "the mentor", "partner");
  const open = await reportsAgainst(this, mentor, Array(upheld + dismissed).fill("open"), 1);
  // Through the RPC, dismissals FIRST: if a dismissal counted, the second
  // upholding would see 7 and suspend.
  for (const id of open.slice(0, dismissed)) { await resolveReport(this, id, "dismissed"); assertSucceeded(this); }
  for (const id of open.slice(dismissed)) { await resolveReport(this, id, "upheld"); assertSucceeded(this); }
});

Then("they are not suspended", async function (this: DbWorld) {
  const s = await mentorStatus(this, "the mentor");
  assert.equal(s.mentor, "active", `the mentor membership is ${String(s.mentor)}`);
});

Given("a safety report is open", async function (this: DbWorld) {
  const mentor = await freshPerson(this, "the mentor", "partner");
  st(this).reports = await reportsAgainst(this, mentor, ["open", "open"], 1);
});

When("an admin upholds or dismisses it with a reason", async function (this: DbWorld) {
  // Either way: one of the two open reports each.
  const [a, b] = st(this).reports;
  await resolveReport(this, a!, "upheld");
  assertSucceeded(this);
  await resolveReport(this, b!, "dismissed");
  assertSucceeded(this);
});

Then("the outcome and reason are recorded immutably", async function (this: DbWorld) {
  const read = async () => askAsService(
    `select id, status, resolution, resolved_by, resolved_at from public.safety_reports where id = any($1::uuid[]) order by status desc`,
    [st(this).reports],
  );
  const before = await read();
  assert.deepEqual(before.map((r) => r.status), ["upheld", "dismissed"]);
  for (const r of before) {
    assert.ok(r.resolution && r.resolved_at, `report ${String(r.id)} has no recorded reason or time`);
    assert.equal(r.resolved_by, personNamed(this, "safety admin").id);
  }
  // No client may rewrite a decision: there is no UPDATE policy (017), so a
  // direct update by the admin or the reporter changes nothing.
  for (const who of ["safety admin", "a reporter"]) {
    await actAs(this, who);
    await this.attempt(() => askAsUser(
      `update public.safety_reports set status = 'open', resolution = 'rewritten' where id = any($1::uuid[]) returning id`, [st(this).reports],
    ));
    assert.equal(this.lastRows.length, 0, `${who} rewrote a decided report`);
  }
  assert.deepEqual(await read(), before, "a decided report changed");
  const audits = await askAsService(
    `select count(*)::int as n from public.audit_log where entity_id = any($1::text[]) and action in ('safety.upheld', 'safety.dismissed')`,
    [st(this).reports],
  );
  assert.equal(Number(audits[0]?.n), 2, "each decision should have one audit row");
});

Then("a second resolution attempt is rejected with {string}", async function (this: DbWorld, code: string) {
  await resolveReport(this, st(this).reports[0]!, "dismissed");
  assertRefused(this, code);
});
