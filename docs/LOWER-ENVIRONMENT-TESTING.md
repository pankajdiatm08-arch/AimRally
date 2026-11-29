# Lower-environment testing

This build uses the same application routes, repositories, feature flags and migrations in lower environments and production. Environment seams select mock or real providers; no feature-specific production fork is required.

## 1. Install and configure

```bash
npm ci
cp .env.example .env.local
```

For local lower-environment testing, keep:

```dotenv
NEXT_PUBLIC_APP_ENV=development
DB_DRIVER=mock
PAYMENTS_DRY_RUN=true
OTP_DRY_RUN=true
NOTIFICATIONS_DRY_RUN=true
LIVE_PROVIDER=mock
TEST_LOGIN_USERNAME=pkumar
```

Set the lower-environment login with one command. It writes both variables
and handles the escaping described below:

```bash
npx tsx scripts/set-lower-env-login.ts <username> <password>
```

That one credential opens both lower-environment doors:

| Door | What it does |
|---|---|
| `/demo/personas` | Asks who you are, then lets you choose a seeded persona — Ravi, Anita or staff admin, with the other seeded states behind a disclosure |
| `/admin/test-lab/login` | Signs you in as the seeded internal platform-admin profile |

> ### ⚠️ Setting it by hand destroys the credential silently
>
> `npm run test-login:hash` prints `scrypt$32768$8$1$<salt>$<key>`. Next loads
> env files through **dotenv-expand**, where an unescaped `$` starts a
> **variable reference** — and `$` is this encoding's field separator. Pasting
> the value as printed delivers `scrypt-9dkAj9J…` to the process: 21
> characters, no fields. `parseTestLoginCredential` returns `null`, and every
> login reads as **"wrong password"** with nothing pointing at the env file.
>
> **Quoting does not help.** `\$` is the only escape dotenv-expand honours:
>
> ```dotenv
> TEST_LOGIN_PASSWORD_SCRYPT=scrypt\$32768\$8\$1\$<salt>\$<key>
> ```
>
> This is almost certainly why the credential was never successfully
> configured before: the instructions that used to be here were the trap.
> `verifyDemoOwner` now logs the field count on a rejection so the next
> occurrence names itself.

Never store the plaintext password — only the hash.

Both doors return 404 unless a local driver is active (`mock` or `pglite`),
and production refuses to boot on either.

## 2. Start and sign in

```bash
npm run dev
```

For the real schema rather than the mock, use `npm run dev:pglite` instead —
same app, real Postgres in-process, demo dataset loaded.

Open:

- **`/demo/personas`** — asks for the owner credential, then lists the
  identities. This is where the one-click personas live; they were moved off
  `/login`, where a row of one-click accounts including "Staff admin" read as
  though the product hands out admin access.
- `/admin/test-lab/login` — the same credential, but signs you in *as* the
  internal admin profile.
- `/admin/test-lab` — create learner, mentor and learner-plus-mentor profiles
  in specific states.

### The personas

Two sets, for two different jobs.

**Ordinary accounts** — one per role shape, deliberately unremarkable. Use
these for walkthroughs and demos:

| Persona | Role | Phone (for `/login/phone`) |
|---|---|---|
| Rahul Verma | learner | `+91 90000 00013` |
| Gita Nair | verified partner (CTET) | `+91 90000 00014` |
| Raj Malhotra | learner **and** partner (SSC) | `+91 90000 00015` |
| Ishani Roy | owner, Kolkata Coaching Centre | `+91 90000 00016` |
| Alex Fernandes | partner in **tech** — career advisory | `+91 90000 00017` |

**Edge-case accounts** — each named for the state it carries (verification
pending, waitlisted, just registered, and so on). They live behind "Other
seeded states" on the picker. Every one exists to make a specific state
reachable; Meera in particular is the empty account, and is the one to check
before shipping a screen.

### Signing in as an ordinary user

> **There is no password login on a local driver.** `signInWithPassword`
> reaches Supabase's GoTrue, which does not exist on `mock` or `pglite`, and
> `enableEmailPasswordLogin` ships off with the provider not enabled in
> Supabase either. Do not add a local password store for learners — rule 9
> forbids us holding passwords, and a second password implementation is its
> own problem (see `tests/REGRESSION.md`).

