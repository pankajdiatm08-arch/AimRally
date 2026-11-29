# Going live: QA, then production, step by step

The guide to follow, in order, to take this repository to a running QA and
production. Every command is for **Windows PowerShell on your machine** unless
it says otherwise.

Written on 4 Oct 2026 by reading the repository: `render.yaml`, the
`Dockerfile`, the four workflows in `.github/workflows/`, the scripts named in
each step, and docs/ENVIRONMENTS.md, docs/RUNBOOK.md, docs/HOSTING_SWITCH.md,
docs/BACKUPS.md, docs/PAYMENTS_GATEWAY_SWITCH.md, docs/compliance.md,
docs/VENDOR_BOUNDARIES.md and docs/STATUS.md. Nothing was deployed or run to
write it. Anything not proven from the repository is marked **Unverified**.
Where another doc disagrees with the code, this guide follows the code and the
appendix lists the disagreement.

## Conventions

- `<your-domain>` is the domain you buy. QA runs at `qa.<your-domain>`,
  production at `app.<your-domain>` (the layout in docs/ENVIRONMENTS.md). If you
  pick other hosts, use them everywhere these appear: the production host is
  baked into the build, printed in every OTP SMS, and registered with Supabase,
  Razorpay, Resend and the DLT templates.
- `<prod-ref>` and `<qa-ref>` are Supabase project refs.
- Put secret values in **single quotes** in PowerShell (`'…'`). Double quotes
  expand `$`, so a password containing `$` would arrive changed.
- `$env:NAME = '…'` sets a variable for this PowerShell window only.
  `Remove-Item Env:NAME` clears it. Closing the window clears all of them.
- Each `npm run …` command here is a thin wrapper around a file in `scripts/`.
  If your shell drops the flags after `--`, run the script directly:
  `npm run migrate -- --env prod --confirm` is
  `node scripts/migrate.mjs --env prod --confirm`.

## Where things stand (4 Oct 2026)

- **Nothing is deployed.** No Render service exists (status line of
  docs/HOSTING_SWITCH.md).
- **This folder is not a git repository** (there is no `.git`). Render builds
  from a connected Git repository, and the deploy workflows run on GitHub, so a
  GitHub repository is required for deploys, not only for cron.
- **QA Supabase exists**, is seeded, and was migrated with `npm run migrate:pg`.
  **Updated 7 Oct 2026:** QA is current through **248** (`001` to `248`; there
  is a `076a`; there is no `204`, `219` or `242`). 247 and 248 are security
  fixes found on QA — a paid seat could be written for free, and private
  batches were open at four seat doors — so **production must not launch on
  anything older than 248**. The dry run in §3.3 confirms the state.
- **Production Supabase does not exist yet.**
- Payments, refunds, payouts and invoices are **built and ship OFF**.
  Razorpay Route is **not enabled**, so payouts have never run (§1.5).
- **No SMS has ever been sent.** Becoming a partner requires a verified phone,
  so SMS is on the critical path for supply (§1.7).

## Order at a glance

1. Start the slow external items today, because they take weeks: DLT
   registration (§1.7), Razorpay activation and Route (§1.5, §1.6).
2. §1: accounts. §1.12: rotate every credential that has been shared.
3. §1.4: GitHub repository. Create it, configure it, do not push yet.
4. §3.1 to §3.3: production Supabase project; bring QA current.
5. §4.1 with §2: create the two Render services and their variables.
6. §4.2 and §4.3: first QA deploy, then the QA half of §6.
7. §3.4 to §3.7: migrate production. §4.4 and §4.5: deploy production.
   §3.8: first admin. §5: cron. §6: smoke test. §7: flags.
8. Later, separately: §8 payments.
9. From the first day with real users: §9 backups.

---

## 0. What "production" means here

Two of everything, and nothing shared (docs/ENVIRONMENTS.md):

| | QA | Production |
|---|---|---|
| Supabase project | `mentorpool-qa` (exists; ap-southeast-2, Sydney) | `mentorpool-prod` (create in §3.1) |
| Render web service (`render.yaml`) | `mentorpool-qa`, plan `free` (sleeps when idle), branch `develop` | `mentorpool-prod`, plan `starter`, branch `main` |
| Deployed by | a push to `develop` runs `.github/workflows/deploy-qa.yml` | a push to `main` runs `.github/workflows/deploy-prod.yml` |
| Data | seeded test data | real, never seeded |
| Money, SMS, notifications | dry run, pinned in `render.yaml` | live once configured |
| Razorpay | test keys | live keys |

Both services build the repo's `Dockerfile`, use `/api/health` as the health
check, and have **`autoDeploy: false`**. Render never deploys on its own: the
workflow (or you, by hand) triggers a deploy **after** migrations are applied.

What each workflow does, in order:

- `deploy-qa.yml`: `npm ci`, then `npm run release:check`, then
  `npm run migrate -- --env qa`, then POSTs the Render deploy hook. A second job
  waits until `/api/health` reports this exact commit, then runs the E2E suite.
- `deploy-prod.yml`: waits for approval on the GitHub `production` environment
  (if your plan supports it, see §1.4), then `npm run release:check`, then
  `npm run migrate -- --env prod --confirm`, then the deploy hook, then waits
  until `/api/health` reports this exact commit.

**Migrations run on QA first, always.** `scripts/migrate.mjs` enforces it: it
refuses production without `--confirm`, and refuses unless every migration file
is already recorded on QA with the same SHA-256 checksum. Migrations are
forward-only: an applied file is never edited; a fix is a new numbered
migration.

**The order is always migrate, then deploy.** Deploying first runs new code
against the old schema.

---

## 1. Accounts and things only you can do

### 1.1 The production Supabase project

- [ ] Supabase dashboard: create a new project, `mentorpool-prod`. A separate
      project, not a branch of QA.
- [ ] **Region.** Chosen at creation. Put it in the same region as the Render
      service (§1.2), because each page makes several Supabase round trips
      (docs/HOSTING_SWITCH.md §5.2). **Unverified:** both Render and Supabase
      offer Singapore, which is the closest common region to India that I know
      of; check both providers' current region lists.
- [ ] **Plan.**
  - Free: **no automatic backups at all** (docs/BACKUPS.md), and free projects
    can be paused when idle; docs/VENDOR_BOUNDARIES.md says production needs a
    non-pausing service with automatic backups. Free also allows two active
    projects per organisation, and QA plus production use both, so the restore
    drill in §9 needs a separate organisation or a paused project.
  - Pro: daily backups (kept 7 days at the time BACKUPS.md was written); point
    in time recovery is a paid add-on. Move to Pro before real users. Check the
    pricing page.
  - On any plan, also run `npm run backup:db` (§9). Supabase's own backups live
    and die with the account.
- [ ] **Database password.** Generate a long one and store it. The dashboard
      shows it once; losing it means a reset.
- [ ] **Collect these** (Project Settings, and the Connect button):
  - Project URL: `https://<prod-ref>.supabase.co`
  - The `anon` and `service_role` keys, in the **legacy JWT form** (they start
    `eyJ`). CLAUDE.md records that the code needs the legacy `service_role`
    key; the project notes record that on QA the new `sb_publishable_` and
    `sb_secret_` keys returned 401 (not re-checked).
  - The **Session pooler** connection string: port 5432, user
    `postgres.<prod-ref>`, host `aws-…-<region>.pooler.supabase.com`, shaped
    like `postgresql://postgres.<prod-ref>:<pw>@aws-0-<region>.pooler.supabase.com:5432/postgres`.
    Copy it from the dashboard instead of typing it: on QA, `aws-0-…` is right
    and `aws-1-…` answers "tenant not found". The direct host
    `db.<prod-ref>.supabase.co` is IPv6-only: your laptop loses it on a VPN that
    drops IPv6, and GitHub's runners generally have no IPv6 route
    (docs/BACKUPS.md). Use the pooler everywhere.
- Every failed database login counts toward a Supabase IP ban. If a script
  reports `28P01` (password refused), fix the password; never retry in a loop.

### 1.2 Hosting: Render

- [ ] Render account with a payment method. Production is `starter`, a paid
      plan; QA is `free`.
- [ ] **Region**, the same as §1.1. `render.yaml` has no `region:` key, so a
      Blueprint creates both services in Render's default region. To choose,
      either add `region:` to `render.yaml` in a reviewed commit (check the
      field name against Render's Blueprint reference) or create the two
      services by hand with the settings in §4.1. **Unverified:** whether
      Render lets you change a service's region later. Assume it does not.
- The free QA service sleeps when idle. The first request after a sleep is
  slow; the cron client waits up to 120 s for it. A tick every 15 minutes also
  keeps it awake and uses up its free hours; check Render's free-tier terms
  (docs/HOSTING_SWITCH.md §5.1).
- Other hosts (Vercel, Railway, a VPS with Docker) are covered in
  docs/HOSTING_SWITCH.md. Supabase stays the same on all of them. Vercel needs
  upload changes first.

### 1.3 Domain and DNS

- [ ] Buy the domain (about ₹900 a year per docs/ENVIRONMENTS.md).
- [ ] **Fix the hosts now.** The production host becomes:
  - `NEXT_PUBLIC_APP_URL`, which is baked into the build;
  - the last line of every OTP SMS, `@app.<your-domain> #123456`
    (`src/lib/otp/code.ts`), and therefore part of your DLT templates (§1.7);
  - the Supabase redirect URL, the Razorpay webhook URL and the Resend webhook
    URL.

  Use one canonical host. Android's one-tap code fill works only when the
  page's origin matches the host in the SMS.
- [ ] After each Render service exists, add its custom domain in Render
      (service, Settings, Custom Domains), create the DNS record Render shows
      you, and wait until Render shows the certificate as issued.
      **Unverified:** Render's current screens. If you put Cloudflare's proxy in
      front (the layout in docs/ENVIRONMENTS.md), check Render's notes on
      proxied domains first.
- [ ] The Resend DNS records (§1.8) go in the same zone.

### 1.4 GitHub repository

- [ ] Create an **empty private** repository (no README, no licence).
- [ ] Settings, Environments: create `qa` and `production`. On `production` add
      yourself as a **required reviewer**. That is the manual approval
      `deploy-prod.yml` relies on.
      **Unverified, check GitHub's plans:** environment secrets and required
      reviewers on a private repository depend on your plan. If yours lacks
      required reviewers, a push to `main` migrates and deploys production at
      once. Then either treat the push itself as the approval, or use Path B in
      §3.4 and disable the "Deploy Production" workflow.
- [ ] Add the secrets in §2.4 **before** the first push. Pushing `develop`
      starts `deploy-qa.yml` and pushing `main` starts `deploy-prod.yml`
      immediately.
- [ ] **Extend `.gitignore` before the first commit.** As it stands, `git add .`
      would include:
  - `screenshots (2).zip`, `screenshots (3).zip` and `screenshots (4).zip`, each
    over 200 MB. GitHub rejects any push containing a file over 100 MB, and
    once a file is committed it stays in history.
  - `.leadops-campaign-data/`, which holds LeadOps CRM tables (`crm_leads`,
    `lead_contacts`, …). `.gitignore` itself says lead data must never enter
    git history, and only `leadops-data/` and `.leadops-test-data*` are listed.
  - Local artefacts you probably do not want public, including `.claude/` (your
    local agent settings).

  Add these lines to `.gitignore` in your editor:

```
*.zip
.leadops-campaign-data/
.mock-snapshot/
.parallel-logs/
reports/
campaign-results.json
.pglite-migration-report.json
*.tsbuildinfo
.claude/
```

  Already ignored, and they must stay out: `.env*` (examples re-admitted),
  `backups/`, `mock-data`, `screenshots/`, `recordings/`, `pwc-ca-bundle.pem`.
- [ ] **Keep the migration files byte-identical.** Git for Windows on this
      machine has `core.autocrlf=true` in its system config, and
      `supabase/migrations/023_admin_scopes.sql` has Windows (CRLF) line
      endings. QA was migrated from this folder, so its ledger should hold that
      file's checksum with the CRLF bytes (the dry run in §3.3 proves it: it
      refuses if not). Committed with conversion, the runners would compute a
      different checksum and refuse with "023_admin_scopes.sql was edited after
      it was applied to QA". So:

