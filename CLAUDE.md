# MentorPool

Group-mentoring marketplace. Learners pool small payments; a **verified recent qualifier** runs the session. Learners can also form a group by invitation and *then* recruit a mentor — that inversion is the moat.

India-first (BPSC / BHU / CUET). Solo developer, weekends. **Free to operate until revenue exists.**

## Commands

```bash
npm run dev                 # local dev (Turbopack — ~4x faster cold compile)
npm run dev:webpack         # fallback if Turbopack misbehaves
npm run dev:pglite          # the app on REAL Postgres, in-process, seeded
npm run journeys            # 41 Playwright UI journeys at 1–2 widths = 65 runs, UI → API → real DB
                            #   (65 passed / 0 failed / 0 blocked, 4 Oct 2026)
npm run test:bridge         # RLS + visibility + all 609 functions, real Postgres
npm run icons               # regenerate the raster icons from public/icon.svg
npx tsx scripts/set-lower-env-login.ts <user> <pw>   # the demo/admin login
node scripts/seed-extra-personas.mjs                 # the 5 ordinary personas
npm run typecheck           # tsc --noEmit — must pass before commit
npm run lint                # enforces the portability seams
npm run test:unit           # vitest, pure logic — 1187 tests
npm run test:db             # cucumber against REAL Postgres (PGlite) — 12 scenarios
npm run test:e2e            # cucumber + playwright — needs a real Supabase project
npm run test:pending        # lists specs written but not yet automated
npm run shoot               # screenshots on iOS/Android/desktop device profiles,
                            #   plus a console-error, overflow and text-clip sweep
npm run map:flags           # which flag guards which URL (derived, not hand-kept)
npm run probe:flags         # every flag ON and OFF, as every persona, over HTTP
npm run probe:parts         # a class's parts reconcile to its whole price
npm run probe:search-by-person   # a person's name returns their classes
npm run probe:pool-counts   # every surface agrees how big a pool is
npm run probe:series-resume # a resumed series charges only what is owed
npm run probe:role-chip     # the header names the area you are in
npm run probe:page-height   # no page is a hundred screens tall (Playwright)
npm run probe:visual-liveness    # rich surfaces stay rich, money stays plain
npm run probe:paid-receipt  # a paid screen carries amount, date and reference
npm run probe:anonymous-questions   # anonymity is switchable, never retroactive
npm run probe:recording-control     # who may start a recording, and who asked
npm run probe:live-room     # a live class opens, and closes again after
npm run verify:fresh-chunks # is the server serving the code on disk?
npm run verify:migrations   # structural check, no DB needed
npm run migrate -- --env qa # apply migrations (qa | prod)
npm run migrate:pg -- --dry-run   # QA migrations through `pg` (no psql needed; IPv6-literal)
npm run migrate:pg -- --to 230    # apply only through 230 — a DRAFT in the folder must not ship
npm run bootstrap:admin     # first admin only, once per environment
npm run qa:behaviour        # real-role checks on the live QA project (rolled back)
npm run qa:anon-surface     # every unguarded anon-callable definer must be decided by name
node scripts/qa-test-personas.mjs [--apply] [--password-login on|restore]
                            #   QA test logins (creds appended to .env.local, never printed)
node scripts/qa-app-journeys.mjs <url> [--payments]   # the app on a Supabase-driver server,
                            #   real /login; --payments = real Razorpay TEST order + signed
                            #   webhook (needs a server with PAYMENTS_DRY_RUN=false)
npm run probe:razorpay-live # the Razorpay test API itself: auth, paise orders, signatures
npm run probe:faded-controls     # every page: faint outlines, low-contrast labels/icons/fields
node scripts/probe-search-discover-golden.mjs <url> [--record] [--golden <file>]
                            #   Search/Discover frozen — new features off must change nothing
npm run backup:db -- --env qa|prod   # free-tier backup (NDJSON + sha256 manifest)
npm run cron:tick           # POST every /api/cron route with the bearer (any host)
NEXT_DIST_DIR=.next-build npm run build  # a build beside a running dev server
node scripts/screenshots-index.mjs   # screenshots/index.html — new features / existing / before
```