Three paths work today. The first is new as of **6 Sep 2026** and is the one
to exercise before a release, because it is the only one a stranger can use.

1. **`/signup` — create an account, as a real new user would.** Name,
   username, mobile, then the code. Works entirely offline.

   The code is **printed to the terminal running `npm run dev:pglite`**,
   exactly like this:

   ```
   [otp:dry-run] → +919812345678
     796418 is your LearnRelay verification code. It expires in 10 minutes. Do not share it with anyone.
   ```

   Worth testing deliberately, because each of these was a defect fixed the
   day sign-up was built:

   | Do this | Expect |
   |---|---|
   | Username `ravi` (already held) | `409` — *"ravi is already taken. Try another username."* Checked **before** the code is consumed, so a taken handle costs a retry, not the OTP |
   | A number that already has an account | `409 PHONE_ALREADY_USED` + a link to sign in |
   | Leave the username blank | Refused at the boundary (`422`), not by the form |
   | Choose *I want to teach* | Lands on `/join/mentor`, not the learner questionnaire |

2. **`/login/phone`** — signing in as somebody who already exists.

   > ⚠️ **It refuses a number with no account** (`ACCOUNT_NOT_FOUND`) and
   > offers `/signup`. It used to CREATE an account for any unrecognised
   > number, which is where every `username: null` account came from. Do not
   > "restore" that — see the locked note in `CLAUDE.md`.

   **Not every persona can use it.** Sign-in requires a *verified* phone:
   **Meera** and **Staff Admin** have no phone at all, and **Sunil**'s is
   `phone_verified = false`. Reach those three through `/demo/personas`.

3. **`/demo/personas`** — sign in with the owner credential and click the
   persona. Faster, but it is identity *switching*, not signing in.

> ### ⚠️ Two things that will surprise you on `pglite`
>
> **The database is in memory.** An account you create through the UI is a
> real Postgres row with real constraints — and it is **gone on restart**,
> which reseeds from `mock-data/*.csv`. To make someone permanent, add a CSV
> row (`scripts/seed-extra-personas.mjs` is the pattern).
>
> **Sign-up and sign-in share one rate-limit bucket**, keyed per caller — and
> `npm run journeys` uses the same routes. Whichever runs second can hit
> *"Too many attempts. Try again in N minutes."* **Restarting the dev server
> clears it.** Run the phone probes and the journey suite on separate fresh
> servers; both now report a rate limit as *blocked* rather than failed, so a
> red run means something real.

Adding or changing these personas: edit `scripts/seed-extra-personas.mjs` and
re-run it. It is idempotent, and `mock-data/` is also what the pglite loader
restores — a duplicated row there becomes a primary-key violation.

## 3. Suggested journeys

### Learner

0. **Create the account yourself at `/signup`** rather than picking a
   persona. Everything below behaves differently for somebody with no
   history, and this is the only way to see it.
1. Create or select a learner persona.
2. Discover a class or learning pool.
3. Reserve a free seat, or pay for one — see the payment sheet below.

**The payment sheet (offline).** With `PAYMENTS_DRY_RUN` on, `Pay` opens
`SandboxCheckoutSheet` instead of Razorpay's modal. It has the **same three
exits** as the live sheet, so all three are worth clicking:

| Exit | Expect |
|---|---|
| *Simulate a successful payment* | Server signs the webhook envelope with the mock secret and hands it to the **same** `handleWebhook` the real gateway hits — same verification, same idempotency, same amount check. Lands on `/orders?justPaid=1` |
| *Simulate a failed payment* | *"Payment was not completed. Nothing has been charged."* Nothing is written — faithful, because a real failure produces no captured webhook either |
| *Cancel* (or Escape, or the backdrop) | Sheet closes, no charge, you stay on checkout |