```powershell
cd C:\Users\pkumar373\Desktop\mentorpool\mentorpool
git init -b main
git config core.autocrlf false
[IO.File]::WriteAllText("$PWD\.gitattributes", "supabase/migrations/*.sql -text`n")
git add .
git status
git check-attr text -- supabase/migrations/023_admin_scopes.sql
git ls-files --eol supabase/migrations/023_admin_scopes.sql
```

  - `git check-attr` must say `text: unset`, and `git ls-files --eol` must show
    `i/crlf` for that file.
  - `git status` must not list `.env.local`, any `*.zip`, `backups/`, or any
    lead data. If it does, fix `.gitignore`, run `git rm -r --cached <path>`,
    and check again.
  - The `.gitattributes` line protects every future clone too: a Windows clone
    with `core.autocrlf=true` would otherwise rewrite the line endings of
    every migration and break the checksums against QA.

```powershell
git commit -m "Initial import"
git branch develop
git remote add origin https://github.com/<you>/<repo>.git
```

  Do not push yet. You push `develop` in §4.2 and `main` in §4.4.

- [ ] **Make `release:check` pass on a clean checkout before you push.** It is
      the first step of both deploy workflows, and a runner starts from a clean
      clone with no `mock-data/` and no `.env.local`. Clone your local repo to
      reproduce exactly that:

```powershell
git clone -c core.autocrlf=false C:\Users\pkumar373\Desktop\mentorpool\mentorpool C:\temp\aimrally-clean
cd C:\temp\aimrally-clean
npm ci
npm run release:check
```

  One of its steps, `docs:verify`, compares the Scale table in docs/STATUS.md
  with the tree and fails on any difference. It passed on 4 Oct 2026, but every
  new migration, table, page or route changes those counts, so update the
  table (from the figures `npm run docs:verify` prints) in the same commit.
  Whether everything else passes without the gitignored `mock-data/` is
  **Unverified**; this clean clone is how you find out.

- [ ] **GitHub Actions minutes.** On a private repository every job is billed as
      at least one minute. The opt-in cron (§5) runs every 15 minutes: 96 runs a
      day per environment, about 2,880 job-minutes a month per environment,
      before any deploy runs (docs/HOSTING_SWITCH.md §3). **Unverified:** how
      many minutes your plan includes. GitHub Free included 2,000 a month for
      private repositories when I last knew; check.

### 1.5 Razorpay

- [ ] **Activation (KYC)** in the business's name. The entity you trade as
      affects gateway onboarding (docs/compliance.md, Part 3, item 6).
      **Unverified:** Razorpay's review normally asks for public policy pages
      (terms, privacy, refund and cancellation, contact). The app has
      `/privacy`, `/support` and `/trust`. It has **no terms-of-service page**;
      compliance.md item 13 says the document does not exist yet.
- [ ] **Keys.** Test keys (`rzp_test_…`) for QA, live keys (`rzp_live_…`) for
      production. Preflight treats test keys in production, and live keys in
      QA, as hard failures.
- [ ] **Automatic capture.** The code never calls Razorpay's capture API. It
      waits for the `payment.captured` or `order.paid` webhook
      (`src/lib/payments/razorpay.ts`; the event handling is in migration
      188). Confirm the account captures payments automatically.
      **Unverified:** where that setting is in today's dashboard.
- [ ] **Webhooks.** One in Test mode for QA, one in Live mode for production:
  - URL: `https://<host>/api/payments/webhook`
  - Secret: a long random string you choose (§2.6). The same string goes into
    `RAZORPAY_WEBHOOK_SECRET` on that environment.
  - Events the code acts on: `payment.captured`, `order.paid`,
    `payment.failed`, `refund.created`, `refund.processed`, `refund.failed`.
  - Razorpay signs with the `X-Razorpay-Signature` header. The route reads the
    raw body and checks an HMAC-SHA256 against the secret. It answers 200 for
    anything well formed (duplicates included), 400 for a bad signature, 409
    for an amount mismatch, and 500 only for an internal failure, so that
    Razorpay retries.
- [ ] **Route**, for partner payouts. A payout is a Route transfer from the
      captured payment to the partner's linked account
      (`POST /v1/payments/{id}/transfers`, deliberately never a transfer from a
      balance). Razorpay has to switch Route on for the account, and for a live
      account that needs the business activated first.

  **Payouts are untested.** On the test account, `npm run probe:razorpay-route`
  gets `404 "no Route matched with those values"` from `GET /v2/accounts` and
  "not found" from `/v1/transfers`: Route is not enabled, and no request body
  can fix that. First recorded on 27 and 28 Sep (docs/STATUS.md) and still the
  case on 4 Oct 2026. No payout has ever executed against Razorpay.
- [ ] **Linked accounts.** Each partner completes KYC and bank details inside
      Razorpay. An admin records only the opaque `acc_…` reference at
      `/admin/payout-onboarding` (rule 9: no bank numbers, IFSC or PAN here).
- [ ] **INR only.** Currency is hard-coded, and `enableInternationalPayments` is
      a flag over nothing (docs/STATUS.md §12).

### 1.6 The regulatory point: where captured money sits

Rule 10: **learner money must never land in your own bank account.** A licensed
payment aggregator holds it and splits it. If the learner's payment settles to
you and you then pay the partner, you are acting as a payment aggregator, which
needs RBI authorisation (docs/compliance.md, Part 2A; ADR-004 in
docs/architecture.md). Only your own commission may settle to you.

What the code does:

1. The learner pays, Razorpay captures, and our order becomes `paid_held`. That
   is our record of the state; Razorpay holds the funds.
2. Later (after the class, and after the dispute window, 72 hours and
   configurable, when disputes are on) a release creates a Route transfer
   **from that captured payment** to the partner's linked account, with
   `on_hold: false` (`src/lib/payments/razorpay.ts`).
3. Nothing in the code puts a captured payment on hold at capture time.

So whether the captured money stays with Razorpay between steps 1 and 2 depends
**entirely on how your Razorpay account settles**, not on this code.
**Unverified, and it decides everything:** on a standard account, captured
payments settle to your bank account on Razorpay's settlement cycle. That would
put the partner's share in your account before the transfer, which breaks rule
10.

Get Razorpay's answer **in writing** before switching payments on:

- Is Route enabled on our live account?
- Can captured payments be held, not settled to us, until we create the
  transfer, for up to N days? (N is your longest gap between payment and
  release.)
- Can a transfer still be created from a payment N days after capture?
- Does only our commission settle to our account?

If the only supported pattern is "create the transfer at capture with
`on_hold: true` and release it later", that is a code change this repository
does not have. Do not launch payments until it exists.

Also: **no wallet.** Keep `enableStoreCreditRail` off. Draft PPI directions
target marketplaces that offer wallets (docs/compliance.md, Part 2B).

### 1.7 SMS: MSG91 and DLT (on the critical path)

Why it is critical: `/api/register/mentor` refuses anyone without a verified
phone, phone verification sends a real SMS in production, and `/signup` and
`/login/phone` are phone-only. **Without SMS, nobody can become a partner on
production.** DLT registration takes 1 to 3 weeks (`src/lib/otp/provider.ts`).

- [ ] On a DLT platform: register as the principal entity, register the sender
      header (this becomes `MSG91_SENDER_ID`), and register the three content
      templates below as transactional OTP templates.
- [ ] MSG91: open the account, attach your DLT entity, header and templates,
      and copy the auth key into `MSG91_AUTH_KEY`.
- [ ] The templates must match the code **character for character**
      (`src/lib/otp/code.ts`). `{#var#}` is the DLT variable. The brand is
      `NEXT_PUBLIC_BRAND_NAME`, `AimRally` in `render.yaml`. The host is the host
      of `NEXT_PUBLIC_APP_URL`, written literally or as a variable. Each message
      is the text, one blank line, then `@host #code`.

Sign-in (`src/lib/auth/phoneSignIn.ts`):

```
{#var#} is your AimRally sign-in code. It expires in 10 minutes. Do not share it with anyone.

@app.<your-domain> #{#var#}
```

Verification, used by sign-up and by phone verification in settings
(`src/lib/auth/phoneSignUp.ts`, `src/lib/otp/service.ts`):

```
{#var#} is your AimRally verification code. It expires in 10 minutes. Do not share it with anyone.

@app.<your-domain> #{#var#}
```

Account recovery (`src/lib/auth/recovery.ts`):

```
{#var#} is your AimRally account recovery code. It expires in 30 minutes. If you did not ask to recover your account, ignore this message.

@app.<your-domain> #{#var#}
```

  If the brand name or the production host ever changes, these must be
  registered again.

