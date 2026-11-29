/**
 * ═══════════════════════════════════════════════════════════════════════
 *  HELPERS FOR AUTOMATING A @spec SCENARIO — people, flags, classes,
 *  refusals and sweeps, on both targets
 * ═══════════════════════════════════════════════════════════════════════
 *  `common-spec.steps.ts` turns these into the generic Gherkin steps. A
 *  domain step file (`<domain>.steps.ts`) imports them directly, so the
 *  domain's own phrasing can reuse the same arrangement without a second
 *  copy of how a person or a class is made. This file defines NO steps, so
 *  importing it can never introduce an ambiguous step definition.
 *
 *  ⚠️  PEOPLE ARE FRESH, ON BOTH TARGETS. A person is an `auth.users` row;
 *      `on_auth_user_created` (005) makes the profile and the learner
 *      membership, exactly as a real sign-up does. QA's owner role may write
 *      `auth.users`, and the row lives only inside the scenario's rolled-back
 *      transaction — measured, not assumed (11 Oct 2026). So a scenario never
 *      depends on what a seeded persona happens to hold today, never shares a
 *      rate-limit bucket with another scenario, and runs identically on PGlite
 *      and QA. Seeded personas are still available by name (`persona()`) for
 *      the scenario that genuinely needs one.
 *
 *  ⚠️  FLAGS ARE SCENARIO-SCOPED. On QA the change is inside the scenario's
 *      transaction and the rollback removes it. On PGlite every statement
 *      commits, so the original row is snapshotted and restored in `After` —
 *      otherwise one scenario's "flag is off" would leak into the next.
 */