> **It asks for no card, UPI or bank details — not even fake ones.** That is
> deliberate: a form that looks like it takes credentials teaches people to
> type them into our pages. If you ever see a credential field appear here,
> treat it as a defect; a journey asserts it is absent.
>
> Signing happens **server-side** in `/api/dev/payments/simulate`, which is
> refused in production, refused off a local driver, refused unless payments
> are in dry run, and refused for anyone but the order's payer.
4. Wait for the mentor to open the room; the waiting screen transitions automatically.
5. Join, post chat, send a pulse and ask a question.
6. Verify attendance, progress, recording access and certificate eligibility.

### Mentor

1. Create or select a verified mentor persona.
2. Publish and schedule a class.
3. Configure refund terms, chapters, join window and optional co-mentor controls when their flags are enabled.
4. Open the live room.
5. Answer chat/questions and close the room.
6. Upload a recording through the direct resumable flow, attach optional VTT captions and publish it.

### Platform administrator

1. Open `/admin/flags`.
2. Set master, learner, mentor and anonymous states; add individual username/user-ID/email overrides.
3. Open `/admin/support`, reply to a guest and inspect provider-accepted/delivered/failed/bounced state.
4. Use `/admin/test-lab` to create additional profile states.
5. Use payout, verification, topic, review and operations queues as appropriate to the seeded data.

## 4. Required gates before a lower-environment release

**Static and unit — no server needed:**

```bash
npm run typecheck
npm run lint
npm run lint:gherkin
npm run verify:migrations
npm run test:unit          # 1197 tests / 87 files — runs on the MOCK driver
npm run a11y:scan
npm run docs:verify
npm run build
npm run preflight -- --env development
```

**Against real Postgres — this is the half that finds things.** Every gate
below runs on `pglite`; the mock cannot enforce RLS and, as
`tests/REGRESSION.md` records, has more than once agreed with code the real
schema refuses.

```bash
npm run db:pglite          # apply all 175 migrations to real Postgres
npm run test:db            # 12 cucumber scenarios / 46 steps
npm run test:bridge        # calls every SQL function, classifies by SQLSTATE
```

**Through the UI — start `npm run dev:pglite` first:**

```bash
npm run journeys           # 62 Playwright journeys, UI -> API -> real Postgres
npm run shoot              # 196 screenshots + overflow, clipping and 404 sweep
DB_DRIVER=pglite npm run test:e2e:smoke   # 8 Gherkin scenarios / 41 steps
```

Then, **on a second fresh server** (they share the phone rate-limit bucket):

```bash
npm run probe:signup       # creates an account through the product's own path
npm run probe:phone-signin # proves sign-in never creates one
npm run probe:branding     # 30 assertions: runtime brand and theme (177/178)
npm run probe:assessments  # 54 assertions: the whole exam lifecycle, flags ON then OFF
npm run multiuser          # 102 assertions: SIX people signed in at once, one live class
```

> ### Two of these need a **freshly booted** server, and will tell you so
>
> `multiuser` cancels a class and completes another; `probe:assessments`
> creates templates and sits exams. Under `DB_DRIVER=pglite` the database
> lives **inside the server process**, so a second run starts from the first
> run's leftovers — and then reports `SESSION_CLOSED` opening a room and
> `SESSION_CANCELLED` cancelling, both of which read exactly like product
> failures. `multiuser` checks its preconditions and aborts with the two
> commands to run; it does not guess.
>
> ### Why `multiuser` exists at all, when there are already 63 journeys
>
> Every journey drives **one** persona: sign in, act, assert, next journey
> replaces the session. So nothing in the suite could observe anything
> *relational* — whether the mentor sees the question a learner just asked,
> whether a non-participant is refused while a participant succeeds on the
> same endpoint in the same second.
>
> That gap hid a real defect for 150 migrations: **`list_chat` bypassed its
> own RLS policy**, so any signed-in person could read the full chat
> transcript of any class, author names included. Fixed in 179. Finding it
> required two identities alive simultaneously, which is what this script is.
>
> **Stated limit:** PGlite is single-connection, so simultaneous writes arrive
> serialised. Scenario 15 asserts the outcome is coherent and does **not**
> claim to prove concurrency — that still needs the Supabase QA project.

And two that need no server at all:

```bash
npm run scan:secrets       # working-tree secret scan; gates package-release
npm run scan:secrets:test   # 17 tests proving the scanner FINDS things
```

