# Database scenarios on two targets

The `@db` Gherkin scenarios check how **Postgres itself** behaves: RLS
policies, grants, triggers, CHECK constraints and plpgsql bodies. One set of
step definitions runs against either of two databases:

| | `DB_TARGET=pglite` (default) | `DB_TARGET=qa` |
|---|---|---|
| Command | `npm run test:db` | `npm run test:db:qa` |
| Cucumber profile | `db` (tags `@db`) | `db-qa` (tags `@db and not @pglite-only`) |
| Database | in-process Postgres (PGlite) with every file in `supabase/migrations/` applied at boot | the real Supabase QA project, through `SUPABASE_DB_URL_QA` in `.env.local` |
| Network / keys | none | the QA DB URL; the direct host is IPv6-only |
| Grants | **cannot be tested.** Boot re-grants every table and EXECUTE on every function, which undoes every `revoke` | real Supabase grants for `anon`, `authenticated` and `service_role` |
| `auth.uid()` | a shim (`scripts/pglite-shim.mjs`) | Supabase's own |
| People | four fresh harness users per scenario | the seeded personas, by their `mock-data/` ids (below) |
| Isolation | shared schema; scenarios keep apart by using fresh uuids | **every scenario is one transaction, always rolled back** |
| Speed | about 12 s for 12 scenarios | about 45 s for 12 scenarios (each round trip to Sydney is about 300 ms) |

`DB_TARGET=qa npm run test:db` works too, and the `db` profile switches to
the QA tag filter when you do. If the profile and the environment both name a
target and they disagree, the run refuses to start.

## What the QA target guarantees

The code is in `targets/qa.ts` and `targets/qaConnection.mjs`.

- **Nothing is ever committed.** `Before` runs `begin` and `After` runs
  `rollback`, whether the scenario passed or failed. Each step statement runs
  inside a savepoint of that transaction. If a statement fails, the target
  rolls back to the savepoint, so a scenario can assert a refusal and then
  carry on. Postgres would otherwise abort the whole transaction, which PGlite
  never shows because each of its statements commits on its own.
- **A step cannot end the transaction.** Step SQL goes over the extended query
  protocol, which allows one statement per call, so `select 1; commit` is
  rejected. A statement that is itself transaction control (`commit`,
  `rollback`, `savepoint`, `set role`, `reset all`, and so on) is refused
  before it is sent. So is any statement issued outside a scenario.
- **Bounded.** Each transaction sets `statement_timeout 30s`,
  `lock_timeout 5s` and `idle_in_transaction_session_timeout 120s`. If the
  process dies, the server rolls back the open transaction.
- **Never production.** The run refuses unless all of these hold:
  - `public.environment_marker` holds exactly one row, `'qa'`.
  - The DB URL's project ref is not the one in `SUPABASE_URL_PROD` or
    `SUPABASE_DB_URL_PROD`, wherever either is configured.
  - The DB URL is not the same string as `SUPABASE_DB_URL_PROD`.
  - The DB URL's project matches `SUPABASE_URL_QA`.

  The run log says when the production URLs are not configured on a machine.
  On such a machine the environment marker is the only guard.
- **One connection attempt.** A refused password is never retried, because
  failed logins count toward a Supabase IP ban. An unreachable host fails the
  run with the reason (usually a VPN removing the IPv6 route). It never
  passes.
- **No secrets in output.** Logs name variables, never their values. The
  project ref is shortened to four characters.

## People

**On PGlite**, the step `Given the seeded people exist` creates `learner`,
`partner`, `cohort_staff` and `staff` from scratch. It inserts an auth user,
lets the `on_auth_user_created` trigger make the profile, then adds the
memberships, the admin grant and the scopes.

**On QA** the same step casts seeded personas instead (`personas.ts`,
`QA_CAST`):