import { createHash, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { After, Before } from "@cucumber/cucumber";
import {
  askAsAnon, askAsRole, askAsService, askAsUser, becomeService, becomeUser, ensurePersonas, target,
  type DbWorld, type Rows,
} from "./dbWorld";
import { resolvePersona } from "./personas";

/* ── Per-scenario state ─────────────────────────────────────────────────── */

export type PersonKind = "learner" | "partner" | "admin";

export interface Person {
  /** How steps refer to them: "me", "partner", "Asha" … (case-insensitive). */
  key: string;
  id: string;
  /** Display name as stored in `profiles.full_name`. */
  name: string;
  username: string;
  kind: PersonKind | "persona";
}

interface SpecState {
  /** Basename of the running feature file, e.g. `waitlist.feature`. */
  featureFile: string;
  people: Map<string, Person>;
  /** The person "I" refers to. */
  me: string | null;
  /** PGlite only: undo every flag change, newest first, after the scenario. */
  restores: (() => Promise<void>)[];
  classes: Map<string, string>;
  /** "the class" — the most recently made one. */
  currentClass: string | null;
}

const states = new WeakMap<DbWorld, SpecState>();

export function spec(world: DbWorld): SpecState {
  let s = states.get(world);
  if (!s) {
    s = { featureFile: "", people: new Map(), me: null, restores: [], classes: new Map(), currentClass: null };
    states.set(world, s);
  }
  return s;
}

Before(function (this: DbWorld, { pickle }) {
  states.delete(this);
  spec(this).featureFile = pickle.uri.split(/[\\/]/).pop() ?? "";
});

/**
 * Restore what this scenario changed. A failure here must FAIL the run, not
 * be swallowed: a flag left off on PGlite turns every later scenario that
 * reads it into a false result, which is worse than one red scenario.
 */
After(async function (this: DbWorld) {
  const s = states.get(this);
  if (!s) return;
  const restores = s.restores.splice(0).reverse();
  for (const undo of restores) await undo();
});

const norm = (key: string) => key.trim().toLowerCase();

/* ── People ─────────────────────────────────────────────────────────────── */

/** Every staff scope (023 / 112), as the seeded staff admin holds them. */
export const ALL_SCOPES = ["verification", "finance", "safety", "platform"] as const;

export interface PersonOptions {
  /** Display name; defaults to the key. */
  name?: string;
  /** Partner only: the track they hold a live credential in. Default `bpsc`. */
  domain?: string;
  /** Admin only. Default: all four. */
  scopes?: readonly string[];
}

/**
 * A new person, made the way the product makes one, known to the scenario
 * as `key`.
 *
 *   learner  sign-up only: profile, learner membership, learner profile
 *   partner  + an active mentor membership, a verified title and a LIVE
 *            credential in `domain` — so `is_verified_mentor` and
 *            `is_verified_in_domain` (and therefore `assert_can_publish_in`)
 *            both say yes. Still a learner too: approval ADDS a role.
 *   admin    + internal staff: `is_internal`, an allowlisted email domain, an
 *            admin membership granted by SOMEONE ELSE and the scopes. All
 *            three admin conditions in 005 are enforced, so all three are met.
 */
export async function freshPerson(
  world: DbWorld, key: string, kind: PersonKind = "learner", opts: PersonOptions = {},
): Promise<Person> {
  const s = spec(world);
  if (s.people.has(norm(key))) throw new Error(`[spec] the scenario already has someone called "${key}"`);

  const id = randomUUID();
  const name = opts.name ?? key;
  const short = id.replace(/-/g, "").slice(0, 12);
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 20) || "person";
  // The scenario's own id is in the address: PGlite scenarios share one schema
  // and a fixed address collides on profiles_email_key the second time round.
  const email = `${slug}-${short}@harness.local`;
  // A username, because every person-picker resolves by it — CLAUDE.md:
  // a null username is a person nobody else can find.
  const username = `h_${short}`;

  // The trigger makes the profile, so the username is a second statement.
  // (Statements are the cost on QA — ~300 ms a round trip — so the rows that
  // CAN share one statement do, below.)
  await askAsService(
    `insert into auth.users (id, email, raw_user_meta_data)
     values ($1, $2, jsonb_build_object('full_name', $3::text))`,
    [id, email, name],
  );

  if (kind === "learner") {
    await askAsService(`update public.profiles set username = $2 where id = $1`, [id, username]);
  }

  if (kind === "partner") {
    const domain = opts.domain ?? "bpsc";
    const title = `${domain.toUpperCase()} 2025 Qualifier`;
    // One statement: none of these tables has an INSERT trigger that reads
    // another of them (005 checks only the ADMIN role), so the sibling
    // CTEs not seeing each other's rows changes nothing.
    await askAsService(
      `with membership as (
         insert into public.role_memberships (user_id, role, status, onboarded_at)
         values ($1, 'mentor', 'active', now())
         on conflict (user_id, role) do update set status = 'active' returning 1
       ), mentor as (
         insert into public.mentor_profiles (user_id, verified_title, domain)
         values ($1, $2, $3) on conflict (user_id) do nothing returning 1
       ), credential as (
         insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class)
         values ($1, $3, $2, 'document') on conflict (user_id, domain) do nothing returning 1
       )
       update public.profiles set username = $4 where id = $1`,
      [id, title, domain, username],
    );
  }

  if (kind === "admin") {
    // Granted by somebody else, because self-granting is what 005 refuses.
    const grantor = await freshPerson(world, `${key} grantor`, "learner");
    // Internal, and on an allowlisted domain, BEFORE the membership — the
    // membership trigger reads both, and could not see them from a sibling CTE.
    await askAsService(
      `with allow as (
         insert into public.admin_email_domains (domain, note)
         values ('harness.local', 'db-world spec harness') on conflict (domain) do nothing returning 1
       )
       update public.profiles set is_internal = true, username = $2 where id = $1`,
      [id, username],
    );
    await askAsService(
      `with membership as (
         insert into public.role_memberships (user_id, role, status, granted_by)
         values ($1, 'admin', 'active', $2) returning 1
       )
       insert into public.admin_profiles (user_id, scopes, granted_by) values ($1, $3::text[], $2)`,
      [id, grantor.id, [...(opts.scopes ?? ALL_SCOPES)]],
    );
  }

  const person: Person = { key, id, name, username, kind };
  s.people.set(norm(key), person);
  world.ids.set(key, id);
  world.names.set(key, name);
  return person;
}