⚠️ **WARM A FRESH SERVER BEFORE A PROBE, INCLUDING `/api/config` AND `/api/admin/flags`.**
A probe that flips a flag and then polls `/api/config` for 30s fails on a cold
Turbopack server, because compiling those routes alone can take longer than
that — `probe:credit-expiry` reported "the store credit rail would not switch
on" on 4 Oct 2026 while the flag had in fact switched. Re-run on the warm
server: PASS. Warm with real content checks, never just status codes.

⚠️ **A DEV SERVER THAT ANSWERS EVERY REQUEST WITH AN EMPTY 200 IS WEDGED, NOT FAST.**
Adding `src/instrumentation.ts` to a running dev server put both servers into
this state on 3 Oct 2026 (health, sign-in and pages all `200` in ~5 ms with no
body and no content-type), and a warm-up that only checked status codes read it
as healthy. Check for a body and `text/html`, and restart after creating
instrumentation. Screenshots taken while agents are editing files catch pages
mid-recompile and come out blank — freeze the code before a capture run.

## Non-negotiable rules

1. **Money is integer paise.** Never floats. `₹99.00` is `9900`.
2. **Every money mutation is idempotent**, keyed by an external event id.
3. **RLS on every table.** Default deny, then grant explicitly.
4. **Migrations are plain SQL** in `supabase/migrations/`, forward-only, numbered. Never edit schema in the Supabase dashboard.
5. **No `any`** in auth, identity, verification or payment code.
6. **Every privileged mutation writes an audit row.** `audit_log` is append-only, enforced by trigger.
7. **Fail closed** on flags, safety and payments. Fail open only on cosmetics.
8. **Validate at the boundary with Zod** before touching a service.
9. **Never store** bank account numbers, PAN, or passwords. Payout details live at the gateway; we keep an opaque reference.
10. **Never let money land in our own bank account** — the licensed payment aggregator holds and splits funds. This is a regulatory requirement, not a preference.

## Portability seams — ESLint enforces these

The Supabase SDK may be imported **only** inside these directories:

| Seam | Only place the vendor appears |
|---|---|
| Data | `src/lib/db/client.ts` |
| Auth | `src/lib/auth/*` |
| Storage | `src/lib/storage/*` |
| Payments | `src/lib/payments/*` |

Everything else goes through repositories or provider interfaces. Store storage **paths**, never URLs. No Supabase Realtime or Edge Functions in business logic.

⚠️ **IMAGES GO THROUGH `media_assets` (184). DO NOT ADD A `*_image_path` COLUMN.**

Three buckets, three different answers to "who may read this": `verification-documents` (never public), `note-attachments` (public once the note is), `media` (public **only** after a human approves it). One table with a `kind` discriminator covers avatars, session previews, portfolio and workshop images, so there is one review queue and one answer to "what is shown while it is pending" instead of five that drift.

- **Keys are immutable and name their asset**: `avatars/{userId}/{assetId}/original.{ext}`, built by `mediaAssetPath`. Replacing a photograph writes a NEW asset at a NEW key. A mutable key would let an approval be inherited by bytes no human reviewed — and a CDN makes that worse, serving the approved image for a while and then quietly switching.
- **Every write is an RPC** (`register_media_asset`, `moderate_media_asset`, `withdraw_media_asset`). The table's only policy is `for select`, and a `.update()` against a table with no UPDATE policy **does not error** — it matches zero rows and returns success, which is exactly how `gateway_order_id` stayed NULL until 182.
- **Read through `avatarUrlsFor()` in `src/lib/media/service.ts`**, which resolves a 5-minute signed URL at render time and returns an empty map when `enableProfilePhotos` is off. That is the kill switch: one toggle drops every photograph from every surface without a deploy.
- ⚠️ **A PHOTOGRAPH IS NOT AN IDENTITY CLAIM.** Approving means an image is acceptable to show; it is not a statement about who the person is, and it creates no badge. `imageUrl` and `verified` are independent props on `<Avatar>` and neither derives from the other — if having a photograph ever implied the ring, a photograph would be all an impersonator needed. Verification stays a document review under `verified_title`.
- **The lettermark is the normal case, not a fallback.** Photographs are optional and most people will never add one, so no surface may nag, score or "complete"-prompt towards uploading one. Asserted by the `photograph-is-optional-and-not-a-badge` journey.
- **Review is `requireScope("safety")`, never `requireAdmin()`** — 023 exists so the person clearing the verification queue cannot also look at every photograph a stranger uploaded.
- Covered by `npm run probe:photos` (35 assertions, every state transition, real Postgres).