| Role | Persona | Why this one |
|---|---|---|
| `learner` | `rahul` | an ordinary learner with no other role |
| `partner` | `sanjay` | verified, holds a BPSC credential and has spare class capacity. **Not `anita`:** QA's seed gives her 11 active classes against a concurrent limit of 3, so the `sessions` trigger (030) refuses her a new class with `TOO_MANY_ACTIVE_SESSIONS` |
| `cohort_staff` | `farida` | a real `cohort_admins` member, the exact person migration 162 was about |
| `staff` | `pkumar` | the seeded internal staff admin, with all four scopes |

Ids come from `mock-data/profiles.csv`, which QA was seeded from, so a
persona has the same id on every target that has the seed. Someone who exists
only on QA is resolved by `username`. `BeforeAll` checks every cast member
against QA's data (roles, credential, capacity, cohort membership, scopes).
If QA's data has drifted, the run fails before it can assert anything about
the wrong person.

`DB_SEED=csv npm run test:db` loads `mock-data/` into PGlite as well, so a
scenario that names a persona has someone to be on both targets. It is off by
default.

## Writing a `@db` scenario that runs on both targets

Use the helpers from `dbWorld.ts`. Never use a driver directly.

| Helper | Meaning |
|---|---|
| `becomeUser(id \| null)` | who `auth.uid()` returns for the rest of the scenario |
| `askAsUser(sql, params)` | one statement as `authenticated`, so RLS and grants apply |
| `askAsAnon(sql, params)` | one statement signed out (`anon`, no subject); the scenario stays signed out |
| `askAsRole(role, sql, params)` | the same, for `service_role` |
| `askAsService(sql, params)` | the table owner, with RLS bypassed, for arranging data and for proving what exists |
| `world.attempt(fn)` | runs something that may be refused and keeps `lastError` and `lastErrorCode` (the SQLSTATE) |
| `world.id(name)` / `world.names` | per-scenario ids, and the display names of the people involved |
| `qaCast()` / `resolvePersona()` | the verified QA cast, and seeded-id lookup |

Rules that the second target enforces:

1. **QA tables hold real rows.** "No rows come back" must filter by the
   fixture's own id. A count of a whole table is not a stable assertion.
2. **Fixtures must satisfy QA's live triggers and data.** Examples are the
   concurrent-class limit, schedule clashes, and verticals that are enabled
   or dormant. PGlite's empty tables hide these rules. QA's seeded data does
   not.
3. **Assert that the query succeeded before asserting an absence.** A
   permission error leaves `lastRows` empty, and that empty result is a false
   green.
4. **Don't depend on another scenario's leftovers.** On QA every scenario
   starts from QA's real state, so nothing carries over.
5. **Use one statement per helper call.** Use parameters, never string
   concatenation.

If a scenario genuinely cannot run on QA, tag it `@pglite-only` and put a
one-line `# reason:` comment directly above the tag. The QA profiles exclude
the tag, and a `Before` hook fails the scenario if a hand-written `--tags` lets
it through. **None of the 12 current scenarios needs the tag.**

## Options

| Variable | Effect |
|---|---|
| `DB_TARGET=pglite\|qa` | picks the target (see above) |
| `DB_MIGRATIONS_TO=266` | PGlite only: apply migrations 001 to 266 and stop. Use it to match QA's ledger head, or to run while a later migration is still a draft |
| `DB_SEED=csv` | PGlite only: load `mock-data/` after the migrations |
| `DB_TRACE=1` | print every refusal with its SQLSTATE, to check that a "refused" assertion was refused for the right reason |

## Automating a @spec scenario

Every `@spec` scenario gets exactly one outcome, recorded in
`reports/spec-coverage.tsv` (one row per test case, tab-separated; fill only
your own rows, and correct `line` if you moved the scenario):