/**
 * A seeded persona (`mock-data/profiles.csv`), by username, known to the
 * scenario as `key` (default: the username). On QA it is the seeded row; on
 * PGlite the seed is loaded the first time a scenario asks.
 *
 * ⚠️  A PERSONA CARRIES WHATEVER QA HOLDS FOR THEM TODAY — classes, rate-limit
 *     buckets, flag overrides. Prefer `freshPerson` unless the scenario is
 *     ABOUT a seeded person.
 */
export async function persona(world: DbWorld, username: string, key = username): Promise<Person> {
  await ensurePersonas();
  const p = await resolvePersona((sql, params) => askAsService(sql, params ?? []), username);
  const person: Person = { key, id: p.id, name: p.fullName, username: p.username, kind: "persona" };
  spec(world).people.set(norm(key), person);
  world.ids.set(key, p.id);
  world.names.set(key, p.fullName);
  return person;
}

export function personNamed(world: DbWorld, key: string): Person {
  const p = spec(world).people.get(norm(key));
  if (!p) {
    const known = [...spec(world).people.keys()].join(", ") || "nobody yet";
    throw new Error(`[spec] no one called "${key}" in this scenario (known: ${known}) — create them in a Given first`);
  }
  return p;
}

/** The person `key`, creating a fresh one of `kind` if the scenario has none yet. */
export async function personOrNew(world: DbWorld, key: string, kind: PersonKind, opts: PersonOptions = {}): Promise<Person> {
  return spec(world).people.get(norm(key)) ?? freshPerson(world, key, kind, opts);
}

/** Become `key` for every statement after this — RLS sees them as `auth.uid()`. */
export async function actAs(world: DbWorld, key: string): Promise<Person> {
  const p = personNamed(world, key);
  await becomeUser(p.id);
  return p;
}

/** Make a fresh person, call them "me", and sign in as them. */
export async function iAm(world: DbWorld, kind: PersonKind, opts: PersonOptions = {}): Promise<Person> {
  const p = await freshPerson(world, "me", kind, { ...opts, name: opts.name ?? `spec ${kind}` });
  spec(world).me = p.key;
  await becomeUser(p.id);
  return p;
}

/** "I" — throws if no step established who that is. */
export function me(world: DbWorld): Person {
  const key = spec(world).me;
  if (!key) throw new Error("[spec] this scenario never said who \"I\" am — add a Given such as \"I am a signed-in learner\"");
  return personNamed(world, key);
}

/** Sign back in as "me" (after a step that acted as somebody else). */
export async function actAsMe(world: DbWorld): Promise<Person> {
  const p = me(world);
  await becomeUser(p.id);
  return p;
}

/* ── Feature flags ──────────────────────────────────────────────────────── */

export interface FlagSetting {
  rollout?: "none" | "listed" | "all";
  /** `null` inherits the master; `undefined` leaves the column as it is. */
  learner?: boolean | null;
  mentor?: boolean | null;
  anonymous?: boolean | null;
}

interface FlagRow {
  key: string;
  rollout: string;
  learner_enabled: boolean | null;
  mentor_enabled: boolean | null;
  anonymous_enabled: boolean | null;
  parent_key: string | null;
}

async function flagRow(key: string): Promise<FlagRow> {
  const [row] = await askAsService(
    `select key, rollout, learner_enabled, mentor_enabled, anonymous_enabled, parent_key
       from public.feature_flags where key = $1`,
    [key],
  );
  if (!row) {
    throw new Error(`[spec] there is no feature flag "${key}" on ${target().name} — a spec naming a flag that does not exist is itself a finding`);
  }
  return row as unknown as FlagRow;
}

