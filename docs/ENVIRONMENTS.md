# Environments — QA & Production

Two environments, fully separated: **different Supabase projects, different Render services, different secrets, different domains.** Nothing is shared. Not the database, not a key, not a bucket.

---

## The layout

```
                    yourdomain.in           (Cloudflare DNS + CDN + SSL)
                          │
        ┌─────────────────┴─────────────────┐
        ▼                                   ▼
  qa.yourdomain.in                    app.yourdomain.in
  Render service: mentorpool-qa       Render service: mentorpool-prod
        │                                   │
        ▼                                   ▼
  Supabase project: mentorpool-qa     Supabase project: mentorpool-prod
  · seeded test data                  · real data, never seeded
  · all verticals on                  · three verticals on
  · Razorpay TEST keys                · Razorpay LIVE keys
```

Keep QA and production as separate Supabase projects. Provider quotas, free-plan eligibility and pricing change, so verify the current limits and prices directly with each provider before committing to a hosting plan.

---

## Production configuration source

Use [`.env.prod.example`](../.env.prod.example) as the canonical managed-production variable checklist. It keeps safe defaults and blank secret slots deliberately: filling a value is not the same as proving the provider. `render.yaml` and `.env.production.vercel.example` are host-specific subsets of that checklist.

The `SUPABASE_DB_URL_QA` and `SUPABASE_DB_URL_PROD` entries are **operator/CI-only** migration credentials. Never add them to a web host's runtime environment; keep them in a protected local shell or deployment secret store.

## Branch and promotion flow

```
feature/xyz ──PR──► develop ──auto──► QA ──verify──► main ──approval──► PRODUCTION
```

| Branch | Deploys to | Gate |
|---|---|---|
| `feature/*` | nothing | CI must pass to merge |
| `develop` | QA, automatically | CI green |
| `main` | production | CI green **+ manual approval** |

**Migrations always run against QA first.** The runner refuses production without `--confirm`, and the production workflow requires a GitHub environment approval before it starts. Both guards exist because a bad migration on production is the one mistake you can't undo on a weekend.

For a deliberate release without a new commit, use **Actions → Deploy
Production → Run workflow**, select `main`, and type `DEPLOY_PRODUCTION`.
That starts the same guarded workflow: QA parity, production migration,
deployment, and commit-matching health check. It does not turn on customer
feature flags or a scheduler.

---

## One-time setup

### 1. Create the two Supabase projects

Name them `mentorpool-qa` and `mentorpool-prod`. The migration runner connects with `psql` using a direct/pooler PostgreSQL URL; it does **not** require an `exec_sql` helper.

For the QA-only seed safety guard, create an environment marker in each project and insert the correct value:

```sql
create table if not exists public.environment_marker (
  environment text primary key check (environment in ('qa','prod'))
);
```

Use **`'qa'` in QA and `'prod'` in production**. The production project is never seeded.

### 2. Apply migrations

```bash
export SUPABASE_DB_URL_QA='postgresql://...'
npm run migrate -- --env qa --dry-run
npm run migrate -- --env qa

# verify in QA, then production receives BOTH URLs so parity is checked first:
export SUPABASE_DB_URL_QA='postgresql://qa...'
export SUPABASE_DB_URL_PROD='postgresql://prod...'
npm run migrate -- --env prod --dry-run --confirm
npm run migrate -- --env prod --confirm
```

`SUPABASE_URL_QA/PROD` and service-role keys remain separate REST/Auth/seed/E2E credentials; they are not substitutes for the direct migration URLs.

### 3. Seed QA only

```bash
npm run seed:qa
```

Production is **never** seeded. There is no `seed:prod` script, deliberately.

### 4. Bootstrap an admin in each

```bash
# QA
SUPABASE_URL=$SUPABASE_URL_QA SUPABASE_SERVICE_ROLE_KEY=$SUPABASE_SERVICE_ROLE_KEY_QA \
ADMIN_EMAIL=you@yourcompany.in npm run bootstrap:admin

# production — same, with prod credentials
```

### 5. GitHub secrets

Create two GitHub **Environments** (`qa`, `production`) and add:

| Secret | qa | production |
|---|---|---|
| `SUPABASE_URL_QA` / `_PROD` | ✅ | ✅ |
| `SUPABASE_SERVICE_ROLE_KEY_QA` / `_PROD` | ✅ | ✅ |
| `SUPABASE_DB_URL_QA` | ✅ | ✅ (QA parity) |
| `SUPABASE_DB_URL_PROD` | — | ✅ |
| `RENDER_DEPLOY_HOOK_QA` / `_PROD` | ✅ | ✅ |
| `QA_BASE_URL` / `PROD_BASE_URL` | ✅ | ✅ |

On the `production` environment, set **required reviewers** — that's what turns a push to `main` into a deliberate act.

For the optional GitHub scheduler, add these as **repository-level** (not
Environment) secrets: `CRON_QA_BASE_URL`, `CRON_QA_SECRET`,
`CRON_PROD_BASE_URL`, and `CRON_PROD_SECRET`. Then set the repository variable
`CRON_VIA_GITHUB=true` and set `CRON_GITHUB_TARGETS=production` if production
is the only target. Do not enable this and a host cron service together.

---

## Environment differences

