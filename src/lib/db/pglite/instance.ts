/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE PGLITE BRIDGE — one Postgres, in this process, for UI and API
 * ═══════════════════════════════════════════════════════════════════════
 *  `DB_DRIVER=mock` gives real HTTP and a simulated policy engine.
 *  `DB_DRIVER=supabase` gives real everything and needs a cloud project.
 *  This is the third option: REAL Postgres 18.3, real policies, real
 *  triggers, real CHECK constraints — in-process, no Docker, no account.
 *
 *  The app is not told. Route handlers and repositories keep calling
 *  `store()`, the client keeps looking like the Supabase SDK, and
 *  underneath every call becomes parameterised SQL against the same 168
 *  migrations `npm run test:db` validates.
 *
 *  ─── WHY THIS IS WORTH THE TROUBLE ─────────────────────────────────────
 *  The mock driver cannot enforce RLS; it can only simulate it, and the
 *  simulation is mine. Migration 162's bug — a cohort administrator
 *  reading `payment_orders` — existed precisely because the mock said yes
 *  where Postgres says no. Under this driver Postgres answers.
 *
 *  ─── THE THREE THINGS THAT MAKE THIS CORRECT ───────────────────────────
 *
 *  ⚠️  1. EVERY OPERATION IS ONE EXPLICIT TRANSACTION.
 *
 *      `set_config(name, value, true)` is TRANSACTION-local, and PGlite
 *      wraps a bare `exec` in its own implicit transaction — so setting
 *      the claim and then running the query as two calls discards the
 *      claim before the query sees it. `auth.uid()` returns null, every
 *      policy keyed to it fails, and the driver looks broken in a way
 *      that reads like an RLS bug.
 *
 *      `tests/support/pgliteWorld.ts` sidesteps this with SESSION-level
 *      config (`false`), which is correct for a single-threaded test
 *      runner and WRONG here: a session setting outlives the request that
 *      set it, so request A's identity would still be in force when
 *      request B arrives. An explicit transaction gives both correctness
 *      and confinement.
 *
 *  ⚠️  2. `set local role` IS NOT OPTIONAL — WITHOUT IT RLS IS OFF.
 *
 *      PGlite connects as a superuser, and a superuser BYPASSES RLS
 *      entirely. A bridge that sets the JWT claim but never switches role
 *      would return every row for every caller and report a clean pass on
 *      every access-control test ever written against it. That is worse
 *      than no test, because it is a test that cannot fail.
 *
 *  ⚠️  3. PGLITE HAS EXACTLY ONE CONNECTION, SO WRITES ARE SERIALISED.
 *
 *      Next serves requests concurrently. Two overlapping transactions on
 *      one connection is not a race to be reasoned about — it is a
 *      protocol error. Everything funnels through `withSession`, which
 *      holds a promise chain. That makes this driver deliberately serial:
 *      correct, and slower than the mock. It is for tests and local
 *      verification, not for load.
 *
 *  ─── WHAT THIS STILL DOES NOT PROVE ────────────────────────────────────
 *  Serialisation means concurrency bugs stay invisible — migration 168's
 *  compare-and-set race is still reasoned, not demonstrated. There is no
 *  GoTrue, so `auth.users` and identity remain the local shim. There is no
 *  PostgREST, so column-level projection behaviour is this compiler's, not
 *  PostgREST's. Do not read a green run here as "production ready".
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { LOCAL_DEMO_FLAGS } from "./localDemoFlags";
/**
 * ⚠️  TYPE-ONLY IMPORT, AND THE RUNTIME IMPORT IS INSIDE `boot()`.
 *
 *     `@electric-sql/pglite` carries a multi-megabyte WASM Postgres. A
 *     value import here would load it into every request on every driver,
 *     mock included, and would also force `dbAdmin()` — which is
 *     synchronous — to become async purely to defer it. A type import is
 *     erased at compile time, so the module graph stays free and the WASM
 *     loads exactly once, on the first query under this driver.
 */
import type { PGlite } from "@electric-sql/pglite";

export type PgRole = "anon" | "authenticated" | "service_role";

