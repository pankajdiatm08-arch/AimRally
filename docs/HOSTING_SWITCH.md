# Hosting switch: Render, Vercel, Railway, VPS + Docker

> **Status, 3 Oct 2026.** Render is the planned host (`render.yaml`, `Dockerfile`,
> the two deploy workflows). Nothing is deployed yet. This document, together
> with the files it names, is what lets the host change for cost or other
> reasons without touching application code. **Supabase stays the database,
> auth and storage on every option below.**
>
> **No prices here on purpose.** They go stale. Check each vendor's pricing
> page before deciding.

Related: `docs/ENVIRONMENTS.md` (QA/prod model, migrations, secrets),
`docs/PRODUCTION_PROFILES.md` (native/managed topology),
`docs/VENDOR_BOUNDARIES.md` (vendor responsibilities).

---

## 1. What is host-specific today

| Item | Where | Coupled to | Notes |
|---|---|---|---|
| Two web services, QA (`develop`, free plan, sleeps) and prod (`main`, starter) | `render.yaml` | Render | Docker runtime, `healthCheckPath: /api/health`, explicit `DB_DRIVER=supabase`, protected `CRON_SECRET`, and `autoDeploy: false`. The scheduler is deliberately separate; choose exactly one in §3 before launch. |
| The image | `Dockerfile` | Any Docker host | `node:22.23.2-alpine`, three stages, `output: "standalone"`, `CMD node server.js`, port 3000, `HOSTNAME=0.0.0.0`, non-root. It now also contains `scripts/cron-tick.mjs`. **It declares no build args**, which matters on every Docker host (§6). |
| Deploy trigger | `.github/workflows/deploy-qa.yml`, `deploy-prod.yml` | Render | Migrate, then `curl -X POST $RENDER_DEPLOY_HOOK_*`, then poll `/api/health` until `release` equals `github.sha`. Only the trigger step is Render-specific. The commit gate is portable. |
| CI | `.github/workflows/ci.yml` | none | Host-neutral. |
| Scheduler | `.github/workflows/cron.yml` (new, opt-in) and `scripts/cron-tick.mjs` | none | See §3. |
| Release id | `src/app/api/health/route.ts` | Per host | Reads `RENDER_GIT_COMMIT`, `VERCEL_GIT_COMMIT_SHA`, `RAILWAY_GIT_COMMIT_SHA`, `GIT_COMMIT`, `SOURCE_VERSION`, in that order. A VPS deploy must pass `GIT_COMMIT`. |
| Security headers | `next.config.mjs` `headers()` | **Build time** | Next writes them into `routes-manifest.json` during `next build` and the production server never re-evaluates them. HSTS, `upgrade-insecure-requests` and the RealtimeKit CSP allowlist therefore follow the env present at build (§6). |
| Platform config files | `vercel.json`, `railway.toml` (new) | Vercel / Railway | Inert unless that host reads them. |

### Runtime state and long-running work

- **Local disk at runtime:** only on the local drivers. The CSV mock, the
  LeadOps journal (`leadops-data/`), PGlite and `LocalStorage`
  (`mock-data/storage/`) are all `DB_DRIVER=mock|pglite` paths, and
  production refuses to boot on either driver (`src/lib/db/client.ts`). On
  `DB_DRIVER=supabase` the app writes nothing to its own filesystem, so an
  ephemeral or read-only disk is fine on every host.
  - ⚠️ `DB_DRIVER` is *inferred* when unset: Supabase if the URL and anon key
    are present, otherwise the mock. Production refuses the mock, but **QA
    would silently boot on it** if the Supabase variables went missing. Set
    `DB_DRIVER=supabase` explicitly on every hosted environment.
- **In-process caches** (per instance, never shared):
  - Feature flags: 5 s TTL per identity (`src/lib/config/flags.ts`). With N
    instances, a toggle is visible everywhere within 5 s plus one navigation.
    `invalidateConfigCache()` only clears the instance that served the PATCH.
  - Rate limiter: `src/lib/api/rateLimit.ts` is in-process, so N instances
    allow N times the limit. The limits that matter (OTP, recovery, phone
    sign-in, invites) also go through the Postgres limiter
    (`sharedRateLimit.ts`), which fails closed and is shared. On serverless,
    the in-process layer is close to decorative.
  - `callerKey()` trusts the **first** `X-Forwarded-For` entry. That is only
    safe behind a proxy that *overwrites* the header (VPS note in §5.4).