| | QA | Production |
|---|---|---|
| Data | Seeded, disposable | Real, irreplaceable |
| Verticals enabled | bpsc, bhu, cuet, tech, gate | bpsc, bhu, cuet |
| Dormant on purpose | gym, dietician | gym, dietician, tech, gate |
| Feature flags | Development flags on | Conservative |
| Payments | Razorpay **test** keys | Razorpay **live** keys |
| Email | Resend test / catch-all | Real delivery |
| WhatsApp | Sandbox number | Approved business number |
| Error tracking | Sentry `environment=qa` | Sentry `environment=production` |
| Analytics | Separate PostHog project | Real project |
| Robots | `noindex` | Indexed |

**Gym and dietician stay dormant in QA too** — the dormant-vertical tests need something genuinely switched off to assert against. Turning everything on in QA would make those tests vacuous.

---

## Switching from mock to real — every seam, and its switch

Run this before any deploy. It reads your configuration and prints one line
per seam saying REAL or MOCK, exiting non-zero if anything is still mock for
the environment you name:

```bash
npm run preflight                # whatever .env.local currently says
npm run preflight -- --env qa
npm run preflight -- --env prod
```

| Seam | Mock / dry-run mode | Real mode | Switch |
|---|---|---|---|
| **Database** | CSV under `mock-data/` | Supabase Postgres + RLS | `DB_DRIVER=supabase` + the three Supabase keys |
| **Auth** | `/api/dev/mock-signin`, six personas | magic link → `/auth/callback` | `NEXT_PUBLIC_SUPABASE_URL` + `ANON_KEY` |
| **Storage** | local disk, `/api/storage/local` | Supabase Storage | same Supabase keys + five **private** buckets |
| **Payments** | mock aggregator, real HMAC signing | Razorpay | `PAYMENTS_DRY_RUN=false` + `RAZORPAY_KEY_ID` / `_SECRET` |
| **SMS / OTP** | code logged to the console | MSG91 | `OTP_DRY_RUN=false` + `MSG91_AUTH_KEY` |
| **Notifications** | row recorded, nothing sent | WhatsApp + email | `NOTIFICATIONS_DRY_RUN=false` + `WHATSAPP_TOKEN` / `RESEND_API_KEY` |

**No application code changes.** Route handlers, services and components go
through `store()`, `getIdentity()`, `payments()`, `storage()` and `notify()`,
none of which know which driver is underneath. That is what the seams buy.

### Things that are NOT just an environment variable

- **Five private storage buckets** must exist: `verification-documents`,
  `session-materials`, `note-attachments`, `media`, and `branding`. Private,
  not public — we store paths and issue short-lived signed URLs, and a public
  bucket makes that pointless.
- **`psql` plus a direct/pooler `SUPABASE_DB_URL_*`** is required by the migration runner. No generic SQL-execution RPC is installed or needed.
- **The Supabase redirect allowlist** must include
  `<your-domain>/auth/callback`, or the magic link bounces.
- **Runtime feature flags** live in Postgres, not in the environment. After
  migrating, an admin turns on `enablePayments` and friends from
  `/admin/flags`. They ship OFF by design.
- **A scheduler for `/api/cron/*`.** `render.yaml` defines none, so nothing
  calls the sweeps (refund and payout retries, seat-hold release, reminders)
  until one exists. Exactly one per environment: a host cron job or the
  opt-in GitHub workflow, both running `scripts/cron-tick.mjs`. See
  `docs/HOSTING_SWITCH.md`, which also covers moving off Render.

### `NEXT_PUBLIC_APP_ENV` is load-bearing

It is what flips payments, OTP and notifications out of dry run, and what
stops a production deploy booting on the mock. It is validated at boot:
`development` / `qa` / `production` (with `dev`, `staging`, `prod`, `live`
as aliases), and **an unrecognised value refuses to start**.

It used to be compared against the literal string `"production"` in four
separate files. Spelling it `prod` — or forgetting it — silently left
payments in dry run *and* allowed the CSV mock in production. Neither
announced itself.

---

## The rules that keep them separate

1. **Never point QA at the production database.** Three guards enforce this in `seed-qa.mjs`; keep them.
2. **Never copy production data into QA.** It carries real emails, phone numbers and government IDs — that's a DPDP problem, not a convenience. Generate synthetic data instead.
3. **Keys are per-environment.** REST/Auth keys and direct migration URLs are separately named for QA and production; production migration also receives the QA DB URL solely to prove migration-ledger parity before touching production.
4. **Migrations are forward-only.** The runner refuses to re-apply an edited migration — if a file's checksum changed after being applied, it stops. Write a new migration instead.
5. **Production deploys require a human.** Automated all the way to QA; approval before production.

---

## Running cost

There is no fixed production total in this repository. Your bill depends on
the hosting plan and usage, Supabase database/storage/egress, domain/DNS,
email or SMS delivery, monitoring, backup retention, and any live-video
provider. Razorpay is charged per successful transaction under its current
commercial terms. Check each provider's live pricing page before launch;
never treat an old estimate in documentation as a quote.

---

## Debugging a failed deploy

| Symptom | Likely cause |
|---|---|
| Migration step fails on QA | A migration references something an earlier one doesn't define. Run `npm run verify:migrations` locally. |
| Migration says a file was "EDITED after being applied" | Someone changed an applied migration. Revert it and add a new one instead. |
| Health check fails after deploy | Env vars missing on Render, or the build didn't pick up `output: standalone`. |
| E2E passes locally, fails in CI | Almost always timezone. The workflow runs a second pass with `TZ=Europe/London` for exactly this reason. |
| Seed refuses to run | Working as intended — check the environment marker says `qa`. |