**Data access is `store()` from `@/lib/db`.** Route handlers, services and server components never call `db()`, never see a query builder and never see a snake_case column name — repositories in `src/lib/db/repositories/` map rows to the camelCase domain types in `src/lib/db/types.ts`. `serviceStore()` is the RLS-bypassing variant, for work with no user session to scope to (the notification service, scheduled sweeps).

**One env var picks the driver — there are now THREE:**

| `DB_DRIVER` | What it is | RLS |
|---|---|---|
| `mock` | offline, CSV-backed under `mock-data/`, local disk for storage. The documented default. | simulated (`src/lib/db/mock/rls.ts`) |
| `pglite` | **real Postgres 18.3, in-process, no Docker and no cloud.** All 173 migrations, real triggers, real CHECKs. `npm run dev:pglite` (sets `PGLITE_SEED_CSV=1` too — both matter). `src/lib/db/pglite/` | **enforced by Postgres** |
| `supabase` | real Supabase project | enforced |

Production refuses to boot on `mock` **or** `pglite` (the latter lives in the server process, so every restart would start empty).

**`pglite` is the driver that answers access-control questions honestly.** The mock cannot enforce RLS, only simulate it — and the simulator is ours, which is exactly how migration 162's cohort-admin `payment_orders` leak was possible. Under the bridge, `.rpc()` becomes one generic `select * from public.fn(…)` against the **real** 717 functions instead of the 16,577 lines of `mock/rpc.ts`. Do not delete `mock/rpc.ts`: `mock` is still the default and 1160 unit tests depend on it.

⚠️ **Applying a migration proves nothing about its body.** `create function` validates plpgsql syntactically and never resolves identifiers, so a function can apply cleanly and be incapable of running. **This has now happened FIVE times:**

- **164** — `feature_flags_for_current_user` with a self-referencing CTE and no `recursive`, raising `42P01` on every call. Every gated feature would have read OFF in production while the console showed it on. Fixed in **169**.
- **065** — `list_questions` is `returns table (id uuid, …)`, so `id` is also an *output parameter name* and its unqualified `sessions.id` references were ambiguous. It failed on every call, and because the class page renders the questions panel, **`GET /sessions/<id>` answered 500 for every visitor.** Fixed in **170**.
- **117** — `recommend_learning_feed_explore` projected nine columns unqualified in a CTE, all of them output names. **`/search` threw for every signed-in learner, on every query.** HTTP stayed 200 the whole time: the throw happened during server render and surfaced as a client pageerror. Fixed in **171**.
- **060** — `claim_integration_events` did `set attempts = attempts + 1` where `attempts` is an output name, so **no institution webhook batch could ever be claimed.** Fixed in **171**.
- **125** — `admin_set_flag_rollout` writes `flag_audit.scope = 'flag_rollout'`, a value the CHECK constraint does not allow, so it raised `23514` on every call. **An admin could never change a flag's rollout at runtime and the `rollout='none'` emergency stop was unreachable.** Fixed in **173**.

`npm run test:bridge` CALLS all 609 functions and classifies failures by SQLSTATE; structural codes fail the run, business refusals do not.

⚠️ **THE SWEEP HAS TWO BLIND SPOTS, AND ALL FIVE ABOVE FELL INTO THEM.**

1. **It was missing `42702` (ambiguous_column)** — the exact code this family raises. It had `42P08` and `42725`, the two neighbours, and reported "0 STRUCTURAL BUGS" through the lot. Now added; it found 060 immediately.
2. **It runs unauthenticated.** plpgsql only resolves a statement when that statement executes, so anything behind an `auth.uid()` branch is never compiled — that is why 117 was invisible — and anything behind `require_scope` is filed as a business refusal, which is why 125 was. 

So the sweep is necessary and not sufficient. **164 was caught by the migration chain, 170 by `npm run journeys` driving the real UI, 171 by `scripts/monkey.mjs` walking the app as a persona, and 173 by driving the admin API over HTTP.** 53 journeys, UI → API → real Postgres, currently **53 passed / 0 failed / 0 blocked** with zero unexpected console errors.