- **Unverified, ask MSG91 before relying on it:** the code sends free text to
  `https://api.msg91.com/api/v2/sendsms` (route `4`, country `91`) and passes
  **no DLT template id**. Ask whether that endpoint accepts DLT-registered
  content without one. If it does not, `src/lib/otp/provider.ts` needs a change
  before OTP can work. This code has never sent a real SMS.
- Both `MSG91_AUTH_KEY` and `MSG91_SENDER_ID` are required. With either missing
  every send fails (`sms_not_configured`) and the person sees "Could not send
  the code".
- **If you must open before DLT clears:** the code allows `OTP_DRY_RUN=true` in
  production "for a staged rollout". No SMS is sent; the code goes to the
  server log (Render, Logs) and is never shown on the page. You could onboard
  the first few partners by reading them their code on a call. Anyone who can
  read your Render logs can then read sign-in codes, so remove the variable the
  day MSG91 works.

### 1.8 Email: Resend, for two different jobs

1. App notifications go through the Resend API (`RESEND_API_KEY`), from
   `NOTIFICATIONS_FROM_EMAIL`.
2. Magic-link sign-in emails are sent by **Supabase Auth**, not by the app.
   Supabase's built-in sender is for testing; production needs custom SMTP.
   Preflight's "Auth email" row says that without it "production magic links
   may never arrive".

- [ ] Resend: add your domain, create the DNS records it shows (same zone as
      §1.3), and wait until it is verified.
- [ ] Create an API key and put it in `RESEND_API_KEY` (production).
- [ ] Choose a sender such as `notifications@<your-domain>` and put it in
      `NOTIFICATIONS_FROM_EMAIL`. **This is required:** unset, it falls back to
      `notifications@mentorpool.in`, which is not your domain
      (`src/lib/notifications/providers/email.ts`). Nothing handles mail sent
      back to that address, so `NEXT_PUBLIC_SUPPORT_EMAIL` should be an inbox
      you actually read.
- [ ] Resend, Webhooks: endpoint `https://app.<your-domain>/api/webhooks/resend`.
      Copy its signing secret (`whsec_…`) into `RESEND_WEBHOOK_SECRET`. The route
      verifies the Svix signature and answers 503 while the secret is unset.
- [ ] Supabase production, Authentication, SMTP settings: custom SMTP with the
      SMTP credentials Resend gives you. Prove it with a real magic link (§6).
- Neither Resend sending nor the Resend webhook has been verified against a live
  Resend account from this code.

### 1.9 Sentry

- [ ] Create a project and put its DSN in `SENTRY_DSN`. Use a separate project
      for QA, or at least `SENTRY_ENVIRONMENT=qa` (`.env.qa.example`).
- The app posts errors to Sentry's envelope endpoint with plain `fetch`; no SDK
  is installed. It accepts only `https://<key>@<host>/<project-id>` and ignores
  anything else. It has not been verified against a live Sentry project
  (`.env.prod.example`). No route throws an error on purpose, so look in Sentry
  after the smoke test for the first real one.

### 1.10 Google sign-in

`enableGoogleLogin` ships **on** (migration 084). Do one of these:

- [ ] Create a Google OAuth client whose redirect URI is Supabase's callback,
      `https://<prod-ref>.supabase.co/auth/v1/callback` (the OAuth redirect goes
      to Supabase, not to the app; docs/HOSTING_SWITCH.md §2). Paste the client
      id and secret into Supabase, Authentication, Providers, Google.
- [ ] Or set `enableGoogleLogin` to "Off for everyone" (§7) until you do.
      Otherwise the button answers with Supabase's "provider not enabled"
      message.

A first Google sign-in creates an account with no username (§10, item 3).

### 1.11 Legal and compliance, before any money

docs/compliance.md, Part 3A lists seven items that "could stop you": your own
employment contract, the final PPI status, GST, TDS on partner payouts, DPDP
(consent notice, stated purpose, retention, grievance officer, deletion), the
entity structure, and the serving-government sanction. Facts from the code
today: the tax values in migration 021 are **placeholders** that a chartered
accountant must confirm (GST rate, SAC code, TDS section, rate and threshold);
there is no terms-of-service page; the word "grievance" appears nowhere in
`src/`.

### 1.12 Rotate every credential that has been shared

Every credential that has been pasted into a chat, or sat in `.env.local` while
it was zipped and shared, is unfit for production. **Production gets fresh
values typed straight into Render and GitHub. Never reuse a QA or local value
there.** Rotate the QA ones as well:

| In `.env.local` (names only) | How to rotate |
|---|---|
| `SUPABASE_DB_URL_QA` (the password inside it) | Supabase QA, Project Settings, Database: reset the password. Update `.env.local` and the GitHub secrets. If the pooler still refuses the new password, wait or restart the project (observed on QA). |
| `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY_QA`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase QA, API keys. Legacy JWT keys change together when the JWT secret is rotated, which signs everybody out. **Unverified:** the exact screens. |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` (test mode) | Razorpay, Test mode, API keys: regenerate. Edit the test webhook to a new secret. |
| `CRON_SECRET`, `OTP_HASH_SECRET`, `SESSION_ACTIVITY_SECRET`, `E2E_ARRANGE_SECRET` | Generate new values (§2.6). A new `OTP_HASH_SECRET` only invalidates codes in flight; a new `SESSION_ACTIVITY_SECRET` only ends idle-timeout cookies. |
| `TEST_LOGIN_USERNAME`, `TEST_LOGIN_PASSWORD_SCRYPT` | `npx tsx scripts/set-lower-env-login.ts <user> <password>` |
| `SALES_LOGIN_USERNAME`, `SALES_LOGIN_PASSWORD_SCRYPT` | `npm run sales-login:set -- <user> <password>` |
| `QA_TEST_*_EMAIL`, `QA_TEST_*_PASSWORD` | `scripts/qa-test-personas.mjs` reuses the passwords already in `.env.local`, so replace those values first, then run `node scripts/qa-test-personas.mjs --apply` (QA only). |
| Any Supabase access token or GitHub token you created | Revoke it in that service and create a new one. |

---

## 2. Environment variables per service

**Build-time variables.** `next build` inlines every `NEXT_PUBLIC_*` into the
bundles, and `next.config.mjs` decides the security headers at build. Render
passes service variables to the Docker build only for names the `Dockerfile`
declares with `ARG`. Changing a build-time variable needs a **new deploy**; a
restart is not enough. The build stops with "NEXT_PUBLIC_APP_ENV is not set" if
that variable is missing, and an optional `NEXT_PUBLIC_*` left empty is unset
rather than baked in as an empty string. `.dockerignore` keeps `.env.local` out
of the image, so the build only ever sees Render's values.

### 2.1 Declared in `render.yaml`

| Variable | QA | Production | Build-time | Secret | Value and where it comes from |
|---|---|---|---|---|---|
| `NEXT_PUBLIC_APP_ENV` | `qa` | `production` | **yes** | no | Fixed in `render.yaml`. Use exactly `production`: `next.config.mjs` adds HSTS only for that exact string, even though the runtime also accepts `prod`. |
| `DB_DRIVER` | `supabase` | `supabase` | no | no | Fixed in `render.yaml`. |
| `NEXT_PUBLIC_APP_URL` | `https://qa.<your-domain>` | `https://app.<your-domain>` | **yes** | no | `https://`, no trailing slash. Its host is in every OTP SMS. |
| `NEXT_PUBLIC_BRAND_NAME` | `AimRally` | `AimRally` | **yes** | no | Fixed in `render.yaml`. It is inside every OTP SMS, so it must match your DLT templates. |
| `NEXT_PUBLIC_BRAND_SLOGAN` | not declared | required by preflight | **yes** | no | `.env.prod.example` uses `Learn what matters. Live.` |
| `NEXT_PUBLIC_SUPPORT_EMAIL` | an inbox | an inbox | **yes** | no | A mailbox you read. |
| `NEXT_PUBLIC_SUPABASE_URL` | QA URL | production URL | **yes** | no | Supabase, Project Settings, API. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | QA anon key | production anon key | **yes** | public by design (it ships to browsers) | The legacy `anon` JWT. |
| `SUPABASE_SERVICE_ROLE_KEY` | QA key | production key | **no, never a build arg** | **yes**: bypasses RLS | The legacy `service_role` JWT. |
| `CRON_SECRET` | own value | own value | no | **yes** | Generate (§2.6), at least 32 characters. The scheduler needs the same value (§5). |
| `PAYMENTS_DRY_RUN` | `true` (fixed) | **leave unset** | no | no | Unset means live in production. `true` silently uses the mock aggregator. |
| `OTP_DRY_RUN` | `true` (fixed) | leave unset (see §1.7) | no | no | |
| `NOTIFICATIONS_DRY_RUN` | `true` (fixed) | leave unset | no | no | |
| `PAYMENTS_GATEWAY` | not declared | `razorpay` (fixed) | no | no | |
| `RAZORPAY_KEY_ID` | `rzp_test_…`, only for the §8 rehearsal | `rzp_live_…` | no | no (it is sent to browsers) | Razorpay, API keys. |
| `RAZORPAY_KEY_SECRET` | test secret | live secret | no | **yes** | Razorpay, API keys. |
| `RAZORPAY_WEBHOOK_SECRET` | test webhook secret | live webhook secret | no | **yes** | The string you typed when creating the webhook (§1.5). |
| `MSG91_AUTH_KEY` | not declared | yes | no | **yes** | MSG91. |
| `MSG91_SENDER_ID` | not declared | yes | no | no | Your DLT-registered header. Both MSG91 values are required. |
| `RESEND_API_KEY` | not declared | yes | no | **yes** | Resend, API Keys. |
| `SENTRY_DSN` | optional | yes | no | keep private | Sentry, the project's DSN. |

### 2.2 Needed, but not declared in `render.yaml`: add them by hand

Render, the service, Environment. Without the first three, production is
broken or unsafe.