/** The identity a single transaction runs under. */
export type SessionContext = {
  role: PgRole;
  userId: string | null;
};

type Sql = {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[]; affectedRows?: number }>;
  exec(sql: string): Promise<unknown>;
};

/**
 * Held on `globalThis`, not in a module variable. Next's dev server
 * re-evaluates modules on hot reload; a module-scoped singleton would boot
 * a second empty Postgres on the next edit and the app would appear to
 * lose all its data after a save.
 */
const GLOBAL_KEY = "__mentorpool_pglite__";
type Holder = { db?: PGlite; booting?: Promise<PGlite>; chain: Promise<unknown> };
const holder: Holder =
  ((globalThis as Record<string, unknown>)[GLOBAL_KEY] as Holder | undefined) ??
  (((globalThis as Record<string, unknown>)[GLOBAL_KEY] = { chain: Promise.resolve() }) as Holder);

const MIGRATIONS_DIR = join(process.cwd(), "supabase", "migrations");

/**
 * The same shim `npm run test:db` uses, read at runtime rather than
 * imported. `scripts/pglite-shim.mjs` is ESM-with-a-template-literal and
 * outside `src`; duplicating its 120 lines here is how the two silently
 * drift apart, and the shim is the definition of `auth.uid()` — the one
 * thing every policy depends on.
 */