⚠️ **AND BROWSER-DRIVEN IS NOT THE SAME AS BROAD.** 52 green journeys sat happily on top of `profiles.username = null` for four personas, because not one of them ever RESOLVED a person — they sign in through the id-based `mock_uid` cookie and assert on pages. Coverage is a function of what you assert. `personas-are-findable-by-username-and-phone` now closes that specific hole.

**Personas: two sets, for two jobs.** The seven original ones are each named for the edge case they carry (`newbie` is the empty account, `mentor2` is verification-pending) — right for fixtures, misleading for a demo. Five ordinary accounts now cover the five role shapes: `rahul` (learner), `gita` (partner), `raj` (both), `ishani` (institution owner), `alex` (partner in tech, so career advisory is deliverable). Seeded by `scripts/seed-extra-personas.mjs`, idempotent because `mock-data/` is also what the pglite loader restores.

⚠️ **`/demo/personas` is gated by a credential now** — it used to hand out a staff-admin session to anyone who could reach the URL. Set it with `scripts/set-lower-env-login.ts`; the same credential also opens `/admin/test-lab/login`. **`$` in `TEST_LOGIN_PASSWORD_SCRYPT` must be escaped as `\$`** or dotenv-expand eats the field separators and every login reads as "wrong password" — the script handles it, hand-editing does not. The gate is on the PAGE, not on `/api/dev/mock-signin`: 64 callers reach that route directly and none has a browser cookie.

⚠️ **A feature flag has SIX inputs, not one. Read the resolver in 169 before reasoning about any of them.**

`feature_flags_for_current_user` resolves, in this order:

```sql
f.rollout = 'none'      -> false                             the kill switch
o.user_id is not null   -> o.enabled                         a per-user override
f.rollout = 'listed'    -> false                             named people only
v_uid is null           -> coalesce(f.anonymous_enabled, f.enabled)
v_role = 'learner'      -> coalesce(f.learner_enabled,  f.enabled)
v_role = 'mentor'       -> coalesce(f.mentor_enabled,   f.enabled)
else                    -> f.enabled
```
…then any ancestor resolving off suppresses the leaf (`parent_key`, walked recursively, bounded at ten levels).

- **`rollout`** (125) — `none` | `listed` | `all`. `enabled` is DERIVED BY A TRIGGER and forced false under `listed`, so anything reading `enabled` raw fails closed. **The kill switch is `rollout='none'`, not `enabled=false`** — an override is evaluated *before* the `listed` check.
- **Per-user overrides** (034) — `feature_flag_user_overrides`, set via `admin_set_flag_user_overrides(key, identifiers, 'set_on'|'set_off'|'clear', reason)`. Identifiers resolve by id, username, email or last-10 phone digits, and an ambiguous match is REFUSED rather than guessed.
- **Audiences** — `learner_enabled` / `mentor_enabled` / `anonymous_enabled`, where `null` inherits the master. So turning the master on does **not** necessarily reach a learner: `enableCohorts.learner_enabled` is an explicit `false` (037). Anything toggling a flag for a test must set the audience too, or it asserts against a door it never opened.
- **`parent_key`** — hierarchy, applied as suppression only.

⚠️ **WRITING A NEW FLAG: `insert … (enabled, rollout) values (false, 'all')` CREATES AN *ENABLED* FLAG.**

`sync_flag_rollout` (125) is `before insert **or update**` and ends every branch with `new.enabled := (new.rollout = 'all')`. `enabled` is not an input — it is derived, and the value you wrote is discarded. Migration 177 shipped `enableRuntimeBranding` **ON** this way, with its own comment and my report to the user both saying it was off.

- **To ship a flag off, write `rollout = 'none'`.** Setting `enabled` is at best a no-op.
- **Set the three audiences explicitly** if the flag should not reach everyone the moment the master goes on — `null` inherits.
- **`is_connected = true` asserts a runtime reader exists**, and `verify:flags` fails the build if none does. A flag over an unbuilt feature is `false` until the change that gives it a reader. (177 got this wrong too, for `enableInternationalPayments`.)
- 178 adds `feature_flags_enabled_matches_rollout`, so an inconsistent pair now fails at write time instead of applying and lying. It rejected **zero** existing rows — but it did reject **52 seed CSV rows**, because `mock-data/feature_flags.csv` omitted `rollout` for 96 of 170 flags and the column default is **`'all'`**, the most permissive value. They still resolved OFF (the resolver falls through to `enabled`), so nothing leaked — but the documented kill switch was unreachable for all 52. The CSV now states `rollout` explicitly on every row.