| `outcome` | Meaning | `evidence` | Tag in the feature file |
|---|---|---|---|
| `automated` | It runs as a cucumber scenario on this world | the steps file | `@spec` replaced by `@db`; keep `@p1`/`@p2`/`@security`… |
| `cited` | An existing **executing** test already asserts its Then-clauses. You read that test; matching the topic is not enough | `path:line` of the assertion | stays `@spec` |
| `not-automatable` | A concrete reason, such as a real Razorpay webhook to a public URL, a deployed QA URL, or a real SMS. "Too hard" is not a reason | blank | stays `@spec` |
| `product-defect` | The steps are written and run, and the **product** fails the spec. Don't change the product to pass it, and don't weaken the spec | the steps file | stays `@spec`, plus `@defect` and a `# PRODUCT DEFECT` comment naming `file:line`. Flip it to `@db` once fixed |

A test in `src/lib/db/mock/*.test.ts` proves the mock's own copy of a rule
(`mock/rpc.ts`), not Postgres's. For a rule that lives in SQL, automate it here
rather than cite a mock test. Citable evidence includes `src/lib/db/pglite/*.test.ts`,
a probe or `qa-behaviour` check against a real database, a UI journey in
`scripts/journey-ui.mjs`, and an owner case.

**Tags.** When `@spec` sits on the `Feature:` line, move it down to each
scenario that keeps it. `@pglite-only` needs a `# reason:` line directly above
it. The browser profiles run `@p1 and @smoke and not @spec and not @db`, so an
automated `@smoke` scenario is never sent to the browser world.

**Where steps go.** Put them in `tests/db-support/<domain>.steps.ts`, one file
per feature or domain (`waitlist.steps.ts` and `prejoin-questions.steps.ts`
are worked examples). Phrase steps in your domain's own words. Import
helpers from `spec-helpers.ts`, never from another steps file. That module
defines no steps.

**No ambiguity.** Every file in this folder is loaded together, and cucumber
fails the run when a step text matches two definitions. Before adding a step,
search `tests/db-support/` for a pattern that already matches your text.
`npx cucumber-js --profile db --dry-run` reports undefined and ambiguous steps
in about a second. These generic steps live in `common-spec.steps.ts`. Reuse
them, and don't redefine their text:

| Purpose | Exact step text |
|---|---|
| "I", made fresh and signed in | `I am a signed-in learner` · `a learner is signed in` · `I am a verified mentor` · `I am signed in as a mentor` · `I am signed in as an admin` · `I am signed out` |
| a seeded persona as "I" | `I am signed in as the persona {string}` |
| named people, not signed in | `a learner named {string}` · `a Learning Partner named {string}` · `a staff admin named {string}` · `a staff admin named {string} with only the {string} scope` |
| switch to a named person | `{word} is signed in` (so never define "Vikas is signed in" yourself; create Vikas in a Given) |
| flags, this scenario only | `the flag {string} is on` · `the flag {string} is off` |
| a class relative to now | `a free class starting in {int} day(s)` · `a priced class starting in {int} day(s)` · `a class priced at {int} paise starting in {int} day(s)` · `a free class starting in {int} hour(s)` · `a priced class starting in {int} hour(s)` |
| the sweep | `the sweep runs` runs what your feature registered with `registerSweep("<file>.feature", …)` |
| outcome of the last `world.attempt` | `it succeeds` · `it is rejected` · `it is refused` · `the database refuses the write` · `it is rejected with {string}` · `it is rejected with code {string}` · `it is refused with {string}` · `it is refused with code {string}` · `the {word} is rejected with {string}` · `the {word} is rejected with code {string}` · `the {word} is refused with {string}` · `the {word} is refused with code {string}` · `the database refuses the write with code {string}` |

A refusal code is compared with the leading code of the message
(`SESSION_FULL: 2 of 2 seats are taken` gives `SESSION_FULL`). A five-character
SQLSTATE such as `23505` is compared with the error's SQLSTATE instead. When one
Then judges several attempts ("a phone number or a handle"), use
`attemptAll`. If the attempts don't agree, it reports every attempt's outcome
instead of judging only the last.

**How the helpers behave** (`spec-helpers.ts`):