> **Why `scan:secrets` exists next to the CI Gitleaks job.** There is no git
> repository in this working copy — checked, not assumed — so the CI job
> protects nothing until this is pushed. And the artefact people actually
> receive is a **zip**: a credential inside it is exposed the moment it is
> shared, and no amount of history scanning sees that. `scan:secrets` runs
> inside `package-release` and aborts the archive.
>
> `scan:secrets:test` matters more than it looks. **A clean report from an
> unverified scanner is worse than no scanner** — it converts "nobody has
> checked" into "checked, clean", and the second stops anyone looking. So
> every rule has a positive case built from a realistic secret shape.

> ### ⚠️ Three things about these gates that are easy to get wrong
>
> **`npm run shoot` now fails the run.** It exits **non-zero** if any shot
> lands on a 4xx/5xx page. It always *printed* those — `N HTTP/navigation
> problem(s)`, naming page and persona — and exited 0, so two shots
> photographed 404 pages for weeks and one of them was hiding an RLS defect
> that made a `confirmed` class invisible to everyone. Overflow, clipping and
> console findings stay advisory on purpose: a check with false positives gets
> muted.
>
> **The smoke profile is NOT blocked on Supabase.** It was recorded as such
> for weeks and it was never true — `tests/support/env.ts` takes
> `driver: mock | pglite | supabase` and never reads the Supabase variables on
> a local driver. It was four stale fixtures. A blocker nobody retests becomes
> permanent.
>
> **`npm run test:unit` passing is not evidence about Postgres.** All 1197 run
> against the mock. The buy path was broken from migration 024 to 175 —
> `create_payment_order` never set the NOT NULL `payer_user_id` — while the
> mock set it correctly and every unit test passed.

> ### ⚠️ If a suite reports 404s and 500s on routes that plainly exist
>
> Suspect the **dev server**, not the product. A Turbopack dev server compiles
> routes lazily, and editing files while a suite runs against it corrupts the
> build manifest. The tell is in the server's stderr:
>
> ```
> Cannot find module for page: /api/sessions/[id]/join-requests/decide/route
> Could not find files for /_error in .next/build-manifest.json
> uncaughtException: [Error: aborted] { code: 'ECONNRESET' }
> ```
>
> Measured: one such run reported `/api/payments/checkout` as **404** and two
> unrelated reads as **500**, cascading into four blocked journeys — on a tree
> whose typecheck was clean and whose journeys had been 62/62 an hour before.
>
> **Recovery:** stop the server, delete `.next`, start it again, re-run. And
> do not edit source while a suite is running — the results are not about your
> code.

## 5. Production promotion

Promotion changes provider configuration and infrastructure, not product code:

- `DB_DRIVER=supabase`
- production Supabase keys and private buckets
- applied migrations **001–175** (was written as 001–051; corrected 6 Sep 2026)
- production callback allowlist
- Razorpay credentials with dry run disabled
- notification, OTP and live-provider credentials

> ### ⚠️ What production must NOT have, and what nobody has tested
>
> **`/api/dev/*` must be unreachable.** `/api/dev/payments/simulate` mints a
> signed capture webhook. It refuses when `IS_PRODUCTION`, refuses off a local
> driver and refuses unless payments are in dry run — three independent locks
> — but it should never be reachable in the first place.
>
> **`pglite_create_phone_account` exists only in the PGlite shim**, never in a
> migration, deliberately: a security-definer function that mints accounts has
> no business in a production schema. `contract.test.ts` fails the build if a
> `pglite_`-prefixed function ever appears in `supabase/migrations/`.
>
> **Nothing has ever run against a connected Supabase project.** That is the
> single remaining structural gap. In particular the Supabase branch of
> sign-up (`admin.auth.admin.createUser` in `phoneSignUp.ts`) cannot be
> exercised offline and is the one code path in the identity flow with no
> coverage of any kind. Treat the first QA deploy as the test.
- Resend webhook secret and `/api/webhooks/resend` registration
- cron secret and scheduler
- runtime feature activation through `/admin/flags`

Run:

```bash
npm run preflight -- --env production
```

A production release must not proceed while this command reports blockers.