**Why none of this was visible:** `runtime_branding` seeds empty, so an enabled branding flag over zero rows renders the compiled brand and looks perfect. Found by reading `/api/config` over HTTP, not by reading the migration.

⚠️ **Do not read the resolver from 034.** It is the oldest version and begins `not f.enabled -> false`, which 125 replaced. Reading it cost real time today and produced a confidently wrong statement about the kill switch.

**The product name is `brand.name` from `@/config/brand`.** Never a literal, in UI or in message templates. The name is not settled.

## Identity model — read this before touching auth

**One human = one profile. Roles are memberships, not a column.**

The same person is a learner *and* becomes a mentor the day results drop. Approving a mentor **adds** a role; it never overwrites the learner identity or history.

- `profiles` — identity, timezone (IANA name), `is_internal`
- `role_memberships` — `(user_id, role)` with status `active | pending | suspended | revoked`
- `learner_profiles` / `mentor_profiles` / `admin_profiles` — role-specific data

**The `active_role` cookie is a performance hint, never an authority.** Every guard re-validates it against `role_memberships`. See `src/lib/auth/guards.ts`.

⚠️ **SIGN-IN AND SIGN-UP ARE TWO DOORS, AND EACH REFUSES WHAT THE OTHER HANDLES. Locked.**

| | Refuses | File | Creates an account? |
|---|---|---|---|
| `/login/phone` | a number with **no** account (`ACCOUNT_NOT_FOUND`) | `src/lib/auth/phoneSignIn.ts` | never |
| `/signup` | a number that **has** an account (`PHONE_ALREADY_USED`) | `src/lib/auth/phoneSignUp.ts` | yes — **with a username** |

There is no number for which both succeed and none for which both fail, so a person is always told which door is theirs. Neither file may grow the other's behaviour.

**Sign-up asks for name and username BEFORE sending the code.** Not cosmetic ordering: a username can be refused while it costs nothing, whereas asking after verification means a taken handle burns the one-time code too — punished twice for one recoverable mistake. `completePhoneSignupSchema` makes both non-optional, so the rule lives at the boundary (rule 8), not in the form.