/**
 * Set a flag's own row for this scenario only, the way the resolver (169)
 * reads it:
 *
 *   rollout = 'none'   the kill switch, beats everything — "off"
 *   rollout = 'all'    on, subject to the audiences (null inherits the master)
 *   rollout = 'listed' only people with an ON override
 *
 * `enabled` is never written: `sync_flag_rollout` (125) derives it from
 * `rollout`, and a written value is discarded (the 177 trap in CLAUDE.md).
 * A per-user override (034) still wins for that user; fresh people have none.
 */
export async function setFlag(world: DbWorld, key: string, to: FlagSetting, known?: FlagRow): Promise<void> {
  const before = known ?? await flagRow(key);
  const pick = <T>(next: T | undefined, current: T) => (next === undefined ? current : next);
  await askAsService(
    `update public.feature_flags
        set rollout = $2, learner_enabled = $3, mentor_enabled = $4, anonymous_enabled = $5
      where key = $1`,
    [
      key,
      pick(to.rollout, before.rollout),
      pick(to.learner, before.learner_enabled),
      pick(to.mentor, before.mentor_enabled),
      pick(to.anonymous, before.anonymous_enabled),
    ],
  );
  if (target().name === "pglite") {
    spec(world).restores.push(async () => {
      await askAsService(
        `update public.feature_flags
            set rollout = $2, learner_enabled = $3, mentor_enabled = $4, anonymous_enabled = $5
          where key = $1`,
        [key, before.rollout, before.learner_enabled, before.mentor_enabled, before.anonymous_enabled],
      );
    });
  }
}

/**
 * On for everyone: `rollout = 'all'`, every audience inheriting the master —
 * and every ANCESTOR too, because a parent resolving off suppresses the leaf
 * (164/169). "The flag is on" has to mean the flag resolves on.
 */
export async function flagOn(world: DbWorld, key: string): Promise<void> {
  const chain: FlagRow[] = [];
  let at: string | null = key;
  while (at && chain.length < 10) {
    const row = await flagRow(at);
    chain.push(row);
    at = row.parent_key;
  }
  for (const row of chain) {
    await setFlag(world, row.key, { rollout: "all", learner: null, mentor: null, anonymous: null }, row);
  }
}

/** Off for everyone: the kill switch, `rollout = 'none'` (not `enabled = false`). */
export async function flagOff(world: DbWorld, key: string): Promise<void> {
  await setFlag(world, key, { rollout: "none" });
}

/** What the resolver answers for `key` as the person `who` (null = signed out) in `role`. */
export async function flagResolves(world: DbWorld, key: string, who: string | null, role?: string): Promise<boolean> {
  if (who) await actAs(world, who); else await becomeUser(null);
  const rows = who
    ? await askAsUser(`select enabled from public.feature_flags_for_current_user($1) where key = $2`, [role ?? null, key])
    : await askAsAnon(`select enabled from public.feature_flags_for_current_user($1) where key = $2`, [role ?? null, key]);
  return rows[0]?.enabled === true;
}

/* ── Classes, seats ─────────────────────────────────────────────────────── */

export interface ClassOptions {
  /** Integer paise. 0 = free. Default 49900 (₹499). */
  pricePaise?: number;
  /** Minutes from now. Default three days. */
  startsInMinutes?: number;
  capacity?: number;
  /** Learner floor; capped at the capacity (sessions_capacity_ge_floor). */
  floor?: number;
  vertical?: string;
  title?: string;
  durationMinutes?: number;
  /** Person key of who teaches it. Default `partner`, made if missing. */
  partner?: string;
}

export const DAY_MINUTES = 24 * 60;

/**
 * A scheduled class, written as the owner — RLS and 256/260's direct-write
 * guards do not apply to the owner, but every other trigger does (capacity,
 * commitment limits, schedule clashes), so the fixture still has to be a
 * class the product could hold. Its partner is a fresh verified Learning
 * Partner with a live credential in the class's track.
 *
 * Known to the scenario as `name` (default "class"), and as "the class".
 */