| Variable | QA | Production | Build-time | Secret | Why |
|---|---|---|---|---|---|
| `OTP_HASH_SECRET` | recommended | **required** | no | **yes** | At least 32 characters. In production every OTP request throws without it (`src/lib/otp/hash.ts`), so phone sign-in, sign-up, verification and recovery all fail. QA falls back to a constant that is in the repository. |
| `LIVE_ROOM_SECRET` | recommended | **required** | no | **yes** | At least 32 characters. Without it, live-room tickets are signed with a constant that is in the repository (`src/lib/live/provider.ts`). |
| `SESSION_ACTIVITY_SECRET` | recommended | **required** | no | **yes** | At least 32 characters. Without it `enableIdleSessionTimeout`, which migration 195 turned on, cannot be enforced (`src/lib/auth/idle.ts`). |
| `NOTIFICATIONS_FROM_EMAIL` | not needed (dry run) | **required** | no | no | An address on your Resend-verified domain (§1.8). |
| `RESEND_WEBHOOK_SECRET` | not needed | yes | no | **yes** | Resend's webhook signing secret. |
| `NATIVE_ANALYTICS_ENABLED` | `true` | `true` | no | no | Turns on the first-party analytics ledger. Preflight's Analytics row wants this or a PostHog key. |
| `SENTRY_ENVIRONMENT` | `qa` | `production` | no | no | Optional; defaults to the resolved app environment. |
| `LIVE_PROVIDER` | optional | optional | **yes** (CSP) and runtime | no | Unset means the in-product room: chat, pace signals and attendance, no video; production logs a warning. `jitsi` needs `JITSI_HOST`. |
| `JITSI_HOST` | optional | optional | no | no | Only with `LIVE_PROVIDER=jitsi` or `auto`. |
| `DEPLOYMENT_PROFILE` | leave unset | leave unset | no | no | Defaults to `managed`. At runtime it changes only the analytics default; otherwise it only changes preflight's defaults. |

Optional, only when you switch the matching feature on (§7): `WHATSAPP_TOKEN`
and `WHATSAPP_PHONE_NUMBER_ID` (secret); the `CLOUDFLARE_REALTIMEKIT_*` values
and `NEXT_PUBLIC_REALTIMEKIT_*` (build-time); the `DIGILOCKER_*` values;
`CALL_TURN_URL`, `CALL_TURN_USERNAME` and `CALL_TURN_CREDENTIAL` for in-app
calls; `NEXT_PUBLIC_POSTHOG_KEY` and `NEXT_PUBLIC_POSTHOG_HOST` (build-time);
`NEXT_PUBLIC_ANDROID_APP_URL` and `NEXT_PUBLIC_IOS_APP_URL` (build-time);
`LMS_INTEGRATION_SECRET_<REF>`; `SALES_LOGIN_USERNAME` and
`SALES_LOGIN_PASSWORD_SCRYPT` (unset means `/sales` answers 404, the intended
production default).

Free AI understanding (241, all behind `enableAiUnderstanding` and its two
children, shipped OFF): `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`
(secret, each optional — any one is enough) and `AI_PROVIDERS_JSON` (optional
order and limits). They are declared in `render.yaml` with `sync: false`.
Without a key, or with the flag off, search and demand signals fall back to the
database vocabulary — nothing breaks. See `docs/AI_UNDERSTANDING.md`. Free-tier
providers may keep what they are sent; never switch the flag on in production
without accepting that.

### 2.3 Never on QA or production

From docs/HOSTING_SWITCH.md §4: `DB_DRIVER=mock` or `pglite` (production refuses
to boot on either), `NEXT_PUBLIC_MOCK_DB`, `TEST_LOGIN_*`,
`STORAGE_LOCAL_SECRET`, `LEADOPS_DATA_DIR`, `PGLITE_SEED_CSV`,
`E2E_ARRANGE_SECRET` (its route is 404 off the local drivers anyway), and
`STAKEHOLDER_DEMO_MODE`, which redirects every path, `/api/health` and
`/api/cron/*` included, to `/demo-access`.

Set by Render, not by you: `PORT`, `RENDER_GIT_COMMIT`.

### 2.4 GitHub Actions

Environment `qa`, secrets read by `deploy-qa.yml`:

| Secret | Value |
|---|---|
| `SUPABASE_DB_URL_QA` | QA **session pooler** URL |
| `RENDER_DEPLOY_HOOK_QA` | Render, mentorpool-qa, Settings, Deploy Hook |
| `QA_BASE_URL` | `https://qa.<your-domain>` |
| `SUPABASE_URL_QA` | QA project URL (E2E job) |
| `SUPABASE_SERVICE_ROLE_KEY_QA` | QA service role key (E2E job) |
| `SUPABASE_ANON_KEY_QA` | QA anon key (E2E job) |

Environment `production`, secrets read by `deploy-prod.yml`:

| Secret | Value |
|---|---|
| `SUPABASE_DB_URL_QA` | QA session pooler URL; production migration first proves QA parity |
| `SUPABASE_DB_URL_PROD` | production **session pooler** URL |
| `RENDER_DEPLOY_HOOK_PROD` | Render, mentorpool-prod, Settings, Deploy Hook |
| `PROD_BASE_URL` | `https://app.<your-domain>` |

Repository-level, read by `cron.yml` (§5): secrets `CRON_QA_BASE_URL`,
`CRON_QA_SECRET`, `CRON_PROD_BASE_URL`, `CRON_PROD_SECRET`; variables
`CRON_VIA_GITHUB` (`true` turns it on), and optionally `CRON_GITHUB_TARGETS`
(`qa`, `production` or `qa,production`) and `CRON_ROUTES`.

Treat the deploy hook URLs as secrets: anyone holding one can trigger a deploy.

### 2.5 On your machine

| Script | Reads |
|---|---|
| `npm run migrate:pg`, `npm run qa:anon-surface`, `npm run qa:behaviour` | `SUPABASE_DB_URL_QA`: this window first, then `.env.local` |
| `npm run backup:db`, `npm run restore:db` | `SUPABASE_DB_URL_QA` or `SUPABASE_DB_URL_PROD` (or `--url-env NAME`): this window first, then `.env.local` |
| `npm run preflight` | every variable in §2.1 and §2.2: this window first, then `.env.local` |
| `npm run migrate` | `SUPABASE_DB_URL_QA` and `SUPABASE_DB_URL_PROD`, **this window only** |
| `npm run bootstrap:admin` | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ADMIN_EMAIL`, **this window only** |
| `npm run cron:tick` | `CRON_BASE_URL`, `CRON_SECRET`, **this window only** |

`.env.local` holds QA and local values. Anything a script falls back to from
there is a QA value.

### 2.6 Generating a secret

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

That prints 64 hex characters. Use a separate value for every variable and for
every environment.

### 2.7 Preflight (a self-check, optional but useful)

`npm run preflight -- --env prod` prints one line per seam and exits non-zero
on a blocker. It reads this window first and `.env.local` second, so run it in a
new PowerShell window where you have set **every** production value from §2.1
and §2.2 (single quotes). Anything you leave out is read from `.env.local` and
the answer is about QA, not production.

What its production run blocks on, and how to clear each row:

| Row | Clears when |
|---|---|
| Public brand | `NEXT_PUBLIC_BRAND_NAME`, `NEXT_PUBLIC_BRAND_SLOGAN`, `NEXT_PUBLIC_SUPPORT_EMAIL` are set |
| Database, Auth callback | `DB_DRIVER=supabase`, the three Supabase values, `NEXT_PUBLIC_APP_URL` |
| OAuth sign-in | the default mode (`hybrid`) needs `GOOGLE_OAUTH_CONFIGURED=true` or `MICROSOFT_OAUTH_CONFIGURED=true` once you have tested that provider, or `NEXT_PUBLIC_AUTH_MODE=email_only` |
| Auth email | `AUTH_EMAIL_DELIVERY_CONFIGURED=true`, after a real magic link arrived through custom SMTP |
| Private storage | `STORAGE_BUCKETS_VERIFIED=true`, after §3.6 |
| Backup restore | `BACKUP_RESTORE_VERIFIED=true`, only after the restore drill (§9.2). It stays a blocker until then. |
| Notifications | `RESEND_API_KEY` (or `WHATSAPP_TOKEN`) with dry run off, or `NOTIFICATION_PROFILE=in_app` |
| Guest support email | `RESEND_API_KEY` and `RESEND_WEBHOOK_SECRET` with dry run off, or `GUEST_SUPPORT_EMAIL_ENABLED=false` |
| Core secrets, Cron workers | `CRON_SECRET`, `LIVE_ROOM_SECRET`, `OTP_HASH_SECRET`, each at least 32 characters |
| Error records | a valid `SENTRY_DSN`, or `ERROR_SINK=structured_log` |
| Analytics | `NATIVE_ANALYTICS_ENABLED=true`, or a PostHog key |

Payments, Route, phone OTP and live video block only if you set
`PAYMENTS_REQUIRED`, `PAYOUTS_REQUIRED` (with `RAZORPAY_ROUTE_READY`),
`PHONE_OTP_REQUIRED` or `LIVE_VIDEO_REQUIRED` to `true`. Hard failures: the mock
driver in production, `rzp_test` keys in production, `rzp_live` keys in QA.

The `*_CONFIGURED`, `*_VERIFIED`, `*_REQUIRED`, `NEXT_PUBLIC_AUTH_MODE` and
`NOTIFICATION_PROFILE` values are read **only by preflight**; the app ignores
them. Preflight does **not** check `SESSION_ACTIVITY_SECRET`,
`NOTIFICATIONS_FROM_EMAIL` or `MSG91_SENDER_ID`. Its "Core secrets" fix text
names a `secrets:generate` script that does not exist; use §2.6.

---

## 3. Database

### 3.1 Supabase settings on the production project

- [ ] Authentication, URL configuration: Site URL `https://app.<your-domain>`.
      Redirect URLs: add `https://app.<your-domain>/auth/callback`, or magic
      links bounce (docs/ENVIRONMENTS.md).
- [ ] Authentication, SMTP: §1.8. Providers, Google: §1.10.
- [ ] Do the same URL configuration on the QA project for
      `https://qa.<your-domain>`.

### 3.2 Mark the project as production

Both seed scripts check a marker table before writing, and
`scripts/load-csv-into-supabase.mjs` treats a database **with no marker as QA
and seeds it**. So production needs the marker. Supabase production, SQL editor:

```sql
create table if not exists public.environment_marker (
  environment text primary key check (environment in ('qa','prod'))
);
revoke all on table public.environment_marker from public, anon, authenticated;
alter table public.environment_marker enable row level security;
insert into public.environment_marker (environment) values ('prod')
on conflict do nothing;
```