Until this existed **the product had no sign-up at all.** Every route named "register" or "join" starts with `getIdentity()` — they add a role or fill a profile for someone who already has an account. Accounts appeared only as a side effect of signing in: Supabase creates a user for an unknown magic-link email (`sendMagicLink` doesn't pass `shouldCreateUser: false`; the default is true) or a first Google/Microsoft sign-in. `signUpWithPassword` exists in `lib/auth/browser.ts`, is unit-tested, and **no screen calls it.**

⚠️ **The magic-link and OAuth paths still create accounts with `username: null`.** Only the phone path is closed. Closing the other two needs a step after first sign-in, and is not built.

⚠️ **USE `LOCAL_DB`, NOT `MOCK_DB`, FOR "MAY I USE LOCAL DISK / A LOCAL COOKIE / A DEV ROUTE?"**

`LOCAL_DB = MOCK_DB || PGLITE_DB`, exported from `@/lib/db`. Reach for `MOCK_DB` only when you specifically mean the CSV mock and **not** real in-process Postgres — which is rare, and worth a comment saying why.

This distinction has caused **six** defects. Two were fixed and written up here; **four more then sat in the tree for a day because nobody grepped for the pattern** — the storage seam (verification upload answered 500 on every attempt, so mentor verification was entirely broken), account recovery, recording upload, and `/demo` (404 outright). A documented trap is not a fixed trap: after the second instance, sweep.

⚠️ **`MOCK_DB` IS NOT "THE LOCAL DRIVER" — THERE ARE THREE.** `if (MOCK_DB) … else <Supabase>` sends `pglite` down the Supabase branch, which has no service-role key. This shipped twice: phone sign-in could not work at all on pglite, and the first draft of sign-up answered `403 FEATURE_DISABLED`. Use `MOCK_DB || PGLITE_DB`. Both local readers also need the cookie **pair** `mock_uid` + `mock_boot` — setting only the first yields a "signed in" response that 401s on the next request.

⚠️ **PHONE OTP SIGNS YOU IN. IT NEVER CREATES AN ACCOUNT. This is locked — do not "helpfully" restore it.**

`sendPhoneSignin` refuses an unknown number with `ACCOUNT_NOT_FOUND` **before a code is generated**, and `completePhoneSigninAndRespond` refuses it again for anything posting straight at the route. An unrecognised number is sent to `/join/learner`.

It used to do the opposite: `existing_user_id = null` meant *create the account*, in both drivers. Migration 041 is not at fault — `complete_phone_signin` correctly returns a verdict and writes nothing; the application layer above it did the creating, with `username: null` and whatever name an optional field on the sign-in form collected.

**That is where every null-username account came from, and a null username is not cosmetic:** every person-picker in the product resolves by username, so such a person is fully signed in and findable by no other human — uninvitable to a batch, unaddable as a co-teacher or institution staff, untargetable by a flag override.

Two things worth carrying forward:

- **Nothing caught it.** The 9 tests in `mock/phoneSignin.test.ts` passed throughout because they cover the RPC layer, which was never wrong. 53 UI journeys passed because **not one ever typed a phone number that was not already a persona**, so the only branch that created anything was never executed. A green test at the layer below says nothing about the layer that calls it.
- **The accepted trade-off.** Refusing at `/send` tells an unauthenticated caller whether a number is registered. `consumeBoth` rate-limits the route, bounding enumeration without preventing it. Refusing *after* the code is checked would leak that only to someone holding the SIM, but pays for an SMS on every wrong number. This is a decided product trade, not an oversight.

Covered by `npm run probe:phone-signin` and the `phone-otp-is-signin-not-signup` journey, which asserts `/api/me` still answers **401** — a refusal that nonetheless issued a session would be worse than the original bug.

**Admin is internal staff only.** Three database-enforced conditions: `granted_by` present, `granted_by` ≠ target, and the target has `is_internal = true` with an email domain in `admin_email_domains`. There is no public admin registration route and there never will be.

## Feature flags

Flags and verticals live in Postgres and toggle at runtime — no deploy. Read through `src/lib/config/flags.ts` (**5s** cache — `CACHE_MS=5_000`; this file said 30s and was wrong — fails closed).

**A toggle does NOT reach an open tab. There is no push.** No websocket, no SSE, no polling of `/api/config` — so a learner sees a flag change on their **next navigation or refresh**, not in place. Server-rendered gates pick it up on the next request; client components on their next mount. `invalidateConfigCache()` runs in the process that served the PATCH and **nowhere else**, so on multi-instance prod the other instances carry a stale value for up to the 5s TTL. Worst case for a toggle to be universally visible: 5s plus one navigation.

**Dormant verticals are absent from the payload, not hidden.** Gym, dietician, GATE etc. cannot be selected even by crafting a request; RLS enforces the same rule.

## Timezones

Mentors and learners are in different zones. Store `timestamptz` in UTC, store IANA names (never offsets), and render **both** the session's canonical zone and the viewer's local time. Use `<SessionTime>` — it is the only component that renders an instant.

## Environments

Two: **qa** and **prod**, with separate Supabase projects and separate Render services.

- `develop` branch → deploys to QA
- `main` branch → deploys to prod
- Migrations run against **QA first, always**. Never prod-first.
- QA has seed data; prod never does.
- See `docs/ENVIRONMENTS.md`.

## Where the detail lives

Read these when working in the relevant area — do not re-derive decisions:

| Topic | File |
|---|---|
| Architecture decisions (ADRs) | `docs/architecture.md` |
| Environment setup & deploy | `docs/ENVIRONMENTS.md` |
| Epics, stories, sequencing | `docs/backlog.md` |
| Acceptance criteria (224 Gherkin scenarios) | `docs/acceptance-criteria/` |
| Legal & compliance constraints | `docs/compliance.md` |

## Current state

> **`docs/STATUS.md` is the canonical, measured build status.** Read it
> before planning anything. The summary below is a pointer, not a substitute.
>
> Measured 2 Sep 2026: **210 tables, 716 functions, 300 policies, 109
> triggers, 246 API routes, 116 pages, 81 unit-test files, 43 feature files
> / 361 scenarios**, now on **173 migrations**. Payments, escrow, refunds,
> payouts and invoices are built and gated behind flags that default OFF.
>
> **All 173 migrations execute against real Postgres, and so does the whole
> app** — PGlite (Postgres 18.3, in-process; `npm run test:db` for the
> chain, `npm run dev:pglite` for the product). The migration chain found
> and fixed 16 deploy-blocking defects; **driving the real UI against it
> then found two more that the chain itself could not see** (164 and 065,
> fixed in 169 and 170 — see the driver table above for why). `npm run
> journeys` is **53** UI journeys through UI → API → real Postgres: **53 passed, 0 failed, 0 blocked, 0 console errors** as of 4 Sep 2026.
>
> Limits that remain: PGlite is single-connection so concurrency races are
> reasoned rather than demonstrated; `auth.uid()`, `auth.users` and
> `storage.buckets` are local shims.
>
> ⚠️ **THIS LINE USED TO SAY "NOTHING HAS YET RUN AGAINST A CONNECTED SUPABASE
> QA PROJECT", AND IT HAD BEEN FALSE SINCE 27 SEP.** A QA project (ref
> `juozpkxmfcecksmxmlgl`, ap-southeast-2) was connected then — `docs/STATUS.md`
> records that session and the six live defects it found. On **2 Oct 2026**
> the ledger stood at 205 recorded while 206–210 had been applied BY HAND in
> that session and never recorded, so the first full run collided on 210
> (`policy "mentor_self_insert" already exists`). 210 was made idempotent, all
> **224 migrations are now recorded**, and `npm run qa:behaviour` passes 14/14
> on real roles and seed data. Still true: the app-level tests have not run
> against Supabase (the legacy `service_role` key is not in `.env.local`), and
> the Razorpay payout leg (Route) is unverified.
>
> **Three things only a connected project can show, and PGlite structurally
> cannot:** (1) its harness re-grants `EXECUTE` on every function after the
> migrations, so no test there can see a `revoke` work — `revoke … from public`
> does NOT remove Supabase's default grants to `anon`/`authenticated`, and 225
> closed a volatile write (`apply_support_email_webhook`) that 051 had "locked
> down" that way; (2) `schema_migrations` was the one public table with RLS off;
> (3) hand-applied schema changes. Run `npm run qa:anon-surface` after any
> migration that touches grants. **The direct DB host is IPv6-only**, and a VPN
> that removes the IPv6 route (GlobalProtect does) makes it unreachable; there
> is no `psql` on the owner's machine, so use `npm run migrate:pg`, not
> `migrate.mjs`.