- **Long requests:** the three cron routes declare `maxDuration = 60`. Next's
  Node server does not enforce `maxDuration`. It is build metadata that only
  serverless hosts (Vercel) apply, clamped to the plan. Render, Railway and a
  VPS let the request run until their proxy times out.
- **Uploads go through the app:** `/api/verify/upload`,
  `/api/media/avatar` and `/api/notes/attachment-upload` accept up to 5 MB,
  and `/api/sessions/materials/upload` up to 25 MB. That is fine on container
  hosts and a blocker on Vercel (§5.2).
- **Polling, not sockets:** the live room polls every 3 s and nothing holds a
  WebSocket or SSE connection open in the app server, so every host can serve
  it. On serverless, each poll is a billed invocation.
- **Edge runtime:** `src/middleware.ts` (default) and `src/app/opengraph-image.tsx`.
  The standalone Node server runs both, and Vercel runs them at the edge.
- **`STAKEHOLDER_DEMO_MODE=true`** makes the middleware redirect *every* path,
  including `/api/cron/*` and `/api/health`, to `/demo-access`. On a demo
  deployment, scheduled ticks and the health check both fail by design.

---

## 2. What does not change: the Supabase side

Database, RLS, auth, storage buckets and migrations are the same on every
host. Migrations keep running from GitHub Actions (`npm run migrate`, QA
first), never from the web host.

**Unchanged if the public domain stays the same** (recommended: move DNS, not
the domain):

- Supabase Auth Site URL and redirect allowlist (`https://<domain>/auth/callback`)
- `NEXT_PUBLIC_APP_URL` (inlined at build, so changing it needs a rebuild)
- Razorpay webhook → `https://<domain>/api/payments/webhook`
- Resend webhook → `https://<domain>/api/webhooks/resend`
- LeadOps webhooks → `https://<domain>/api/webhooks/leadops/<channel>/<sourceId>`
- `DIGILOCKER_REDIRECT_URI`
- Google/Microsoft OAuth redirect URIs, which point at Supabase's callback rather than ours

**If the domain changes,** every item above changes too. While testing a new
host on its default URL (`*.vercel.app`, `*.up.railway.app`, a VPS IP), add
that URL to the Supabase redirect allowlist **temporarily** and remove it
afterwards.

The direct Supabase DB host is IPv6-only. That affects whoever runs
migrations (use the pooler URL / `npm run migrate:pg`), not the app, which
talks to Supabase over HTTPS.

---

## 3. Scheduling: one client, any scheduler

### The contract

| Route | Does | Default cadence |
|---|---|---|
| `/api/cron/campaign-sweep` | campaign expiry, session reminders and no-shows, reconfirmations, assessments, invite expiry, digests, seat-hold release, dispute window close, credit expiry, unseated-order refunds, refund and payout retries, retention cleanup, and institution webhook dispatch when `enableLmsConnectors` is on | every 15 min |
| `/api/cron/sales-runs` | claims and runs queued LeadOps ingestion runs (outbound API calls) | every 15 min |
| `/api/cron/integration-dispatch` | institution webhook outbox only (also done by `campaign-sweep`) | optional |

- `Authorization: Bearer $CRON_SECRET`. **Fails closed**: if `CRON_SECRET` is
  unset on the server, every call gets 403.
- **Both `GET` and `POST` are already exported by all three routes.** Vercel
  Cron sends `GET`, so it works without code changes. Everything else here
  sends `POST`. I did not add or remove any handler.
- `export const dynamic = "force-dynamic"`, so no host or CDN caches them.

### The client: `scripts/cron-tick.mjs` (`npm run cron:tick`)

Dependency-free Node 22+. It runs from a sparse GitHub checkout or from
inside the production image (the Dockerfile copies it in).