export async function makeClass(world: DbWorld, opts: ClassOptions = {}, name = "class"): Promise<string> {
  const s = spec(world);
  const vertical = opts.vertical ?? "bpsc";
  const partner = await personOrNew(world, opts.partner ?? "partner", "partner", {
    name: "the Learning Partner", domain: vertical,
  });
  const capacity = opts.capacity ?? 10;
  const id = randomUUID();
  await askAsService(
    `insert into public.sessions
       (id, mentor_id, title, vertical_key, scheduled_at, duration_minutes, timezone,
        price_paise, capacity, floor_learners, status)
     values ($1, $2, $3, $4, now() + make_interval(mins => $5), $6, 'Asia/Kolkata',
             $7, $8, $9, 'scheduled')`,
    [
      id, partner.id, opts.title ?? `Spec class ${id.slice(0, 8)}`, vertical,
      opts.startsInMinutes ?? 3 * DAY_MINUTES, opts.durationMinutes ?? 60,
      opts.pricePaise ?? 49900, capacity, Math.min(opts.floor ?? 1, capacity),
    ],
  );
  s.classes.set(norm(name), id);
  s.currentClass = id;
  world.ids.set(name, id);
  return id;
}

/** "the class", or a named one. */
export function classId(world: DbWorld, name?: string): string {
  const s = spec(world);
  const id = name ? s.classes.get(norm(name)) : s.currentClass;
  if (!id) throw new Error(`[spec] no ${name ? `class called "${name}"` : "class"} in this scenario — make one in a Given first`);
  return id;
}

/** A seat for `who` (person key), written as the owner. The capacity trigger (108) still applies. */
export async function giveSeat(
  world: DbWorld, who: string, cls = classId(world), status: "confirmed" | "reserved" = "confirmed",
): Promise<void> {
  await askAsService(
    `insert into public.session_participants (session_id, user_id, seat_status) values ($1, $2, $3)`,
    [cls, personNamed(world, who).id, status],
  );
}

/** Fill every remaining seat with fresh learners called `<prefix> 1`, `<prefix> 2` … */
export async function fillClass(world: DbWorld, cls = classId(world), prefix = "seat holder"): Promise<string[]> {
  const [row] = await askAsService(`select public.session_seats_left($1) as left`, [cls]);
  const left = Number(row?.left ?? 0);
  const keys: string[] = [];
  for (let i = 1; i <= left; i++) {
    const key = `${prefix} ${spec(world).people.size + 1}`;
    await freshPerson(world, key, "learner");
    await giveSeat(world, key, cls);
    keys.push(key);
  }
  return keys;
}

/* ── Outcomes: success, refusal, and refusal by code ────────────────────── */

/**
 * The application code a refusal carries: `SESSION_FULL: 3 of 3 seats are
 * taken` → `SESSION_FULL`. Every `raise exception 'CODE…'` in the
 * migrations leads with one, and `src/lib/api/codes.ts` maps the same codes
 * to HTTP statuses.
 */
export function refusalCode(message: string | null): string | null {
  if (!message) return null;
  return /^([A-Z][A-Z0-9_]{2,})\b/.exec(message.trim())?.[1] ?? null;
}

/** A SQLSTATE such as 23505 (unique) or 23514 (check), rather than an app code. */
const SQLSTATE = /^(?:[0-9]{2}|P0)[0-9A-Z]{3}$/;

/**
 * Assert the last attempt was refused — and, when `expected` is given, for
 * that reason: an application code (`FEATURE_DISABLED`) compared with the
 * message's leading code, or a SQLSTATE (`23505`) compared with the error's.
 */
export function assertRefused(world: DbWorld, expected?: string): void {
  assert.notEqual(
    world.lastError, null,
    `expected a refusal${expected ? ` with ${expected}` : ""}, but it succeeded (rows: ${JSON.stringify(world.lastRows).slice(0, 300)})`,
  );
  if (!expected) return;
  if (SQLSTATE.test(expected)) {
    assert.equal(world.lastErrorCode, expected, `expected SQLSTATE ${expected}, got ${world.lastErrorCode}: ${world.lastError}`);
    return;
  }
  assert.equal(
    refusalCode(world.lastError), expected,
    `expected the refusal code ${expected}, got: ${world.lastError} (SQLSTATE ${world.lastErrorCode})`,
  );
}

