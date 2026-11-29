# Getting Started

Open the repository root (internally still named `mentorpool`). The current public working brand is **LearnRelay**, but brand name/slogan/mark are deployment configuration and can be changed without touching migrations or payment history.

## 1. Install and boot locally

**Requirements: Node 20+ and nothing else.** No Docker, no database to install,
no cloud account. Works on Windows, macOS and Linux.

```bash
npm ci
npm run dev:pglite
```

Then open **http://localhost:3000**.

`dev:pglite` runs the app on **real Postgres 18.3, in-process** (PGlite —
WebAssembly, no service to install), applies all 175 migrations, and loads the
demo dataset. This is the mode to use: RLS, triggers and CHECK constraints are
all genuinely enforced.

> `.env.local` ships in this archive with working local defaults — everything
> is dry-run, so no SMS is sent, no money moves and no external service is
> called. It contains **no** Supabase or Razorpay keys. The one credential in
> it is a **scrypt hash** of the demo password, never plaintext.

**Signing in.** Three ways, no persona passwords exist:

| | How |
|---|---|
| **Create an account** | `/signup` — name, username, mobile. The 6-digit code is **printed to the terminal running `dev:pglite`**, because OTP is in dry run |
| **Sign in as a seeded person** | `/login/phone` with e.g. `+919000000001` (Ravi) or `+919000000014` (Gita); code in the terminal again |
| **Jump in as anyone** | `/demo/personas` with the credential in `.env.local`. Reset it with `npx tsx scripts/set-lower-env-login.ts <user> <password>` |

Phone numbers for every persona are in `docs/LOWER-ENVIRONMENT-TESTING.md`.

> ⚠️ **PGlite is in memory.** Anything you create through the UI disappears on
> restart, and the database reseeds from `mock-data/*.csv`. To make a change
> permanent, edit the CSV.

**The alternative:** `npm run dev` uses the offline `mock` driver instead. It
is faster to boot and is what the 1197 unit tests run against — but it
**cannot enforce RLS**, only simulate it, and it has more than once agreed
with code the real schema refuses. Prefer `dev:pglite` for anything you intend
to trust.

## 2. Configure public branding

For a deployment, set at least:

```bash
NEXT_PUBLIC_BRAND_NAME=LearnRelay
NEXT_PUBLIC_BRAND_SHORT_NAME=LearnRelay
NEXT_PUBLIC_BRAND_MARK=LR
NEXT_PUBLIC_BRAND_SLOGAN="Learn what matters. Live."
NEXT_PUBLIC_BRAND_TAGLINE="Demand-led live learning with trusted experts"
NEXT_PUBLIC_SUPPORT_EMAIL=help@yourdomain.in
```

Production preflight requires an explicit brand name, slogan and support identity. The internal package/database namespace remains `mentorpool` intentionally.

## 3. Create an isolated QA Supabase project

Copy runtime credentials from Supabase into the QA environment:

```bash
NEXT_PUBLIC_SUPABASE_URL=https://PROJECT.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=...
SUPABASE_SERVICE_ROLE_KEY=...
```

For automation/seed tooling also retain the explicitly named QA values:

```bash
SUPABASE_URL_QA=https://PROJECT.supabase.co
SUPABASE_SERVICE_ROLE_KEY_QA=...
```

Create the two **private** buckets used by the product:

- `verification-documents`
- `session-materials`

Create an `environment_marker` row with `qa` if you plan to use `npm run seed:qa`; the seed script refuses any project that does not prove it is QA.

## 4. Apply the complete forward-only migration chain

The migration runner uses `psql` and a direct/pooler PostgreSQL URL. It does **not** need or use an `exec_sql` RPC.

```bash
export SUPABASE_DB_URL_QA='postgresql://...'
npm run verify:migrations
npm run migrate -- --env qa --dry-run
npm run migrate -- --env qa
```

For production, the workflow also receives `SUPABASE_DB_URL_QA` and compares the QA migration ledger/checksums before it is allowed to touch `SUPABASE_DB_URL_PROD`.

## 5. Seed QA and bootstrap the first admin

```bash
SUPABASE_URL_QA=https://PROJECT.supabase.co \
SUPABASE_SERVICE_ROLE_KEY_QA=... \
npm run seed:qa

SUPABASE_URL=https://PROJECT.supabase.co \
SUPABASE_SERVICE_ROLE_KEY=... \
ADMIN_EMAIL=you@yourcompany.in \
npm run bootstrap:admin
```

Production is never seeded.

## 6. Run the gates

```bash
npm run docs:verify
npm run verify:migrations
npm run verify:contracts
npm run release:check
```

Then exercise the connected QA deployment. `.github/workflows/deploy-qa.yml` applies migrations, deploys the QA app, waits for `/api/health`, and runs the native Playwright+Cucumber E2E/RLS suite with QA credentials.

`release:check` is deliberately fail-closed when the framework security baseline or dependency-backed build/test gates are not satisfied. Do not disable the gate merely to deploy.

## 7. Certify capacity instead of guessing it

Use an isolated QA environment:

```bash
CAPACITY_TARGET=qa \
CAPACITY_BASE_URL=https://qa.yourdomain.in \
CAPACITY_EXPECT_HOST=qa.yourdomain.in \
CAPACITY_SCENARIO=public \
npm run capacity:load
```

Booking, checkout, webhook, refund, live-ticket and recording-upload-grant scenarios are documented in [`docs/CAPACITY_CERTIFICATION.md`](docs/CAPACITY_CERTIFICATION.md). Follow a mutating run with `npm run capacity:verify` so a fast test cannot pass while overselling seats or corrupting money invariants.

## 8. Useful current documents

- `CLAUDE.md` — engineering rules and architecture context.
- `docs/STATUS.md` — measured current repository status.
- `docs/ENVIRONMENTS.md` — QA/production setup and promotion.
- `docs/CAPACITY_CERTIFICATION.md` — scale/load evidence workflow.
- `docs/NATIVE_V9_RELEASE.md` — native deployment profile.