| Variable | Required | Meaning |
|---|---|---|
| `CRON_BASE_URL` | yes | Deployment origin. Must be `https://` (plain `http://` only for localhost) |
| `CRON_SECRET` | yes | Same value as the app's `CRON_SECRET`. Never printed: every output line is redacted |
| `CRON_ROUTES` | no | Comma list. Default `campaign-sweep,sales-runs,demand-signals-retention` |
| `CRON_TIMEOUT_MS` | no | Per request. Default 120000, long enough for a sleeping free service to wake |
| `CRON_RETRIES` | no | Retries on network errors and 502/503/504. Default 1, max 3 |

Flags: `--dry-run` (validate and print the plan, no network) and
`--routes=a,b`. Exit codes: `0` all ok, `1` a route failed, `2` bad
configuration. A 3xx is a failure and is **not followed**, so the token is
never replayed to a redirect target. A 2xx that is not the app's
`{ ok: true }` envelope (a host sleep page, a login wall) is also a failure.

### Is it safe to run repeatedly or concurrently? Yes. What I checked

- **Refund retries:** `claim_refunds_due_for_submission` (138) uses
  `for update skip locked` with a 5-minute lease, and each refund carries its
  own id as the gateway idempotency key.
- **Payout retries:** `claim_payouts_for_retry` (207/208) uses
  `for update skip locked` and sets `processing`; a stale claim is reclaimed
  after 15 minutes. The Razorpay transfer first looks for a prior transfer
  with the same `reference`.
- **Unseated-order refunds:** idempotent by `intent_key` (189).
- **LeadOps runs:** `leadops_claim_runs` uses `skip locked`, and ingestion is
  idempotent on `signal_key` (218).
- **Institution dispatch:** events are claimed with a lock token (171), and
  dispatch checks `enableLmsConnectors` itself, so the standalone route also
  fails closed.
- **Notifications:** deduped by the `notification_log` unique constraint.
- **Seat holds:** the cron is cleanup, not correctness (190). Availability is
  a read-time predicate, so a late or missed sweep only delays tidying.
- **Recording cleanup:** deleting an already-deleted object is harmless, and a
  failed delete stays queued.

Not audited line by line: the RPC bodies behind `sweepCampaigns`,
`sweepSessions` and `autoReleaseUndisputed`. The route header says they are
guarded by the transition trigger, and I did not re-derive that.

**Rule: exactly one scheduler per environment.** A second one is safe but
doubles the requests and leaves two places to look when something is late.

| Host | Scheduler options |
|---|---|
| Render | a Render cron job service on the same image (§5.1), or GitHub |
| Vercel | Vercel Cron (paid plans; §5.2), or GitHub |
| Railway | a Railway cron service on the same image (§5.3), or GitHub |
| VPS | crontab / systemd timer on the box (§5.4), or GitHub |

### The GitHub scheduler (`.github/workflows/cron.yml`), opt-in

It does nothing until you turn it on, so pushing it cannot double-fire
alongside a host scheduler.

1. Repository **secrets** (repository scope, *not* the `qa`/`production`
   environments): `CRON_QA_BASE_URL`, `CRON_QA_SECRET`, `CRON_PROD_BASE_URL`,
   `CRON_PROD_SECRET`.
   - It deliberately does **not** use `environment: production`. That
     environment has required reviewers, so every tick would wait for a human.
     The prod cron secret is readable by any workflow on any branch of the
     repository. Its blast radius is small (it can only trigger idempotent
     sweeps), but keep the collaborator list tight.
2. Optional repository **variables**: `CRON_GITHUB_TARGETS` = `qa`,
   `production`, or `qa,production` (the default), and `CRON_ROUTES`.
3. Turn it on: repository variable `CRON_VIA_GITHUB` = `true`. Turn it off:
   set it to anything else. The jobs then skip and send no requests.
4. Check the first run under Actions → "Scheduled sweeps (opt-in)". The log
   shows each route's status and counts, never the secret.

Caveats: GitHub schedules run only from the default branch, use UTC, can start
late under load, and are occasionally skipped. `*/15` is above GitHub's
5-minute minimum. On a private repository each job is billed as at least one
minute: 96 ticks/day × 2 targets ≈ 5,760 job-minutes/month. Compare that with
your plan's included minutes on GitHub's pricing page.

---

## 4. Environment variables (names only)