The first and last statements are docs/ENVIRONMENTS.md's. The `revoke` and
`row level security` lines are added here because no migration creates this
table, rule 3 is "RLS on every table", and they are the same treatment
`scripts/bootstrap-supabase.sql` gives the migration ledger. The seed scripts
connect as the table owner or the service role, which bypass RLS.

### 3.3 Bring QA current first

```powershell
npm run verify:migrations
npm run migrate:pg -- --dry-run
npm run migrate:pg
npm run qa:anon-surface
npm run qa:behaviour
```

- `verify:migrations` is a structural check with no database.
- `migrate:pg` (`scripts/migrate-pg.mjs`) is the runner that needs no `psql`.
  It reads `SUPABASE_DB_URL_QA` and is **QA-only by design**: no `--confirm`,
  no parity check. Never point it at production. The dry run prints "N local
  file(s), M recorded, K pending".
- If a migration that is still being written sits in the folder, use
  `npm run migrate:pg -- --to <number>` to stop before it. A draft applied to QA
  can never be edited again.
- If it reports a file "edited after being applied", do not edit anything back
  and do not re-apply. It is either the line-ending problem in §1.4 or a real
  edit; a real change is a new migration.
- `qa:anon-surface` lists security-definer functions that the `anon` role can
  execute and whose body has no guard. Each must be "decided" (named in
  migration 206 or in the script). Exit 0 clean, 1 a finding, 2 could not
  connect (not a pass).
- `qa:behaviour` checks real roles and real grants inside transactions that are
  rolled back. Exit 0 pass, 1 failure, 2 not run, 3 no seed data to test on
  (not a pass).
- `ENOTFOUND` or `ENETUNREACH` means the IPv6 direct host is unreachable (a VPN
  is the usual cause). Use the session pooler URL instead.

### 3.4 Migrate production

Either way, QA must already hold every migration file with the same checksum,
or the runner refuses.

**Path A: the workflow, the repo's designed path.** Push `main` (§4.4).
`deploy-prod.yml` runs `npm run migrate -- --env prod --confirm` on a GitHub
runner using the `SUPABASE_DB_URL_QA` and `SUPABASE_DB_URL_PROD` secrets.
**Unverified:** that the `ubuntu-latest` runner has `psql`, which
`scripts/migrate.mjs` needs. The step fails with "`psql` is required" if it
does not.

**Path B: from your machine.** `scripts/migrate.mjs` is the only runner that
does production (with `--confirm` and the QA parity check), and it shells out to
`psql`, which is not installed on this machine. Install the PostgreSQL
command-line tools so that `psql --version` works, then in a new PowerShell
window:

```powershell
$env:SUPABASE_DB_URL_QA = '<QA session pooler URL>'
$env:SUPABASE_DB_URL_PROD = '<production session pooler URL>'
npm run migrate -- --env prod --dry-run --confirm
npm run migrate -- --env prod --confirm
Remove-Item Env:SUPABASE_DB_URL_QA, Env:SUPABASE_DB_URL_PROD
```

Expect "QA parity: all N migration checksums match", then the list of pending
files, then "PROD is current through" the last file. The production runner has
no `--to`: it refuses unless **every** migration file in the checkout is already
on QA, so never deploy a commit that contains an unfinished migration. Each file runs in its own
transaction; on a failure that file is rolled back and the run stops. Fix
forward with a new migration, QA first (docs/RUNBOOK.md §8). If you take Path B,
disable the "Deploy Production" workflow in GitHub (Actions, the workflow,
Disable workflow), or it will also run on your next push to `main`.

**Never** run `npm run migrate:pg` against production, and never point
`SUPABASE_DB_URL_QA` at production to make it do so. That skips both of
production's guards.

### 3.5 Post-migration checks on production

Both scripts read only `SUPABASE_DB_URL_QA`. To run them against production, set
it for one command and clear it on the same line, so that a later `migrate:pg`
in the same window cannot reach production:

```powershell
$env:SUPABASE_DB_URL_QA = '<production session pooler URL>'; npm run qa:anon-surface; Remove-Item Env:SUPABASE_DB_URL_QA
$env:SUPABASE_DB_URL_QA = '<production session pooler URL>'; npm run qa:behaviour; Remove-Item Env:SUPABASE_DB_URL_QA
```

- `qa:anon-surface` only reads the catalogue, so it is safe. Expect exit 0. It is
  the check PGlite cannot make: on Supabase, `revoke … from public` does not
  remove the default grants to `anon` (CLAUDE.md).
- `qa:behaviour` switches to real roles and rolls every transaction back, so it
  writes nothing. Production has no seed data, so sections B to D print SKIP and
  the script **exits 3 by design**. Read section A, "REAL GRANTS": every line
  should be PASS.
- Supabase production, Table Editor, `schema_migrations`: one row per migration
  file.

### 3.6 Storage buckets

Migration 074 creates `verification-documents` and `session-materials`, both
private. Check that Storage in the production dashboard shows both as private.
(For preflight you may then set `STORAGE_BUCKETS_VERIFIED=true`; nothing else
reads it.)

The code also uses two buckets **that no migration creates**: `note-attachments`
(for `enableNotePublishing`) and `media` (for `enableProfilePhotos`). Both
features ship off. Create both buckets as **private** before you switch either
on. All four buckets are read through 5-minute signed URLs, so all four stay
private.

### 3.7 No seed data on production

Never run these against production: `npm run seed:qa`, `npm run seed:supabase`,
`node scripts/qa-test-personas.mjs`, `node scripts/seed-extra-personas.mjs`,
`npx tsx scripts/set-lower-env-login.ts`. Never set `TEST_LOGIN_*`. The marker
from §3.2 makes the two seed scripts refuse. A fresh production holds only what
the migrations insert: flags, verticals, policies and similar.

### 3.8 The first admin (do this after §4.5)

This needs the deployed app, because the admin must already exist as a Supabase
auth user, meaning they have signed in once.

The database checks every admin grant (trigger `trg_admin_internal_only`,
migration 005): `granted_by` present; `granted_by` is not the person
themselves; the profile has `is_internal = true`; the email's domain is in
`admin_email_domains`.

1. Choose an address on a domain you control, such as `you@<your-domain>`. The
   script allowlists **the whole domain** in `admin_email_domains`, so do not
   use a public mail provider's domain or your employer's: every address on an
   allowlisted domain becomes eligible for admin (an existing admin still has to
   grant it).
2. Sign in once at `https://app.<your-domain>/login` with that address, by magic
   link (needs the SMTP from §1.8) or by Google.
3. Run, with single quotes:

```powershell
$env:SUPABASE_URL = 'https://<prod-ref>.supabase.co'
$env:SUPABASE_SERVICE_ROLE_KEY = '<production service_role key>'
$env:ADMIN_EMAIL = 'you@<your-domain>'
npm run bootstrap:admin
Remove-Item Env:SUPABASE_URL, Env:SUPABASE_SERVICE_ROLE_KEY, Env:ADMIN_EMAIL
```

4. What to expect, read from `scripts/bootstrap-admin.mjs` (the repo has no
   record of it ever being run against any environment): three ticks (domain
   allowlisted, auth user found, profile marked internal), then the role grant
   is **refused** with "admin role cannot be self-granted". The script sets
   `granted_by` to the person themselves, which the trigger forbids, and then
   prints a block of SQL with your user id filled in.
5. Paste that printed SQL into the SQL editor **of the production project** and
   run it once. It switches the trigger off for one insert, writes the admin
   role, the admin profile and an `admin.bootstrapped` audit row, and switches
   the trigger back on. Make sure its last statement, which re-enables
   `trg_admin_internal_only`, ran.
6. Sign out, sign in, open `/admin/flags`. The admin profile gets the default
   scopes `verification`, `finance`, `safety` and `platform` (migration 023).

Every later admin is granted by you from the admin console, never by script.
The script looks the user up with Supabase's `listUsers()` and reads only the
first page, so run it while production has few users.

---

## 4. Deploy

### 4.1 Create the two Render services

Either:

- **Blueprint:** Render, New, Blueprint, connect the GitHub repository. Render
  reads `render.yaml` and asks for each `sync: false` value.
- **By hand:** New, Web Service, Docker, one per environment, copying
  `render.yaml`: name, plan, branch, health check path `/api/health`,
  auto-deploy **off**, and the variables in §2.1.

Then, for each service:

- [ ] Add the variables from §2.2 that `render.yaml` does not declare.
- [ ] Settings, Deploy Hook: copy the URL into the GitHub secret
      (`RENDER_DEPLOY_HOOK_QA` or `RENDER_DEPLOY_HOOK_PROD`).
- [ ] Settings, Custom Domains: add the host and create its DNS record (§1.3).
- [ ] Confirm auto-deploy is off.

`render.yaml` uses `env: docker`, an older spelling of the runtime field; if the
Blueprint is rejected, check that first against Render's Blueprint reference
(docs/HOSTING_SWITCH.md §5.1). **Unverified:** whether creating a service starts
a first build straight away. If it does, that build runs against a database
that may not be migrated yet. That is harmless before DNS points at it; just do
not send anyone there until §4.3 or §4.5 passes.

### 4.2 First deploy to QA

1. QA is migrated (§3.3).
2. Push:

```powershell
git push -u origin develop
```