⚠️ **TWO WAYS THE MEASURING APPARATUS LIES. BOTH COST REAL TIME ON 15 SEP
2026, AND BOTH MAKE A DEFECT DISAPPEAR RATHER THAN MERELY GO UNSEEN.**

1. ~~**A `security definer` call leaves the PGlite connection in a different
   role.**~~ **TESTED AND FALSE — see `pglite/definerRoleLeak.test.ts`.**

   I claimed this after mutation-testing the `campaign_learner_counts` fix:
   the reverted code came back **correct** while an unused definer call
   remained, and removing that call reproduced the bug instantly. I
   attributed it to role state surviving the call, and wrote it here as a
   trap.

   The test disproves it on real Postgres. A stranger sees **0**
   `campaign_members` rows; the definer aggregate correctly gives them the
   count; and the read after it — **and inside the same session as it** — is
   still 0. `withSession` does `set local role` inside an explicit
   transaction and `SET LOCAL` reverts on commit, which is why.

   **And the real cause was trap 2 below, not a third phenomenon.**
   Re-running the same mutation end-to-end — the broken row-count read with
   the now-unused definer call still in place — returns the DEFECT value
   (`0`) on ten consecutive reads. The definer call has no effect on the
   read after it, proven twice: in-process, and over HTTP. The single
   anomalous `2` came from a **stale compiled module** — that measurement
   was one request taken shortly after an edit, while the run that showed
   `0` had warmed the route three times first.

   So the two traps collapse into one: **there is no role leak, and the
   thing that actually misleads you here is a stale module.** That has a
   guard now (`npm run verify:fresh-chunks`). The practical rule survives
   for a simpler reason than I gave it: a freshly started server is serving
   the code you just wrote.

   The lesson worth keeping: I turned one confusing measurement into a
   confident causal claim and wrote it into the guide. A mechanism nobody
   tested costs more than an unexplained observation, because the next
   person reasons from it — and in this case the invented mechanism hid the
   real one, which was already documented two paragraphs down.