Derived from `.env.example`, `.env.*.example`, `render.yaml` and
`scripts/preflight.mjs`. Run `npm run preflight -- --env qa` (or `production`)
against the target's configuration before the first deploy. It names
anything missing.

**Every hosted environment**

`NEXT_PUBLIC_APP_ENV` · `DEPLOYMENT_PROFILE` · `DB_DRIVER` (= `supabase`,
explicitly) · `NEXT_PUBLIC_SUPABASE_URL` · `NEXT_PUBLIC_SUPABASE_ANON_KEY` ·
`SUPABASE_SERVICE_ROLE_KEY` · `NEXT_PUBLIC_APP_URL` · `CRON_SECRET` ·
`LIVE_ROOM_SECRET` · `OTP_HASH_SECRET` (the last three need 32+ characters for
preflight) · `SESSION_ACTIVITY_SECRET` (needed if idle timeout is used)

**Production preflight also checks**

`NEXT_PUBLIC_BRAND_NAME` · `NEXT_PUBLIC_BRAND_SLOGAN` ·
`NEXT_PUBLIC_SUPPORT_EMAIL` · `BACKUP_RESTORE_VERIFIED` ·
`AUTH_EMAIL_DELIVERY_CONFIGURED` · `STORAGE_BUCKETS_VERIFIED` ·
`NEXT_PUBLIC_AUTH_MODE` · `GOOGLE_OAUTH_CONFIGURED` ·
`MICROSOFT_OAUTH_CONFIGURED` · `ERROR_SINK` (`SENTRY_DSN` only once the SDK is installed)

**When the feature is in use**

- Payments: `PAYMENTS_REQUIRED` `PAYMENTS_DRY_RUN` `PAYMENTS_GATEWAY` `RAZORPAY_KEY_ID` `RAZORPAY_KEY_SECRET` `RAZORPAY_WEBHOOK_SECRET` `PAYOUTS_REQUIRED` `RAZORPAY_ROUTE_READY` `PLATFORM_FEE_BPS`
- Notifications: `NOTIFICATION_PROFILE` `NOTIFICATIONS_DRY_RUN` `WHATSAPP_TOKEN` `WHATSAPP_PHONE_NUMBER_ID` `RESEND_API_KEY` `RESEND_WEBHOOK_SECRET` `NOTIFICATIONS_FROM_EMAIL` `GUEST_SUPPORT_EMAIL_ENABLED`
- Phone OTP: `PHONE_OTP_REQUIRED` `OTP_DRY_RUN` `MSG91_AUTH_KEY`
- Live video: `LIVE_VIDEO_REQUIRED` `LIVE_PROVIDER` `JITSI_HOST` `LIVE_SCREEN_SHARE_REQUIRED` `CLOUDFLARE_REALTIMEKIT_*` `NEXT_PUBLIC_REALTIMEKIT_CORE_URL` `NEXT_PUBLIC_REALTIMEKIT_UI_LOADER_URL`
- DigiLocker: `DIGILOCKER_REQUIRED` `DIGILOCKER_REQUESTER_CLIENT_ID` `DIGILOCKER_REQUESTER_CLIENT_SECRET` `DIGILOCKER_REDIRECT_URI`
- Institution connectors: `LMS_INTEGRATION_SECRET_<REF>`
- LeadOps: `SALES_LOGIN_USERNAME` `SALES_LOGIN_PASSWORD_SCRYPT` `YOUTUBE_API_KEY` `REDDIT_BEARER_TOKEN` `TELEGRAM_BOT_SECRET` `WHATSAPP_VERIFY_TOKEN` `WHATSAPP_APP_SECRET` `LEADOPS_WEBHOOK_SECRET`
- Brand and labels: `NEXT_PUBLIC_BRAND_*` `NEXT_PUBLIC_PARTNER_LABEL*` `NEXT_PUBLIC_ADVISOR_LABEL*`
- Analytics and errors: `NATIVE_ANALYTICS_ENABLED` `NEXT_PUBLIC_POSTHOG_KEY` `SENTRY_ENVIRONMENT`
- App links: `NEXT_PUBLIC_ANDROID_APP_URL` `NEXT_PUBLIC_IOS_APP_URL` `ANDROID_PACKAGE_NAME` `ANDROID_SHA256_CERT_FINGERPRINTS` `IOS_TEAM_ID` `IOS_BUNDLE_ID`
- Contact fallback: `FORMSUBMIT_ENDPOINT`