export function assertSucceeded(world: DbWorld): void {
  assert.equal(world.lastError, null, `expected success, got: ${world.lastError} (SQLSTATE ${world.lastErrorCode})`);
}

export interface Attempt {
  label: string;
  run: () => Promise<Rows>;
}

/**
 * Several attempts that a single Then must judge together ("a phone number
 * OR an off-platform handle"). If every attempt was refused with the same
 * code, that refusal stands as `lastError`. Otherwise `lastError` becomes a
 * `MIXED_OUTCOMES: …` line naming each attempt's outcome — so a Then
 * expecting one code fails and says which attempt broke the rule, instead of
 * silently judging only the last one.
 */
export async function attemptAll(world: DbWorld, attempts: Attempt[]): Promise<void> {
  const outcomes: { label: string; error: string | null; code: string | null }[] = [];
  for (const a of attempts) {
    await world.attempt(a.run);
    outcomes.push({ label: a.label, error: world.lastError, code: world.lastErrorCode });
  }
  const codes = new Set(outcomes.map((o) => refusalCode(o.error) ?? o.code ?? (o.error ? "UNCODED" : "SUCCEEDED")));
  const first = outcomes[0];
  if (first && first.error && codes.size === 1) {
    world.lastError = first.error;
    world.lastErrorCode = first.code;
    return;
  }
  if (first && !first.error && codes.size === 1) {
    world.lastError = null;
    world.lastErrorCode = null;
    return;
  }
  world.lastRows = [];
  world.lastErrorCode = null;
  world.lastError = `MIXED_OUTCOMES: ${outcomes
    .map((o) => `${o.label} → ${o.error ? o.error : "SUCCEEDED"}`).join("; ")}`;
}

/* ── Sweeps ─────────────────────────────────────────────────────────────── */

type Sweep = { label: string; run: (world: DbWorld) => Promise<void> };
const sweeps = new Map<string, Sweep[]>();

/**
 * "When the sweep runs" means a different job in each feature — the waitlist
 * expiry, the dispute escalation, the reconciliation pass. One step text can
 * have only one definition, so a domain file REGISTERS what the sweep is for
 * its feature file, and the generic step runs exactly those.
 */
export function registerSweep(featureFile: string, label: string, run: (world: DbWorld) => Promise<void>): void {
  const list = sweeps.get(featureFile) ?? [];
  list.push({ label, run });
  sweeps.set(featureFile, list);
}

export async function runSweeps(world: DbWorld): Promise<void> {
  const file = spec(world).featureFile;
  const list = sweeps.get(file);
  if (!list?.length) {
    throw new Error(`[spec] "the sweep runs" has nothing registered for ${file} — call registerSweep("${file}", …) in its steps file`);
  }
  for (const s of list) await s.run(world);
}

/** Call a definer the way `serviceStore()` does: no subject, role `service_role`. */
export async function askAsPlatform(sql: string, params: unknown[] = []): Promise<Rows> {
  await becomeService();
  return askAsRole("service_role", sql, params);
}

/* ── Small things several domains need ──────────────────────────────────── */

/**
 * The fingerprint `ask_question` / `ask_prejoin_question` (065) store:
 * sha256 of the lower-cased, whitespace-collapsed, trimmed body. Computed
 * here so an arrangement need not call pgcrypto, which Supabase keeps in the
 * `extensions` schema. (ASCII bodies only — `lower()` and `toLowerCase()`
 * agree there.)
 */
export function questionFingerprint(body: string): string {
  return createHash("sha256").update(body.trim().replace(/\s+/g, " ").toLowerCase()).digest("hex");
}