- **People are fresh on both targets.** `freshPerson(world, key, "learner" | "partner" | "admin")`
  inserts an `auth.users` row, and the real sign-up trigger makes the profile.
  QA's owner may do this inside the rolled-back transaction (measured on 11 Oct
  2026). A partner has a verified title and a live credential in the class's
  track. An admin is internal, granted by somebody else, and holds scopes.
  `persona(world, "rahul")` gives a seeded person instead. On PGlite that loads
  `mock-data/` once, the first time a scenario asks. Prefer fresh people,
  because a persona carries whatever QA holds for them today: classes,
  rate-limit buckets and overrides.
- **Flags.** `flagOn` sets `rollout = 'all'` and audiences to `null`, for the
  flag and every ancestor, because a parent that is off suppresses the child.
  `flagOff` is the kill switch, `rollout = 'none'`. `enabled` is never written,
  because a trigger derives it. On QA the rollback undoes the change. On PGlite
  an `After` hook restores the original row. A per-user override still wins
  for that user.
- **Classes.** `makeClass` writes a scheduled class as the owner, taught by a
  fresh partner. Owner writes skip RLS and the 256/260 direct-write guards, but
  every other trigger still applies: capacity, commitment limits and clashes.
- **The platform.** `askAsPlatform(sql)` calls with no subject and JWT role
  `service_role`, as `serviceStore()` does for the sweeps. Several definers
  check that claim.

**What this world cannot do.** It reaches the database, not the app. A rule
that lives only in TypeScript (a `notify()` call, a Zod schema, a page's
rendering) is not reached by driving SQL. Cite a vitest that asserts it,
import a pure module directly, or say why. Concurrency is not demonstrable
here, because each target gives a scenario one connection. Assert the
structural half of the guarantee (the index, the lock) and say so in the
ledger. `scripts/probe-concurrency-supabase.mjs` is the multi-connection tool.

**Run one feature.** When the command line names a `.feature` (optionally
`:LINE`), the db profiles drop their own glob. Cucumber would otherwise
concatenate the two and run every `@db` scenario.

```powershell
npx cucumber-js --profile db tests/features/waitlist.feature        # PGlite
npx cucumber-js --profile db-qa tests/features/waitlist.feature     # QA, every scenario rolled back
npx cucumber-js --profile db tests/features/waitlist.feature:45     # one scenario
```

**Cost on QA.** Each statement takes about two round trips, at roughly 300 ms
each. The waitlist and pre-join features, 10 scenarios, take about 3m20s on QA
and 13 s on PGlite. The step timeout is 60 s. Keep Given steps lean: write rows
that can share a statement in one CTE, and don't re-read what you just wrote.

## The backlog

`npm run test:spec:list` writes `reports/spec-scenarios.tsv`, with one row per
`@spec` test case. Each row has the file, line, priority (`@p1`, `@p2`, `@p3`
or none), every tag, how many of its steps already have definitions, and
which world defines them: `db` here, `browser` in `tests/steps` plus
`tests/support`, or `mixed`. Use `--all` to include scenarios that are not
`@spec`. That is a cross-check: the 12 `@db` scenarios must come out
`defined=all, world=db`.

## Files

- `dbWorld.ts`: the world, the hooks, target selection and the step helpers.
  It was `pgliteWorld.ts`.
- `rls.steps.ts`: the steps for `rls-against-real-postgres.feature`. It was
  `pgliteRls.steps.ts`.
- `spec-helpers.ts`: people, flags, classes, refusals and sweeps for
  automating `@spec` scenarios. It defines no steps.
- `common-spec.steps.ts`: the generic steps built on those helpers.
- `<domain>.steps.ts`: one file per automated feature, such as
  `waitlist.steps.ts` and `prejoin-questions.steps.ts`.
- `personas.ts`: seeded ids, the QA cast and cast verification.
- `targets/pglite.ts`, `targets/qa.ts`, `targets/qaConnection.mjs`,
  `targets/types.ts`: the two targets behind one interface.

This folder must never share a glob with `tests/support/`. Each world calls
`setWorldConstructor` at module scope (see the note in `cucumber.cjs`).