**Never on a hosted environment:** `DB_DRIVER=mock|pglite`,
`NEXT_PUBLIC_MOCK_DB`, `TEST_LOGIN_*`, `STORAGE_LOCAL_SECRET`,
`LEADOPS_DATA_DIR`, and `STAKEHOLDER_DEMO_MODE` unless the deployment is
deliberately a gated demo.

**Set by the host, not by you:** `PORT`, `RENDER_GIT_COMMIT`,
`VERCEL_GIT_COMMIT_SHA`, `RAILWAY_GIT_COMMIT_SHA`.

**Scheduler side only:** `CRON_BASE_URL`, `CRON_SECRET` (same value as the
app's), and optionally `CRON_ROUTES`, `CRON_TIMEOUT_MS`, `CRON_RETRIES`.

**GitHub Actions only:** `SUPABASE_DB_URL_QA` / `_PROD`, `SUPABASE_URL_QA` /
`_PROD`, `SUPABASE_SERVICE_ROLE_KEY_QA` / `_PROD`, `SUPABASE_ANON_KEY_QA`,
`QA_BASE_URL`, `PROD_BASE_URL`, the host's deploy trigger (today
`RENDER_DEPLOY_HOOK_QA` / `_PROD`), and the `CRON_QA_*` / `CRON_PROD_*` secrets.

**Build-time variables.** `next build` inlines every `NEXT_PUBLIC_*` into the
server and client bundles, and `next.config.mjs` reads `NEXT_PUBLIC_APP_ENV`,
`LIVE_PROVIDER`, `CLOUDFLARE_REALTIMEKIT_APP_ID` and the two
`NEXT_PUBLIC_REALTIMEKIT_*` URLs when building headers. Changing any of these
needs a **rebuild**, not just a restart. Never build an image with one
environment's values and run it in another.

---

## 5. Per host

### 5.1 Render (the current plan)

| | |
|---|---|
| Build | Docker, from `Dockerfile` (`npm ci` and `npm run build` inside) |
| Start | the image's `CMD`: `node server.js` |
| Node | 22.23.2, pinned in the Dockerfile (`engines`: `>=22 <25`; `.nvmrc`: 22) |
| Health check | `/api/health` (`healthCheckPath`); release id from `RENDER_GIT_COMMIT` |
| Cron | a Render **cron job** on the same image, or GitHub. Render cron jobs are a paid service type: check Render's pricing page |
| Deploy trigger | deploy hook from the workflow (as today) |

Cron job snippet. **Not applied to `render.yaml`**; add it once you choose
Render as the scheduler, and check field names against Render's current
Blueprint reference (older blueprints spell `runtime` as `env`):

```yaml
  - type: cron
    name: mentorpool-prod-cron
    runtime: docker
    branch: main
    schedule: "*/15 * * * *"        # UTC
    dockerCommand: node scripts/cron-tick.mjs
    envVars:
      - key: CRON_BASE_URL
        sync: false
      - key: CRON_SECRET
        sync: false
```

Gotchas:

- **The Docker build-time variable defect** (§6) applies.
- **Auto-deploy vs migrations:** `render.yaml` sets `autoDeploy: false`, so
  the migration-first workflow is the only deployment path. Preserve that
  setting if the blueprint is edited (§1 explains why).
- **Free QA sleeps.** The first request after idle is a cold start, and the
  tick's 120 s timeout covers that. A tick every 15 minutes will also *keep* a
  free service awake, which uses up its free allowance. Check Render's free
  tier terms.
- Ephemeral filesystem. Fine, because nothing is written at runtime on `supabase`.

### 5.2 Vercel

| | |
|---|---|
| Build | `npm ci` then `npm run build` (`vercel.json`). The Dockerfile is ignored, and `output: "standalone"` is harmless |
| Start | none: serverless functions, with middleware and the OG image at the edge |
| Node | Project Settings → Node.js 22.x (Vercel also reads `engines`) |
| Health check | no platform check. Use `/api/health` from an uptime monitor and from the workflow's commit gate; release id from `VERCEL_GIT_COMMIT_SHA` |
| Cron | Vercel Cron or GitHub. **`vercel.json` ships with no `crons`, deliberately** (see below) |
| Deploy trigger | a Deploy Hook (or the Vercel CLI) from the workflow, **after** migrations |