function shimSql(): string {
  const raw = readFileSync(join(process.cwd(), "scripts", "pglite-shim.mjs"), "utf8");
  /**
   * ⚠️  ANCHOR ON THE EXPORT, NOT ON THE FIRST BACKTICK.
   *
   *     The first version took `raw.indexOf("`")` and landed inside the
   *     file's own header comment, which mentions `run-migrations-pglite.mjs`
   *     in backticks. The extracted "SQL" therefore began
   *     `run-migrations-pglite.mjs`, and Postgres answered
   *     `syntax error at or near "run"` — an error that points at nothing
   *     resembling its cause.
   */
  const marker = "export const PGLITE_SHIM = `";
  const start = raw.indexOf(marker);
  const end = raw.lastIndexOf("`");
  if (start < 0 || end <= start + marker.length) {
    throw new Error(
      "Could not read PGLITE_SHIM out of scripts/pglite-shim.mjs — its shape changed. " +
      `Expected to find ${JSON.stringify(marker)}.`,
    );
  }
  // Escaped backticks inside the template literal are literal backticks in
  // the SQL (they appear inside comments there).
  return raw.slice(start + marker.length, end).replace(/\\`/g, "`");
}

async function boot(): Promise<PGlite> {
  /**
   * ⚠️  THE EXTENSIONS ARE NOT OPTIONAL. `pgcrypto` supplies `digest()`,
   *     which this codebase uses for the sha256 of an invite token and of a
   *     webhook body; those are dedupe keys, so without it the functions
   *     that use them do not compile. `pg_trgm` backs the search indexes.
   *     Omitting them fails on `extension "pgcrypto" is not available`,
   *     which reads like a PGlite limitation rather than a missing import.
   */
  const [{ PGlite: PGliteCtor }, { pgcrypto }, { pg_trgm }] = await Promise.all([
    import("@electric-sql/pglite"),
    import("@electric-sql/pglite/contrib/pgcrypto"),
    import("@electric-sql/pglite/contrib/pg_trgm"),
  ]);
  const db = await PGliteCtor.create({ extensions: { pgcrypto, pg_trgm } });

  await db.exec(`
    create schema if not exists extensions;
    create extension if not exists pgcrypto;
    create extension if not exists pg_trgm;
  `);

  await db.exec(shimSql());

  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    try {
      await db.exec(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
    } catch (e) {
      // Name the file. A bare Postgres error in a 168-file run is unusable.
      throw new Error(`Migration ${file} failed: ${(e as Error).message}`);
    }
  }

  /**
   * ⚠️  GRANTS COME AFTER THE MIGRATIONS, and they are a SEPARATE LAYER
   *     FROM RLS. Supabase grants table privileges to `authenticated` and
   *     relies on policies for row filtering. Without these, Postgres
   *     answers `permission denied for table profiles` BEFORE any policy
   *     runs — so a "no rows came back" assertion would pass for entirely
   *     the wrong reason.
   */
  await db.exec(`
    grant usage on schema public to anon, authenticated, service_role;
    grant select, insert, update, delete on all tables in schema public
      to authenticated, service_role;
    grant select on all tables in schema public to anon;
    grant usage, select on all sequences in schema public
      to authenticated, service_role;
    grant execute on all functions in schema public
      to anon, authenticated, service_role;

    -- auth.users is WRITABLE BY service_role AND NOBODY ELSE.
    --
    -- BYPASSRLS DOES NOT BYPASS GRANTS. service_role is created with
    -- bypassrls in the shim, and an insert into auth.users still failed
    -- with 42501 "permission denied for table users" -- the grant layer
    -- runs before, and independently of, RLS. Worth remembering the next
    -- time a service-role write is refused: the policy is probably not
    -- the problem.
    --
    -- Against real Supabase there is no direct write here at all; users
    -- are created through GoTrue's admin API, which is what
    -- tests/support/db.ts createAuthUser calls. There is no GoTrue
    -- offline, so service_role stands in for it -- and the grant is
    -- scoped to that one role, so authenticated still cannot forge a
    -- login, which is the property that actually matters.
    grant insert, update, delete on auth.users to service_role;
    grant all on storage.buckets, storage.objects to service_role;

    -- ══════════════════════════════════════════════════════════════════
    --  SIGN-UP, LOCALLY. Stands in for GoTrue's admin.createUser.
    -- ══════════════════════════════════════════════════════════════════
    --
    -- Sign-up needs an auth.users row first: profiles.id references it
    -- (002), and handle_new_user() (005) builds the profile, the ACTIVE
    -- learner membership and the bare learner_profiles row from that
    -- insert. Against Supabase that insert is GoTrue's job, reached
    -- through admin.createUser. Offline there is no GoTrue.
    --
    -- NOTE: no backticks anywhere in this string. It is a JS template
    -- literal, and a backtick ends it -- TS1005 pointing at a COMMENT,
    -- which has now cost time in this exact file more than once.
    --
    -- DELIBERATELY IN THE SHIM, NOT IN A MIGRATION.
    --
    --     A security-definer function that mints accounts is exactly the
    --     thing you do not want existing in a production schema, where it
    --     would be one grant mistake away from being an account factory.
    --     This file only ever runs in-process on a local PGlite database,
    --     so the function cannot exist anywhere it could be abused.
    --
    --     It is also why phoneSignUp.ts still calls admin.createUser on
    --     the Supabase path rather than routing everything through here:
    --     writing auth.users directly skips GoTrue's own bookkeeping
    --     (identities, password state), which is fine for a throwaway
    --     local database and not fine for a real project.
    create or replace function public.pglite_create_phone_account(
      p_phone text, p_full_name text, p_username text
    ) returns uuid
    language plpgsql security definer set search_path = public, auth as $fn$
    declare v_id uuid := gen_random_uuid();
    begin
      insert into auth.users (id, email, raw_user_meta_data)
      values (
        v_id,
        'phone-' || regexp_replace(p_phone, '\\D', '', 'g') || '@local.phone-signin.invalid',
        jsonb_build_object('full_name', p_full_name)
      );

      -- handle_new_user() has now created the profile. Fill in what only
      -- the sign-up form knows, exactly as verify_phone_otp (013) and
      -- PATCH /api/me would for an authenticated caller.
      update public.profiles
         set phone = p_phone,
             phone_verified = true,
             full_name = p_full_name,
             username = p_username,
             updated_at = now()
       where id = v_id;

      return v_id;
    end;
    $fn$;

    revoke all on function public.pglite_create_phone_account(text, text, text) from public, anon, authenticated;
    grant execute on function public.pglite_create_phone_account(text, text, text) to service_role;
  `);

  if ((process.env.PGLITE_SEED ?? "1") !== "0") await seed(db);

  /**
   * ⚠️  THE DEMO DATASET IS OPT-IN, AND SLOW ENOUGH THAT IT HAS TO BE.
   *
   *     `PGLITE_SEED_CSV=1` loads all 209 mock CSV tables into real
   *     Postgres, which is what makes "UI + API + real database in one
   *     stack" actually runnable — without it every customer journey blocks
   *     on a missing class, pool or order.
   *
   *     Off by default because it costs thousands of inserts at boot, and
   *     the DB-only suites (`test:bridge`, `test:db`) arrange their own
   *     fixtures and are faster and clearer without it.
   */
  if (process.env.PGLITE_SEED_CSV === "1") {
    const { seedFromMockData } = await import("./seedCsv");
    const report = await seedFromMockData(db);
    console.log(
      `[pglite] demo dataset loaded: ${report.rows} row(s) across ${report.tables} table(s)` +
      (report.skipped.length ? `; ${report.skipped.length} table(s) skipped` : ""),
    );
    for (const s of report.skipped.slice(0, 12)) {
      console.log(`[pglite]   skipped ${s.table}: ${s.reason}`);
    }
  }

  /**
   * ⚠️  THE ADMIN IS BOOTSTRAPPED LAST, AGAINST WHOEVER IS ACTUALLY INTERNAL.
   *
   *     This used to run inside `seed()` against a hard-coded
   *     `…000000000004`, and that was wrong in a way that produced a real
   *     privilege leak:
   *
   *       · `SEED_PEOPLE` claims …0004 for "Staff Admin" (staff@aimrally.in)
   *       · `mock-data/profiles.csv` claims …0004 for **Priya**, a learner
   *
   *     Two sources of truth for one primary key. With the CSV loading AFTER
   *     the grant, the admin membership was created for "Staff Admin" and the
   *     profile underneath it was then replaced by Priya's — leaving an
   *     ordinary learner holding an ACTIVE ADMIN MEMBERSHIP with
   *     `is_internal = false`. Observed, not theorised:
   *
   *         admin membership -> 0004  username=priya  internal=false
   *
   *     `trg_admin_internal_only` cannot catch it, because the grant was
   *     valid when it happened; only the profile changed. So the ordering is
   *     the fix: bootstrap after the dataset is final, and choose the target
   *     by asking WHO IS INTERNAL rather than by hard-coding an id. That is
   *     correct in both modes — the CSV's …0003 (`admin@mock-staff.local`,
   *     `is_internal = true`) with the dataset loaded, and `SEED_PEOPLE`'s
   *     …0004 without it.
   */
  await revokeAdminFromNonInternal(db);
  await bootstrapFirstAdmin(db);

  return db;
}

/**
 * ⚠️  THE SAFETY NET FOR EXACTLY THE LEAK DESCRIBED ABOVE.
 *
 *     `trg_admin_internal_only` guards the moment a membership is CREATED.
 *     It cannot guard the profile changing afterwards — and the demo dataset
 *     does change profiles after `seed()` has run, because the CSV is the
 *     authority for `profiles` and overwrites what the signup trigger made.
 *
 *     So before bootstrapping, assert the invariant the trigger only ever
 *     checked once: an active admin membership requires an internal profile.
 *     Anything else is revoked and SAID OUT LOUD, because a silent revoke of
 *     an admin role is its own confusing bug.
 *
 *     Ordering matters: this runs BEFORE `bootstrapFirstAdmin`, so a stale
 *     grant is cleared and then the correct one is made — not the reverse,
 *     which would revoke the row that was just created.
 */
async function revokeAdminFromNonInternal(db: PGlite): Promise<void> {
  const { rows } = await db.query<{ user_id: string; email: string | null }>(
    `update public.role_memberships m
        set status = 'revoked',
            status_reason = 'boot: profile is not internal (see revokeAdminFromNonInternal)',
            updated_at = now()
      where m.role = 'admin'
        and m.status = 'active'
        and exists (
          select 1 from public.profiles p
           where p.id = m.user_id and coalesce(p.is_internal, false) = false
        )
      returning m.user_id,
        (select p.email from public.profiles p where p.id = m.user_id) as email`,
  );
  for (const row of rows) {
    console.warn(
      `[pglite] revoked a stale admin membership from ${row.email ?? row.user_id} — ` +
      "the profile at that id is not internal. This is the Priya/…0004 collision; " +
      "see the note above bootstrapFirstAdmin.",
    );
  }
}

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A MINIMAL CAST, NOT THE DEMO DATASET
 * ═══════════════════════════════════════════════════════════════════════
 *  The migrations create a schema and seed configuration (feature flags,
 *  verticals, refund policies) — they do not create people. With nobody in
 *  the database, `/api/dev/mock-signin` names a profile that does not
 *  exist, every guard refuses, and a customer-journey test cannot even
 *  begin.
 *
 *  ⚠️  DELIBERATELY FOUR PEOPLE, NOT THE MOCK'S THIRTEEN.
 *
 *      `mock/store.ts` carries a rich 2,462-line demo dataset — sessions,
 *      orders, campaigns, institutions. Porting it here would be a large
 *      translation job AND it would defeat the purpose: a journey test
 *      that starts from a populated world proves the world, not the
 *      journey. These four exist so a journey can START; everything the
 *      journey asserts on, the journey itself creates through the real
 *      API.
 *
 *  ⚠️  INSERTED INTO auth.users, NOT INTO profiles.
 *
 *      Migration 005 puts `on_auth_user_created` on auth.users and it is
 *      the trigger that creates the profile row from
 *      `raw_user_meta_data->>'full_name'`. Writing to `profiles` directly
 *      would bypass it, and then the seed would prove nothing about the
 *      one trigger every real signup depends on.
 *
 *  ⚠️  IDS MATCH mock/store.ts's PERSONAS ON PURPOSE, so
 *      `/api/dev/mock-signin`, the Test Lab and every probe script keep
 *      working across both drivers without a second lookup table.
 */
const SEED_PEOPLE = [
  { id: "00000000-0000-0000-0000-000000000001", email: "ravi@learner.test", name: "Ravi Kumar", roles: ["learner"], internal: false },
  { id: "00000000-0000-0000-0000-000000000002", email: "anita@partner.test", name: "Anita Sharma", roles: ["learner", "mentor"], internal: false },
  /**
   * ⚠️  NO `admin` ROLE HERE, AND THE DATABASE IS THE REASON.
   *
   *     The first version of this seed inserted
   *     `role_memberships (user_id, 'admin', 'active')` for this person and
   *     Postgres refused outright:
   *
   *         admin role requires granted_by - it can never be self-created
   *
   *     That is the guarantee CLAUDE.md describes — `granted_by` present,
   *     `granted_by` <> target, and the target `is_internal` with an
   *     allowed email domain — enforced in the schema rather than in a
   *     service. A seed cannot bypass it and should not want to.
   *
   *     `DB_DRIVER=mock` accepts the same insert without complaint, because
   *     the mock has no constraints. So this failure is not an
   *     inconvenience: it is the bridge doing the one job the mock cannot,
   *     on the single most security-sensitive table in the schema.
   *
   *     The profile is still seeded with `is_internal = true` so an admin
   *     CAN be granted through the sanctioned path (`npm run
   *     bootstrap:admin`, or `admin_grant_role` with a real granter). Any
   *     test that needs an admin must go through that path — which means
   *     the grant itself gets exercised instead of assumed.
   *
   *     Which is exactly what `bootstrapFirstAdmin()` below now does for this
   *     person, at the end of `seed()`. `roles: []` here is therefore still
   *     accurate and still deliberate: the admin role is NOT seeded as a
   *     membership, it is bootstrapped afterwards by the same four statements
   *     a real environment runs, with the trigger restored immediately.
   */
  { id: "00000000-0000-0000-0000-000000000004", email: "staff@aimrally.in", name: "Staff Admin", roles: [], internal: true },
  { id: "00000000-0000-0000-0000-000000000005", email: "meera@learner.test", name: "Meera Iyer", roles: ["learner"], internal: false },
] as const;

async function seed(db: PGlite): Promise<void> {
  for (const person of SEED_PEOPLE) {
    await db.query(
      `insert into auth.users (id, email, raw_user_meta_data)
       values ($1::uuid, $2::text, jsonb_build_object('full_name', $3::text))
       on conflict (id) do nothing`,
      [person.id, person.email, person.name],
    );
    // The trigger creates the profile; `is_internal` is not something a
    // signup may assert, so it is set here as an operator action would.
    await db.query(`update public.profiles set is_internal = $2 where id = $1::uuid`, [person.id, person.internal]);
    for (const role of person.roles) {
      await db.query(
        `insert into public.role_memberships (user_id, role, status)
         values ($1::uuid, $2::text, 'active')
         on conflict (user_id, role) do update set status = 'active'`,
        [person.id, role],
      );
    }
  }
  await applyLocalDemoFlags(db);
}

/**
 * Turn on the handful of flags a local demo cannot work without.
 *
 * See `./localDemoFlags.ts` for the list and the justification for each. It
 * runs AFTER the migrations on purpose: the shipped default stays false, so
 * QA and production are unaffected, and this override exists only in a
 * database that lives inside a dev server process.
 */
async function applyLocalDemoFlags(db: PGlite): Promise<void> {
  for (const flag of LOCAL_DEMO_FLAGS) {
    const { rows } = await db.query<{ key: string }>(
      `update public.feature_flags
          set enabled = true,
              learner_enabled = true,
              mentor_enabled = true,
              anonymous_enabled = true,
              updated_at = now()
        where key = $1
        returning key`,
      [flag.key],
    );
    if (rows.length === 0) {
      // A key that no longer exists is a stale entry in that list, and a
      // silent no-op would leave somebody wondering why the flag is off.
      console.warn(`[pglite] local demo flag "${flag.key}" not found — remove it from LOCAL_DEMO_FLAGS`);
    }
  }
}

/**
 * ⚠️  THE FIRST ADMIN, THROUGH THE ONLY PATH THE DATABASE PERMITS.
 *
 *     Seeding `role_memberships (user_id, 'admin', 'active')` directly is
 *     impossible and should be — `trg_admin_internal_only` raises
 *     `admin role requires granted_by - it can never be self-created`, and
 *     also refuses `granted_by = user_id`. That guarantee is why there is no
 *     public admin registration route.
 *
 *     So there was no admin on this driver at all, and that quietly cost far
 *     more than the admin screens:
 *
 *       • `/api/admin/flags` refused every PATCH, so the journey harness
 *         could not turn a flag ON. Flags default OFF, so every gated feature
 *         was untestable — `cohort-join-by-code` reported "/join/cohort
 *         unavailable" while genuinely declaring `flags: { enableCohorts:
 *         true }`. The flag was never applied and the journey blamed the page.
 *       • Which means the "flags ON as well as off" half of the test matrix
 *         was only ever measuring off.
 *
 *     This is `scripts/bootstrap-admin.mjs`'s own `sqlFallback()` — the same
 *     statements a real environment runs once via `npm run bootstrap:admin`,
 *     including the deliberate self-reference, which is why the trigger is
 *     dropped for exactly these four inserts and restored immediately.
 *     `alter table ... disable trigger` needs the table owner, which the boot
 *     connection is.
 *
 *     It does NOT weaken the constraint. The trigger is live again afterwards,
 *     so `admin-cannot-be-self-granted` still passes and every admin after
 *     this one must be granted by a DIFFERENT internal admin.
 */
async function bootstrapFirstAdmin(db: PGlite): Promise<void> {
  /**
   * ⚠️  ASK THE DATABASE WHO IS INTERNAL. DO NOT HARD-CODE AN ID.
   *
   *     A hard-coded id is what let an admin membership end up on Priya: the
   *     id it named belonged to a different person once the demo dataset had
   *     loaded. `is_internal` is the property the identity model actually
   *     cares about (see CLAUDE.md: `granted_by` present, `granted_by` ≠
   *     target, and the target internal with an allowlisted domain), so it is
   *     the right thing to select on.
   *
   *     Lowest id wins when several are internal, purely for determinism —
   *     a boot that picks a different admin on different runs is worse than
   *     one that always picks the same one.
   */
  const { rows } = await db.query<{ id: string; email: string }>(
    `select id, email from public.profiles
      where is_internal = true and email is not null
      order by id
      limit 1`,
  );
  const target = rows[0];
  if (!target) {
    console.warn("[pglite] no internal profile to bootstrap as admin — admin screens will refuse");
    return;
  }
  const uid = target.id;
  const domain = target.email.split("@")[1] ?? "";
  if (!domain) {
    console.warn(`[pglite] internal profile ${uid} has no email domain — not bootstrapping`);
    return;
  }

  await db.exec("alter table public.role_memberships disable trigger trg_admin_internal_only");
  try {
    await db.query(
      `insert into public.admin_email_domains (domain, note)
       values ($1::text, 'bootstrapped') on conflict (domain) do nothing`,
      [domain],
    );
    await db.query(
      `insert into public.role_memberships (user_id, role, status, granted_by, onboarded_at, status_reason)
       values ($1::uuid, 'admin', 'active', $1::uuid, now(), 'bootstrap: first admin')
       on conflict (user_id, role) do update set status = 'active'`,
      [uid],
    );
    await db.query(
      `insert into public.admin_profiles (user_id, granted_by)
       values ($1::uuid, $1::uuid) on conflict (user_id) do nothing`,
      [uid],
    );
    await db.query(
      `insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason)
       values ($1::uuid, 'system', 'admin.bootstrapped', 'role_membership',
               $1::text || ':admin', 'first admin created by the pglite seed')`,
      [uid],
    );
  } finally {
    // `finally` on purpose: leaving the trigger disabled would turn off the
    // one database-enforced guarantee in the identity model for the rest of
    // the process, and nothing downstream would report it.
    await db.exec("alter table public.role_memberships enable trigger trg_admin_internal_only");
  }
}

export async function pglite(): Promise<PGlite> {
  if (holder.db) return holder.db;
  // One boot even if twenty requests arrive before it finishes. Without the
  // shared promise, twenty concurrent first-requests each apply 168
  // migrations to their own database and nineteen of them are discarded.
  holder.booting ??= boot().then((db) => {
    holder.db = db;
    return db;
  });
  return holder.booting;
}

const CLAIM_ROLE: Record<PgRole, string> = {
  anon: "anon",
  authenticated: "authenticated",
  service_role: "service_role",
};

/**
 * Run `fn` inside one transaction, as `ctx`, serialised against every other
 * caller. The only way into the database from this driver.
 *
 * `set local` and `set_config(..., true)` are both transaction-scoped, so
 * the identity cannot outlive the callback even if the chain were bypassed.
 */
export function withSession<T>(ctx: SessionContext, fn: (sql: Sql) => Promise<T>): Promise<T> {
  const run = holder.chain.then(async () => {
    const db = await pglite();
    return db.transaction(async (tx) => {
      // Order matters: claims first, then role. `set local role` to a
      // non-superuser can remove the privilege needed to set some GUCs.
      const claims = JSON.stringify({
        sub: ctx.userId ?? null,
        role: CLAIM_ROLE[ctx.role],
      });
      await tx.query("select set_config('request.jwt.claims', $1, true)", [claims]);
      await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [ctx.userId ?? ""]);
      await tx.query("select set_config('request.jwt.claim.role', $1, true)", [CLAIM_ROLE[ctx.role]]);
      // Identifier, not a value — cannot be parameterised. Safe because
      // PgRole is a closed union and CLAIM_ROLE maps it to a literal.
      await tx.exec(`set local role ${CLAIM_ROLE[ctx.role]}`);
      return fn(tx as unknown as Sql);
    });
  });

  // The chain must advance whether this call succeeded or not, or one
  // failed query deadlocks every request after it.
  holder.chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** For diagnostics: has the database booted, and with what? */
export async function pgliteStatus(): Promise<{ booted: boolean; migrations: number; tables: number }> {
  const migrations = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).length;
  if (!holder.db) return { booted: false, migrations, tables: 0 };
  const { rows } = await holder.db.query<{ n: number }>(
    "select count(*)::int as n from information_schema.tables where table_schema = 'public'",
  );
  return { booted: true, migrations, tables: rows[0]?.n ?? 0 };
}