2. **Turbopack serves a stale client chunk per route.** After editing
   `RoleSwitcher`, `/mentor/demand` reported the new label and
   `/mentor/verify` the old one — same code, same user, same request batch. I
   chased three wrong hypotheses (nested layout, missing `force-dynamic`, a
   second component) before adding temporary `data-debug-*` attributes and
   finding `/mentor/verify`'s button carried **none of them**. `rm -rf .next`
   fixed both. **A rendered attribute that is either present or absent
   separates "wrong logic" from "old code" in one request; reading the source
   cannot.**

   `npm run verify:fresh-chunks` now compares the newest app source against
   the chunks the running server actually links. It REPORTS rather than
   fails, because Turbopack rebuilds per route and a chunk for an unopened
   route is legitimately older — `--strict` for CI. It is weaker evidence
   than the attribute trick, so when a negative result surprises you, still
   instrument.

Corollary for screenshots and probes: **an arrangement that mutates shared
fixtures must be idempotent**, because it runs once per device profile.
Non-idempotent arrangements are why shots 43–45 were missing from every
profile after the first — and shot 43 did not even fail, it silently
photographed a returning buyer under the name `checkout-first-time`.
>
> ⚠️  **The sprint notes below are HISTORICAL and were written at sprint 3.**
> They understate the build by roughly an order of magnitude. Do not read
> them as current scope — read `docs/STATUS.md`.

**Sprint 1 done:** migrations 001–007, identity + role memberships, role guards + switcher, feature flags, audit log, admin internal-only grant, registration APIs, page-level UI.

**Sprint 2 done:**
- **S9.1/S9.2 notifications** — migrations 008–009, `notify()` / `notifyAll()`, WhatsApp-primary with same-call email fallback, `NotificationBell`, `/settings/notifications` with transactional notices visibly locked. `NOTIFICATIONS_DRY_RUN=true` records the row and logs the message, so everything works before WhatsApp Business verification clears.
- **Campaigns and peer invites** — migration 010. The five moat events are wired where they happen, in `src/lib/campaigns/service.ts`: `invite_received`, `invite_accepted`, `pool_reached_floor`, `mentor_accepted_campaign`, `campaign_expiring`. Idempotency is the `notification_log` unique constraint, not caller discipline.
- **Mentor verification** — migration 011, storage seam, `/mentor/verify`, `/admin/verifications`. Approval **adds** the mentor role inside `admin_review_verification()`; serving-government approval requires an explicit acknowledgement; `verified_title` is written once and is immutable.

**Sprint 3 in progress:**
- **S12.1 public mentor profile** — migration 012, `/mentors/[id]`. Served by the `get_public_mentor` security-definer projection, NOT a table read: `profiles_self_read` correctly hides profiles from the public, and RLS cannot restrict columns, so widening it would have exposed email and phone. 404 for anyone who is not an active verified mentor. Rating average withheld below 5 ratings — withheld in Postgres, not in the UI.
- **S12.2 profile links** — allowlist by exact hostname (`src/lib/mentors/links.ts`, 27 unit tests). Shorteners, payment and messaging domains refused with their own explanatory codes. Everything starts `pending_review`; editing an approved link resets it; a mentor cannot approve their own. Rendered only via `ProfileLinks.tsx` with `rel="noopener noreferrer nofollow"` and the hostname visible.

**Sprint 3 remaining:** S12.3 DigiLocker Phase 1 (signature validation may warrant a Python service — Node's PDF-signature story is thin), S12.4 free campaigns.

**Sprint 2 remaining:** phone verification (S2.3) — mentor registration is impossible on a real database until this lands. Payment capture after `mentor_accepted_campaign`, and the mentor at-risk alert (F26 scenario 4). Sentry + PostHog still unwired.

**Regression register:** `tests/REGRESSION.md`. A story is not done until its row exists there.

**Time-based notifications** run from `POST /api/cron/campaign-sweep` with `Authorization: Bearer $CRON_SECRET` — not pg_cron. It fails closed when the secret is unset, and is safe to run as often as you like.

## Style

- Direct, concise code. Comments explain *why*, not *what*.
- Prefer server components; use client components only for interactivity.
- shadcn/ui + Tailwind. Accessible by default — keyboard nav and visible focus are requirements, not polish.
- Vertical slices: a story ships DB + API + UI together, never one layer at a time.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