To use Vercel Cron, add this to `vercel.json`, set `CRON_SECRET` in the
project, and switch the GitHub scheduler off for that environment. Vercel
sends `GET` with `Authorization: Bearer $CRON_SECRET`, and the routes accept
it:

```json
"crons": [
  { "path": "/api/cron/campaign-sweep", "schedule": "*/15 * * * *" },
  { "path": "/api/cron/sales-runs", "schedule": "*/15 * * * *" }
]
```

Why it is not in the file now: the crons would fire the moment the repository
is linked to any Vercel project, including a throwaway or preview one. Vercel's
Hobby plan restricts how often cron may run, so a sub-daily schedule fails the
deployment there. And it would compete with whichever scheduler is already of
record.

Gotchas:

- **Hobby is for personal, non-commercial use** under Vercel's terms. A
  marketplace that takes payments needs a paid plan. Check Vercel's pricing
  and terms pages.
- **Upload size is a blocker.** Vercel Functions cap the request body (4.5 MB
  at the time of writing; check Vercel's limits page). The upload routes
  accept up to 5 MB, and session materials up to 25 MB, through the function.
  Before moving to Vercel, switch those to direct-to-storage signed uploads.
  The storage seam already has `DirectUploadGrant` and resumable (tus) support
  to build on.
- **Function duration is capped by plan.** `maxDuration = 60` on the cron
  routes is a request the plan may clamp. A sweep that is cut off part-way is
  recovered by the claim leases above, but watch the duration in the logs.
- **Region:** put functions next to the Supabase project, not next to users.
  Every request makes several Supabase round trips. QA is `ap-southeast-2`;
  confirm prod's region.
- **Separate projects for QA and prod**, to keep "nothing is shared"
  (`docs/ENVIRONMENTS.md`). Preview deployments get Preview-scoped env vars.
  Never give Preview the prod Supabase keys or the prod `CRON_SECRET`.
- **Migrations first:** Vercel's git integration deploys on every push, in
  parallel with the migrate step. Make the workflow the only deployer:
  disable automatic git deployments for the tracked branches and trigger a
  Deploy Hook after migrating. Check Vercel's current docs for the setting.
- Cold starts. Each instance has its own flag cache and in-process limiter
  (§1). Live-room polling counts as invocations.
- `NEXT_PUBLIC_*` are inlined correctly here, because Vercel builds with the
  project's env. A change to one needs a redeploy.

### 5.3 Railway

| | |
|---|---|
| Build | Dockerfile (`railway.toml`: `builder = "DOCKERFILE"`) |
| Start | the image's `CMD`. Railway's injected `PORT` is honoured; `HOSTNAME=0.0.0.0` is set in the image |
| Node | 22.23.2, from the image |
| Health check | `/api/health` (`healthcheckPath`), used **at deploy time only** to decide when the new deployment takes traffic; release id from `RAILWAY_GIT_COMMIT_SHA` |
| Cron | a Railway cron service, or GitHub |
| Deploy trigger | Railway's GitHub auto-deploy with "wait for CI", or the Railway CLI from the workflow |

Cron service: a second service from the same repository, start command
`node scripts/cron-tick.mjs`, cron schedule `*/15 * * * *` (UTC), variables
`CRON_BASE_URL` and `CRON_SECRET`. The script exits when done, which is what
Railway cron requires. `railway.toml` applies to every service built from this
repository, so give the cron service its own settings with no health check.
Check Railway's config-as-code reference for per-service config paths, and for
the exact `builder` spelling, before the first deploy.

Gotchas:

- **The Docker build-time variable defect** (§6) applies. Railway exposes
  service variables to a Dockerfile build only through `ARG`.
- **Migrations first:** Railway deploys the connected branch on push. Either
  enable its "wait for CI" option and make sure the migrate job is one of the
  checks it waits for, or deploy from the workflow with the CLI after
  migrating.
- If you turn on Railway's app-sleeping option, expect cold starts. With
  several replicas, see §1 for caches and limits.

### 5.4 VPS + Docker

| | |
|---|---|
| Build | `docker build -t <app>:<sha> .`, once per environment (§6), on the box or in CI and pushed to a registry |
| Start | `docker run -d --restart unless-stopped --env-file <env file> -e GIT_COMMIT=<sha> -p 127.0.0.1:3000:3000 <app>:<sha>`, behind a TLS reverse proxy |
| Node | 22.23.2, from the image |
| Health check | `/api/health`; release id from `GIT_COMMIT`, **which you must pass** or the workflow's commit gate fails (by design) |
| Cron | crontab or systemd timer on the box, or GitHub |
| Deploy trigger | SSH from the workflow (pull, run, wait for health), with an SSH key as a secret |

Cron on the box, using the same image (`flock -n` stops ticks piling up if one
ever hangs):

```cron
*/15 * * * * flock -n /tmp/<app>-cron.lock docker run --rm --env-file /etc/<app>/cron.env <app>:current node scripts/cron-tick.mjs >> /var/log/<app>-cron.log 2>&1
```

`cron.env` needs only `CRON_BASE_URL` and `CRON_SECRET`. Point
`CRON_BASE_URL` at the public `https://` origin: the script refuses plain
`http://` to anything but localhost.

Container health (the alpine image has no `curl`):

```yaml
healthcheck:
  test: ["CMD", "node", "-e", "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
  interval: 30s
  timeout: 5s
  retries: 3
```

Gotchas:

- **The Docker build-time variable defect** (§6) applies, and here nothing
  passes build args unless you do.
- **TLS is yours:** a reverse proxy (Caddy, nginx, Traefik) with automatic
  renewal. The app sends HSTS only from a production *build* (§6).
- **`X-Forwarded-For` must be overwritten, not appended.** `callerKey()` uses
  the first entry, and nginx's usual `$proxy_add_x_forwarded_for` *appends*
  to whatever the client sent, which lets a caller choose their own
  rate-limit key. Set it to the connecting address.
- Log rotation (Docker's `json-file` driver grows without bound unless capped),
  OS patching, firewall, and keeping the env file out of backups that leave
  the box.
- Restarting one container means a few seconds of downtime. Zero-downtime
  needs two containers and a proxy switch, which only matters once real
  traffic exists.

---

## 6. ⚠️ Defect: Docker builds get no build-time variables

**Applies to Render, Railway and VPS: every host that builds the
`Dockerfile`. Not fixed here; recorded so it is fixed deliberately.**

The `builder` stage runs `npm run build` with no `ARG`s, so `next build` sees
no `NEXT_PUBLIC_*` and none of the build-time variables in §4. The server
side still works, because unreplaced `process.env.X` reads resolve at runtime.
Three things break silently:

1. **Browser sign-in.** `src/lib/auth/browser.ts` (a client module) reads
   `NEXT_PUBLIC_SUPABASE_URL` / `_ANON_KEY` at build. With them absent,
   `AUTH_CONFIGURED` is false in the browser. Magic-link and password sign-in
   show "Add Supabase keys to .env.local to enable sign-in." in production.
   Phone sign-in is server-side and unaffected.
2. **HSTS and `upgrade-insecure-requests` are missing in production.**
   `next.config.mjs` decides them from `NEXT_PUBLIC_APP_ENV` inside
   `headers()`, and Next bakes the result into `routes-manifest.json` at build
   (verified in `next/dist/server/lib/router-utils/filesystem.js`: production
   reads the manifest and never re-runs `headers()`).
3. **The RealtimeKit CSP allowlist** is decided at build too. Configure the
   provider only at runtime and the CSP blocks its scripts.

Vercel is not affected, because it builds with the project's env present.

**Suggested fix** (verify with a real `docker build` before relying on it):

```dockerfile
FROM ${NODE_IMAGE} AS builder
WORKDIR /app
# Read by `next build`: inlined into the bundles and into next.config.mjs
# headers(). Public values only. NEVER pass SUPABASE_SERVICE_ROLE_KEY or any
# secret as a build arg: build args are visible in the image history.
ARG NEXT_PUBLIC_APP_ENV
ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY
ARG NEXT_PUBLIC_AUTH_MODE
ARG NEXT_PUBLIC_BRAND_NAME
ARG NEXT_PUBLIC_BRAND_SHORT_NAME
ARG NEXT_PUBLIC_BRAND_SLOGAN
ARG NEXT_PUBLIC_BRAND_TAGLINE
ARG NEXT_PUBLIC_BRAND_MARK
ARG NEXT_PUBLIC_SUPPORT_EMAIL
ARG LIVE_PROVIDER
ARG CLOUDFLARE_REALTIMEKIT_APP_ID
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Fail the build rather than bake an empty value: src/lib/config/env.ts maps
# "" to development, and an inlined "development" in a production image would
# run it with payments in dry run.
RUN test -n "$NEXT_PUBLIC_APP_ENV" || (echo "NEXT_PUBLIC_APP_ENV build arg is required" >&2; exit 1)
RUN npm run build
```

Then check: open `.next/routes-manifest.json` in the built image and confirm
`Strict-Transport-Security` is there for a production build, and load the
sign-in page and confirm the "Add Supabase keys" message does not appear.
Each image is then environment-specific: build QA and prod separately, and
never promote a QA image to production.

---

## 7. Open operational requirement

- **`render.yaml` deliberately has no scheduler service.** It declares the
  protected `CRON_SECRET`, explicit `DB_DRIVER=supabase`, and
  `autoDeploy: false`, but nothing calls the sweeps until you choose exactly
  one scheduler (§3). Before the first real user, configure and prove that
  scheduler for refund/payout retries, seat-hold release, reminders, and
  recording-retention cleanup.
- **The Docker build-time variable defect** (§6).

---

## 8. Checklist: switching from Render to X

Do QA end to end first, then repeat for production with the usual approval.
**Never prod-first.**

**Before**

1. Choose the scheduler of record for the target (§3).
2. If the target builds the Dockerfile, fix §6 first and verify it on Render,
   so the same image goes everywhere.
3. If the target is Vercel, move uploads to direct-to-storage first (§5.2).
4. Lower the DNS TTL on the app record a day ahead.
5. **Freeze migrations** for the switch window. Both hosts must run code that
   matches the one schema.

**Stand up the target**

6. Create the service or project. Set the env vars by name (§4) from your
   secret store, never copied from a log. Set `DB_DRIVER=supabase` explicitly.
7. Run `npm run preflight -- --env qa` against that configuration.
8. Deploy to the target's default URL. Add that URL to the Supabase redirect
   allowlist temporarily.

**Verify on the target URL before DNS moves**

9. `/api/health` shows `release` equal to the commit, `driver: "supabase"`,
   `status: "up"`.
10. A real page renders, and magic-link and phone sign-in both complete. No
    "Add Supabase keys" message.
11. Response headers include the CSP, and for prod, HSTS.
12. A manual tick works: `CRON_BASE_URL=<target url> CRON_SECRET=<…> npm run cron:tick`
    exits 0 with counts.
13. Upload a verification document near the size limit.

**Cut over**

14. Point the workflow's deploy step at the target (replace
    `Trigger Render deploy`). Keep the commit-matching health gate as it is.
15. Add the custom domain on the target and wait for its certificate, then
    move the DNS record.
16. Enable the target's scheduler, or set `CRON_GITHUB_TARGETS`, **then**
    disable the old one. Overlap is safe; a gap is not.
17. If the domain changed, re-point everything in §2.
18. Keep the Render service in place, auto-deploy off, for at least a week
    as the rollback.

**Rollback**

- **DNS:** point the record back to Render. The low TTL from step 4 makes
  this fast. Render's env vars were never touched.
- **Scheduler:** re-enable Render's (or GitHub's) and disable the target's.
- **Code and schema:** if no migration ran during the window (step 5), Render's
  last release still matches the schema. If one did, deploy that same commit
  to Render *before* moving DNS back.
- **Env:** if `NEXT_PUBLIC_APP_URL` or any other build-time value changed,
  revert it on Render and rebuild.
- **Domain-bound integrations:** re-point the §2 webhooks if they moved. Keep
  both URLs in the Supabase redirect allowlist until the switch is final.