3. GitHub, Actions, "Deploy QA": release gate, migrations ("Database is already
   current", or the new files), Render deploy hook; then a second job waits
   until `/api/health` reports this commit and runs the E2E suite.

The E2E job (`npm run test:e2e:ci`) has never run against a deployed
environment. If it fails, QA is still deployed: investigate rather than
redeploying.

To do it by hand instead: `npm run migrate:pg`, then Render, mentorpool-qa,
Manual Deploy, Deploy latest commit.

### 4.3 Verify QA

```powershell
Invoke-RestMethod -Uri 'https://qa.<your-domain>/api/health' | ConvertTo-Json -Depth 4
```

Expect `ok: true` and, under `data`: `status: "up"`; `release` equal to the
commit you pushed (`git rev-parse HEAD`); `driver: "supabase"`;
`dbConfigured: true`; `deploymentProfile: "managed"`.

```powershell
(Invoke-RestMethod -Uri 'https://qa.<your-domain>/api/config').data.degraded
```

Expect `False`. `True` means the app could not read flags from Postgres and
failed closed: every feature reads off (docs/RUNBOOK.md §7).

```powershell
curl.exe -sI https://qa.<your-domain>/
```

QA must **not** send `Strict-Transport-Security`; only a `production` build
does.

`/api/health` does not report `NEXT_PUBLIC_APP_ENV`. It is verified indirectly:
the build refuses to run without it, the server refuses to start on a value it
does not recognise, and HSTS appears only when the build had exactly
`production`.

Then run the QA half of §6.

### 4.4 Deploy production

1. QA verified (§4.3 and §6).
2. Production migrated, or about to be migrated by the workflow (§3.4).
3. **Path A:**

```powershell
git checkout main
git merge develop
git push -u origin main
```

   Approve the run in Actions if asked. The steps are: release gate, migrate
   production, deploy hook, "Confirm production is serving THIS commit". If that
   last step fails, the log says "Migrations HAVE been applied. The previous
   release is still serving them.": the build failed; read Render's Events and
   Logs for the service.

   **Path B:** `npm run migrate -- --env prod --confirm` (§3.4), then Render,
   mentorpool-prod, Manual Deploy, Deploy latest commit.

### 4.5 Verify production

The three checks from §4.3 against `app.<your-domain>`, and then:

```powershell
curl.exe -sI https://app.<your-domain>/ | Select-String -Pattern 'strict-transport-security','content-security-policy'
```

Expect `Strict-Transport-Security: max-age=63072000`, and a
`Content-Security-Policy` that ends with `upgrade-insecure-requests`. If HSTS is
missing, the image was built without `NEXT_PUBLIC_APP_ENV=production`: fix the
variable and **deploy again** (a restart is not enough).

Then §3.8 (first admin), §5 and §6.

---

## 5. Cron

| Route | What it runs | Cadence |
|---|---|---|
| `/api/cron/campaign-sweep` | campaign expiry; session reminders, no-show detection and waitlist offers; partner reconfirmations; assessment schedules; partner-invite expiry; recommendation digests (when on); seat-hold release; dispute-window close and auto-release (when `enableDisputes` is on); store-credit expiry; refunds for orders that captured money but seated nobody; refund and payout retries (when their flags are on); retention clean-up; institution webhooks (when `enableLmsConnectors` is on) | every 15 minutes |
| `/api/cron/sales-runs` | queued LeadOps ingestion runs; nothing to do while `/sales` is not configured | every 15 minutes |
| `/api/cron/integration-dispatch` | the institution webhook outbox only, which `campaign-sweep` already drains | optional |

- **Authentication:** `Authorization: Bearer <CRON_SECRET>`. It fails closed: if
  `CRON_SECRET` is unset on the server, every call gets 403.
- All three routes accept GET and POST; `scripts/cron-tick.mjs` POSTs.
- Safe to run repeatedly or concurrently: work is claimed with
  `for update skip locked`, and notifications are de-duplicated by a unique
  constraint (docs/HOSTING_SWITCH.md §3).
- **Exactly one scheduler per environment.**
- **Not scheduled by anything:** reconciliation (run it from
  `/admin/reconciliation` once payments are on) and backups (§9).

**Test a tick by hand:**

```powershell
$env:CRON_BASE_URL = 'https://app.<your-domain>'
$env:CRON_SECRET = '<the production CRON_SECRET value>'
npm run cron:tick -- --dry-run
npm run cron:tick
Remove-Item Env:CRON_BASE_URL, Env:CRON_SECRET
```

Exit 0 means every route answered `{ ok: true }`, and it prints the counts. Exit
1 means a route failed; exit 2 means bad configuration. A 403 means the two
secrets differ. A redirect is reported and not followed (wrong scheme, or
`STAKEHOLDER_DEMO_MODE`). The secret is never printed.

**Choose the scheduler:**

- **GitHub** (`.github/workflows/cron.yml`, off until you opt in): set the four
  repository secrets in §2.4 and the repository variable `CRON_VIA_GITHUB` to
  `true`; optionally set `CRON_GITHUB_TARGETS` to `production` alone. It runs
  every 15 minutes in UTC, only from the default branch, on a best-effort
  schedule that can be late or skipped. Check the first run under Actions,
  "Scheduled sweeps (opt-in)". It deliberately does not use the `production`
  environment (it would wait for approval on every tick), so the production cron
  secret is readable by any workflow in the repository; keep the collaborator
  list short. Mind the minutes (§1.4).
- **A Render cron job** (a paid service type): the snippet in
  docs/HOSTING_SWITCH.md §5.1. It is not in `render.yaml`. Same image, command
  `node scripts/cron-tick.mjs`, variables `CRON_BASE_URL` and `CRON_SECRET`.

---

## 6. Smoke test after every deploy

QA first (the dry-run SMS code is shown on screen there), then production.

Signed out:

- [ ] `/api/health` and `/api/config` as in §4.3.
- [ ] `/`, `/discover`, and `/search?q=BPSC`. The parameter is `q`;
      `?query=` returns nothing (docs/STATUS.md, 14 Sep).
- [ ] `/robots.txt` and `/sitemap.xml` name the right host.
- [ ] `/login`: the email form must not say "Add Supabase keys to .env.local to
      enable sign-in." If it does, the image was built without
      `NEXT_PUBLIC_SUPABASE_URL` or `NEXT_PUBLIC_SUPABASE_ANON_KEY`; fix them and
      deploy again.
- [ ] Browser developer tools, Console, on `/`, `/discover` and a class page: no
      Content-Security-Policy violations and no errors.

Accounts:

- [ ] Magic link to a real inbox: it arrives (custom SMTP), and clicking it signs
      you in through `/auth/callback` instead of bouncing.
- [ ] `/signup` with a number that has no account. It needs
      `enablePhoneOtpLogin` on, which migration 084 ships **off** on every
      Supabase project, QA included; on QA (dry run) it is safe to switch on
      first. On QA the code is shown on the screen; on production it comes by
      SMS. Then sign out and sign in at `/login/phone` with the same number.
      **This is the first time phone sign-up runs on Supabase** (§10, item 2).
      Do it on QA before production.
- [ ] `/login/phone` with an unknown number answers "That number does not have
      an account yet." That is correct (docs/RUNBOOK.md §9b).
- [ ] Phone verification in settings. On QA this one does **not** show the code
      on screen: it is in the server log (Render, the service, Logs, a line
      starting `[otp:dry-run]`). On production it comes by SMS.

Partner path (production needs SMS, §1.7):

- [ ] `/join/mentor`, verify the phone (as above), then `/mentor/verify` and
      upload a document.
- [ ] As admin, `/admin/verifications`: approve it. You cannot approve your own
      application (`SELF_REVIEW`).
- [ ] As that partner, `/mentor/sessions/new`: publish a free class. As a
      learner, open it and join.

Admin and operations:

- [ ] `/admin/flags` lists the flags. Its payments notice says money is
      simulated (QA) or not configured (production, before §8).
- [ ] `npm run cron:tick` (§5) exits 0.
- [ ] Sentry: look for events after the smoke test (§1.9).

QA only, optional automation:

- [ ] `node scripts/qa-app-journeys.mjs https://qa.<your-domain>` drives the real
      `/login` on a Supabase-driver server as the three QA personas prepared by
      `scripts/qa-test-personas.mjs` (which needs password sign-in switched on in
      QA). It only reads, and saves screenshots under `screenshots/supabase-qa/`.
      Never run it against production.

---

## 7. Turning features on

### 7.1 How to flip a flag

`/admin/flags`, which needs the `platform` scope.

- Each card has **"Who gets this"**: *Off for everyone* (`rollout = 'none'`),
  *Only the people I list* (`listed`), *On for everyone* (`all`).
- Per-audience switches for learners, partners and signed-out visitors. Empty
  (`null`) means "follow the master". An explicit off pins that audience off
  even when the master is on (`enableCohorts` is deliberately off for learners).
- Per-person overrides, by id, username, email or the last 10 digits of a phone.
  An ambiguous match is refused, not guessed.
- Every change needs a reason (at least 3 characters) and is recorded in the
  audit trail.
- A card marked "not connected" has its switch disabled: nothing reads that
  flag.
- The console shows the stored row and the resolved value, and they can differ:
  a child under an off parent stores on and resolves off. The resolved value,
  which `/api/config` also serves, is the truth (docs/RUNBOOK.md §7b).

### 7.2 The kill switch

**"Off for everyone", which is `rollout = 'none'`.** It is evaluated before
per-person overrides, so it beats the list. Switching the old master toggle off
does **not** do the same thing on a `listed` flag: it stays `listed`, and the
people on the list keep the feature (migration 125's trigger; CLAUDE.md).

### 7.3 When a change takes effect

Within 5 seconds per server instance (the flag cache), plus one navigation.
Nothing is pushed: a tab that is already open sees the change on its next
navigation or refresh. With more than one instance, the others can lag up to 5
seconds. (docs/RUNBOOK.md and docs/architecture.md say 30 seconds; the code says
5.)

### 7.4 The three groups

Defaults below are what the migrations ship, where I checked the migration that
sets them. The seed file `mock-data/feature_flags.csv` is for local runs and
deliberately differs in places: `enablePhoneOtpLogin` is on locally and off in
migration 084; `enableLowerEnvTestLab` is on locally and off in migration 034.
After migrating, `/admin/flags` on production is the authority.
`npm run verify:flag-parity` compares the seed with what the migrations
produce; it boots Postgres in-process and contacts nothing.

#### (a) Keep OFF at launch

| Flag | Why |
|---|---|
| `enableStoreCreditRail` | it is a wallet; docs/compliance.md, Part 2B |
| `enableInternationalPayments`, `enableOfflineConsultingPayments` | not connected to anything |
| `enableInAppCalls` (migration 229) | peer to peer through Google's public STUN servers only: each side can see the other's IP address, and without `CALL_TURN_*` some networks cannot connect at all. New on 3 and 4 Oct; not yet run on a deployed environment. |
| `enablePromoteChannels` (228), `enableHyperPersonalRecommendations` (227, 230, 231) | new; their probes (`npm run probe:promote-channels`, `npm run probe:personalization-gate`) run only against a local server; not yet run on deployed QA |
| `enableMobileBottomNav` (232) | landed on 4 Oct; low risk (signed-in learners on phones only) but not yet on QA |
| `enableLowerEnvTestLab`, `enableStakeholderDemo` | lower-environment and demo tooling |
| `enableEmailPasswordLogin` | QA uses it for its test personas; production has no need for it |
| `enableResearchStudies`, `enableResearchInterviewRecording`, `enableResearchDataExport`, `enableRecommendationBehaviorSignals` | research and behavioural personal data; a DPDP review first (compliance.md item 5) |
| `enableDeepFind`, `enableExternalResultInvites` | planned and not connected; the second would message people who never signed up |
| every money flag | until §8; they are group (c) |

#### (b) Ships ON: leave it on, once its prerequisite is in place

| Flag | Shipped by | Prerequisite |
|---|---|---|
| `enableAnyEmailLogin` | ON, 084 | custom SMTP (§1.8) |
| `enableGoogleLogin` | ON, 084 | Google provider configured (§1.10), else Off for everyone |
| `enableEmailNotifications` | ON, 084 | `RESEND_API_KEY` and `NOTIFICATIONS_FROM_EMAIL` |
| `enableIdleSessionTimeout` | ON, 195 | `SESSION_ACTIVITY_SECRET` |
| `enableAccountRecovery` | ON, 195 | phone recovery needs SMS (§1.7) |
| `enableLiveSessions`, `enableLiveVideo`, `enableLiveAudio` | ON, 029 and 084 | real video needs `LIVE_PROVIDER`; without it, the in-product room (chat, pace, attendance, no video) |
| `enableRecordings` | ON, 029 | uploads go to `session-materials` (created by 074); storage costs |
| `enableContactSupport` | ON, 035 | email replies to guests need Resend and `RESEND_WEBHOOK_SECRET` |
| `enableFreeSessions` | ON, 003 | none |
| `enableNativeAnalytics` | ON, 054 | `NATIVE_ANALYTICS_ENABLED=true` |
| `enableReconciliation` | ON, 195 | none; harmless before payments |
| `enableWiderNetworkResults` | ON, 198 | none; nothing fills its index in production (there is no crawler), so it shows nothing |

Other flags marked low risk in the console: try them on QA first.

#### (c) Turn on only after a named prerequisite

| Flag | Prerequisite |
|---|---|
| `enableRefunds`, `enableInvoices`, `enablePayments`, `enableDisputes`, `enableChargebacks`, `enablePayoutOnboarding`, `enablePayouts`, `enableAutomaticPayoutRelease`, `enablePlatformFee`, `enableTaxOnInvoices`, `enableTdsDeductions`, `enableRefundPolicies`, `enableThirdPartyPayment`, `enableLateJoinRequests`, `enablePartnerInitiatedRefunds`, `enableInstitutionInitiatedRefunds`, `enableInstitutionRefundRuleSetting` | the gateway is live: §8, in its order |
| `enableChapterPurchase`, `enableStandaloneChapterPricing` | docs/STATUS.md (14 Sep) leaves an open money question: a part quote after a whole-class order. Answer it first. |
| `enablePhoneOtpLogin` | MSG91 actually delivering (§1.7) and `OTP_HASH_SECRET` set. Switching it on also opens `/signup`. |
| `enableWhatsAppNotifications` | WhatsApp Business verification, `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` |
| `enableMicrosoftLogin` | the Azure provider in Supabase |
| `enableProfilePhotos` | a private `media` bucket (§3.6), and someone with the `safety` scope to review uploads |
| `enableNotePublishing` | a private `note-attachments` bucket (§3.6) |
| `enableCloudflareRealtimeKit`, `enableLiveScreenShare` | the `CLOUDFLARE_REALTIMEKIT_*` values; the CSP is decided at build, so deploy again |
| `enableDigiLockerCredentials` | API Setu requester approval and the `DIGILOCKER_*` values |
| `enableCoTeaching` | two partners verified in the same track |
| `enableLmsConnectors` | an institution connector and its `LMS_INTEGRATION_SECRET_<REF>` |
| `enableNativeStoreLinks` | `NEXT_PUBLIC_ANDROID_APP_URL` or `NEXT_PUBLIC_IOS_APP_URL` (build-time) |
| `enableRecommendationDigests` | email delivery proven |
| `enableRuntimeBranding` | only if you want admin-edited branding; its undo is docs/RUNBOOK.md §7c |
| `enablePublicLearnerProfiles`, `enableAssessmentPublicResults`, `enablePeerIntentSuggestions`, `enablePartnerLearnerDiscovery`, `enableNearbyPartnerDiscovery`, `enableLearningCircles` | marked high risk in the console; a DPDP and privacy review first |

**Verticals** live on the same page. docs/ENVIRONMENTS.md plans BPSC, BHU and
CUET for production (keys `bpsc`, `bhu_entrance`, `cuet`); the seed also enables
`ssc`, `bank_po`, `sdet`, `fde` and `general`. Decide which to offer. A dormant
vertical is absent from the payload, not hidden.

---

## 8. Payments go-live sequence

### 8.1 Prerequisites, all of them

- [ ] §1.6 answered by Razorpay in writing.
- [ ] Razorpay live account activated, live keys issued, Route enabled.
- [ ] A chartered accountant has settled the GST position (registration and
      invoicing) and confirmed or replaced the placeholder values in migration
      021, including TDS.
- [ ] Terms of service and refund policy published (compliance.md item 13).
- [ ] On production: a verified partner who will publish a ₹1 class, and a
      **different** account to pay for it. A partner cannot enrol in their own
      class.

### 8.2 Rehearse on QA with test keys

1. Render, mentorpool-qa, Environment: `RAZORPAY_KEY_ID` (`rzp_test_…`),
   `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, and `PAYMENTS_DRY_RUN` set
   to `false`. `render.yaml` pins it to `true`; **Unverified:** whether a later
   Blueprint sync puts it back. Save and deploy again.
2. Razorpay, Test mode: webhook to `https://qa.<your-domain>/api/payments/webhook`
   with the six events and the same secret (§1.5).
3. `/admin/flags` on QA: the payments notice at the top should no longer say
   that money is simulated or blocked. It names which of key id, key secret and
   webhook secret is missing, never their values.
4. QA flags, in this order: `enableRefunds`, then `enableInvoices`, then
   `enablePayments`, each "On for everyone".
5. As a learner, buy a seat in a paid class with a Razorpay test instrument.
   Check: `/orders` shows it paid; the invoice exists; Razorpay's test dashboard
   shows the webhook delivered with a 200; re-sending the same event from the
   dashboard changes nothing.
6. Withdraw (`/orders`, the order, Withdraw). `refund.processed` arrives and a
   credit note is issued.
7. `/admin/reconciliation`: run it for today. No discrepancies.
8. **Payouts**, possible only once Route is enabled on the test account:
   `npm run probe:razorpay-route` must answer 200 with an items list. Then
   `node scripts/probe-razorpay-route.mjs --create` (it creates a real,
   persistent test object), record the `acc_…` at `/admin/payout-onboarding`,
   switch `enablePayoutOnboarding` and `enablePayouts` on in QA, release a
   tranche from `/admin/payouts`, and see the transfer in Razorpay. **Until this
   works, the mechanism rule 10 depends on is unproven.**

Optional: `node scripts/qa-app-journeys.mjs https://qa.<your-domain> --payments`
automates steps 4 and 5 with test keys. It refuses a dry-run server, puts the
flag back as it found it, and leaves one captured test order behind.

### 8.3 Configure production

1. Render, mentorpool-prod, Environment: `RAZORPAY_KEY_ID` (`rzp_live_…`),
   `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`. `PAYMENTS_GATEWAY` is
   already `razorpay`. **`PAYMENTS_DRY_RUN` must be unset** (or `false`): unset
   means live in production, while `true` silently uses the mock aggregator even
   though the console says the flag is on. Deploy again.
2. Razorpay, Live mode: webhook to `https://app.<your-domain>/api/payments/webhook`
   with the six events and the same secret.
3. `/admin/flags`: the payments notice is clear. Checkout refuses on its own
   while any of the three Razorpay values is missing (fail closed).

### 8.4 Production flags, in this order

1. `enableRefunds`: On for everyone, **before any money comes in**. While it is
   off, refunds the system owes (non-delivery, partner no-show, orders that
   captured money but seated nobody) are queued and never submitted to Razorpay.
2. `enableInvoices`: On, if your accountant agrees. `enableTaxOnInvoices` stays
   off until migration 021's values are confirmed. While it is off, every NEW
   invoice carries no GST rate, tax, SAC or GSTIN and prints as "Invoice", not
   "Tax invoice" (migration 264; before it, invoices printed the placeholder
   18% even with the switch off). Switching it on later does not re-tax
   invoices already issued — they are immutable.
3. `enablePayments`: **Only the people I list**, with the tester added as a
   per-person override.
4. **₹1 real-payment test** (docs/PAYMENTS_GATEWAY_SWITCH.md §4):
   - The partner publishes a class priced ₹1 (100 paise), dated more than 7 days
     ahead.
   - The tester buys it with a real card or UPI, with developer tools open. Look
     for Content-Security-Policy or Permissions-Policy errors: the app sends
     `Permissions-Policy: payment=()`, and Razorpay's hosted payment sheet has
     never been completed with a real instrument from this app.
   - Check: `/orders` shows it paid; Razorpay, Live, Payments shows it captured;
     Webhooks shows a 200; Supabase production, `payment_events` has the row.
5. **Refund test:** as the tester, `/orders`, the order, Withdraw. With
   `enableRefundPolicies` off every class is on the Flexible terms, so 7 or more
   days before the class the screen shows ₹1.00 coming back **before** you
   confirm. Confirm, then wait for `refund.processed`, the credit note, and the
   refund in Razorpay.
6. Next day: `/admin/reconciliation`, run it for the payment day. It must be
   clean.
7. `enablePayments`: On for everyone.
8. Later, one at a time:
   - `enableDisputes`: undisputed tranches then auto-release when the window
     closes. While it is off, releases are manual from `/admin/payouts`.
   - `enableChargebacks`: Razorpay's dispute events are not mapped to the
     webhook, so chargebacks are recorded by hand (finance scope).
   - `enablePayoutOnboarding` and `enablePayouts`: only after Route works in
     production with a real linked account.
   - `enablePlatformFee`, with commission rules at `/admin/commission`. While it
     is off, the platform fee is zero.
   - `enableTaxOnInvoices` and `enableTdsDeductions`: after the accountant.
   - `enableAutomaticPayoutRelease`, `enableRefundPolicies`: when you want them.

**To stop taking money:** `enablePayments`, Off for everyone. New charges stop.
Refunds and payouts are deliberately not behind it
(docs/PAYMENTS_GATEWAY_SWITCH.md §5). Incidents: docs/RUNBOOK.md §1 to §6.
**Never edit money rows by hand** (docs/RUNBOOK.md).

---

## 9. Backups and rollback

### 9.1 Backups

```powershell
npm run backup:db -- --env prod
```

- It reads `SUPABASE_DB_URL_PROD` from this window first, then `.env.local`. Use
  the session pooler URL.
- It writes `backups/prod-<UTC timestamp>/`: one NDJSON file per table;
  `auth.users` with only id, email, phone and created_at; and `manifest.json`,
  written last (a folder without it is an interrupted run). It is one read-only
  transaction, and it refuses if row-level security would hide rows. QA took
  87.7 seconds for 230 tables and 2,050 rows (docs/BACKUPS.md).
- **Nothing schedules it.** `cron.yml` only runs the cron client.
  docs/BACKUPS.md says the cron workflow schedules backups; it does not. Until
  a job exists, run it yourself every day.
- It is personal data. Keep `backups/` out of synced folders, encrypt anything
  that leaves your machine, and keep only what you need (BACKUPS.md proposes 7
  daily plus 4 weekly).
- **Not in a backup:** the files in the storage buckets (nothing backs them up),
  the rest of `auth` (OAuth links, sessions, password hashes), and project
  settings.

### 9.2 Restore, and the drill you owe yourself

The target must already have the migrations applied. Rehearse first: a dry run
does the whole load and then rolls back.

```powershell
npm run restore:db -- --from backups/prod-<stamp> --url-env SCRATCH_DB_URL --dry-run
npm run restore:db -- --from backups/prod-<stamp> --url-env SCRATCH_DB_URL
```

- It refuses to restore a production backup into QA. Restoring into production
  needs `--env prod --confirm-prod`.
- After a restore, re-apply every account deletion completed after the backup's
  timestamp (`deletion_requests`).
- On Pro, Supabase's own restore or point in time recovery goes to a **new**
  project (docs/RUNBOOK.md §9).
- **A restore has never been run against a Supabase project.** It is proven only
  on PGlite (`npm run verify:backup-restore`). Do the drill in docs/BACKUPS.md
  ("Verifying a backup") before you need it. Preflight blocks production until
  `BACKUP_RESTORE_VERIFIED=true`; set that only after the drill.

### 9.3 Rolling back

- **A feature:** its flag, Off for everyone. No deploy.
- **Branding:** docs/RUNBOOK.md §7c.
- **Code:** in Render, redeploy an earlier successful deploy (**Unverified:**
  the exact screen), or `git revert` the change on `main` and push (the workflow
  redeploys, with nothing to migrate). The schema does **not** roll back with
  the code: the older code then runs against the newer schema, which is only
  safe if the migrations since were purely additive. Check before rolling back.
- **Schema:** forward-only. Never edit an applied migration; the runner refuses
  by checksum. Fix forward with a new numbered migration, QA first, then
  production. If a run fails part way, that file is rolled back and nothing after
  it was applied (docs/RUNBOOK.md §8).
- **Host:** docs/HOSTING_SWITCH.md §8.

---

## 10. Known limits at launch

1. **Supabase coverage.** The full app has been driven against Supabase only by
   `scripts/qa-app-journeys.mjs`: a local server on the Supabase driver, three
   seeded QA personas signing in by password, reading by default, with one
   opt-in payment lane on test keys. The browser journeys (65 per
   docs/STATUS.md; CLAUDE.md says 53), the Gherkin suite and the unit tests run
   on PGlite or the CSV mock. The E2E job in `deploy-qa.yml` has never run.
2. **Phone sign-up and sign-in on Supabase** (`auth.admin.createUser`,
   `generateLink`) have never executed against a live project, by the code's own
   comments, and nothing in the repo records a run since. Also unknown: whether
   Supabase needs its phone provider enabled for users created with a phone
   through the admin API. First test: QA, in §6.
3. **Accounts with no username.** Magic-link and Google sign-in create accounts
   with `username: null`: signed in, but findable by nobody, because every
   person picker resolves by username. With `enablePhoneOtpLogin` off (the
   production default), `/signup` is closed, so until SMS works every new
   production account arrives this way. A possible mitigation, **untested here**:
   Supabase's Auth setting that stops new sign-ups through the public API. It
   would also stop first-time Google sign-in, and the admin must sign in once
   (§3.8) before it is switched on. The phone path creates users through the
   admin API.
4. **Concurrency is reasoned, not demonstrated.** PGlite is single-connection.
   The one exception: the payout-retry claim was shown on two real connections
   (migrations 207 and 208). Invoice numbering under concurrent issuance is
   untested. No load test has been run.
5. **Money.** Route is not enabled and no payout has ever run against Razorpay.
   No real Razorpay-to-app webhook delivery has happened (the tests posted
   correctly signed events themselves). The hosted payment sheet has not been
   completed with a real instrument. The settlement question in §1.6 is open.
   Razorpay dispute events are not mapped, so chargebacks are recorded by hand.
   INR only. Tax values are placeholders.
6. **SMS** has never been sent, and the MSG91 call carries no DLT template id
   (§1.7).
7. **Email and errors.** Resend sending, the Resend webhook and Sentry delivery
   are unverified against live accounts.
8. **Backups.** Storage buckets are not backed up, a restore has never run on
   Supabase, and nothing schedules the backup.
9. **Buckets.** `note-attachments` and `media` are not created by any migration
   (§3.6).
10. **QA can be indexed.** `robots.txt` and the middleware hide only private
    paths; only `STAKEHOLDER_DEMO_MODE` hides everything, and nothing reads the
    app environment for this. docs/ENVIRONMENTS.md says QA is `noindex`; it is
    not. Do not link to QA publicly.
11. **Live video.** With `LIVE_PROVIDER` unset the class room has no video. Daily
    and 100ms have never been called for real (docs/STATUS.md §12).
12. **Rate limits.** The in-process layer is per instance. OTP, recovery, phone
    sign-in and invites also go through a shared Postgres limiter that fails
    closed (docs/HOSTING_SWITCH.md §1).
13. **Flags** reach an open tab on its next navigation; other instances can lag
    up to 5 seconds.
14. **Framework.** Next 15.5 with two accepted `postcss` advisories. Next 16 broke
    client interactivity and was reverted (docs/STATUS.md, 27 and 28 Sep).
15. **Compliance.** No terms-of-service page, no grievance officer in the app,
    the PPI question, GST and TDS (§1.11).
16. **An unexplained test failure:** `probe:flag-console` fails on a 90-second
    Playwright wait (docs/STATUS.md, 27 and 28 Sep).
17. **An unfinished migration blocks production.** QA can skip a draft with
    `npm run migrate:pg -- --to <number>`; the production runner cannot, and
    refuses unless every file in the checkout is already on QA.
18. **Secret scanning in CI** (`.gitleaks.toml`) allowlists only `.env.example`.
    The placeholder connection strings in `.env.qa.example` and
    `.env.prod.example` look like the pattern it flags, so expect the CI
    "secrets" job to report them (**Unverified**; it does not block the deploy
    workflows).

---

## Appendix: other docs that disagree with the code

This guide follows the code in each case.

| Doc says | The repository shows |
|---|---|
| docs/RUNBOOK.md §2, §7 and docs/architecture.md ADR-005: flag changes take up to 30 seconds | `CACHE_MS=5_000` in `src/lib/config/flags.ts` |
| docs/RUNBOOK.md: the kill switch is turning `enablePayments` off | it is "Off for everyone", `rollout = 'none'` (§7.2) |
| docs/ENVIRONMENTS.md and preflight: two private buckets. CLAUDE.md: three | the code uses four; migration 074 creates two (§3.6) |
| docs/ENVIRONMENTS.md: QA is `noindex` | nothing implements that (§10, item 10) |
| docs/ENVIRONMENTS.md, GitHub secrets table | omits `SUPABASE_ANON_KEY_QA` (read by `deploy-qa.yml`) and the cron secrets and variable; lists `SUPABASE_URL_PROD` and `SUPABASE_SERVICE_ROLE_KEY_PROD`, which no workflow reads |
| docs/ENVIRONMENTS.md: the migration runner uses `psql` | true of `npm run migrate`; `npm run migrate:pg` does not, and is QA-only |
| docs/ENVIRONMENTS.md, admin bootstrap | omits that the role grant is refused and the printed SQL must be run (§3.8) |
| docs/ENVIRONMENTS.md: production verticals are bpsc, bhu and cuet | the seed enables eight |
| docs/HOSTING_SWITCH.md §1, §6, §7: `render.yaml` has no `CRON_SECRET`, no `DB_DRIVER` and no auto-deploy setting, and the Dockerfile declares no build args | all four have since been fixed |
| docs/BACKUPS.md: backups are scheduled by the cron workflow | `cron.yml` has no backup job |
| docs/STATUS.md §12, §15, §16: nothing has run against Supabase; the gateway handoff is not written; two buckets | QA has been connected since 27 Sep; `src/components/payments/razorpayClient.ts` is the handoff; the code uses four buckets |
| CLAUDE.md: 224 migrations recorded on QA | docs/STATUS.md (4 Oct): all 231 applied to QA |
| docs/PAYMENTS_GATEWAY_SWITCH.md §2.5: the seat paths skip the readiness check | `src/lib/payments/seats.ts` now calls `assertPaymentsOn` |
| docs/PRODUCTION_PROFILES.md: the native profile is the real one | `render.yaml` sets no `DEPLOYMENT_PROFILE`, so production runs `managed` |
| docs/VENDOR_BOUNDARIES.md, provider table: Vercel | Render (the doc's own correction note says so) |
| `render.yaml`, `.env.prod.example` | neither has `OTP_HASH_SECRET`, `LIVE_ROOM_SECRET` or `SESSION_ACTIVITY_SECRET`; `.env.prod.example` also lacks `RAZORPAY_WEBHOOK_SECRET` and `CRON_SECRET` (§2.2) |
| `scripts/preflight.mjs` | its fix text names a `secrets:generate` script that does not exist; its OTP row checks `MSG91_AUTH_KEY` but not `MSG91_SENDER_ID` |
| CLAUDE.md: the app-level tests have not run against Supabase | `tests/REGRESSION.md` records `scripts/qa-app-journeys.mjs` runs against QA Supabase |
