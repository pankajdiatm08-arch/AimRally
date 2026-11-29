# End-to-end suite

cucumber-js 11 + Playwright, step definitions in TypeScript via `tsx` (no build step).

## What is implemented

The eight `@p1 @smoke` scenarios, plus the `@p1 @security` forged-cookie scenario.

| Feature | Scenario | Steps in |
|---|---|---|
| Unified identity | New signup becomes a learner automatically | `steps/identity.steps.ts` |
| Unified identity | One identity, two roles, history preserved | `steps/identity.steps.ts` |
| Registration journeys | The learner journey collects learner data only | `steps/registration.steps.ts` |
| Registration journeys | Mentor registration requires a verified phone | `steps/registration.steps.ts` |
| Admin internal-only | No public route can create an admin | `steps/admin.steps.ts` |
| Role switching | The switcher is hidden for single-role users | `steps/switching.steps.ts` |
| Role switching | Switching changes shell and landing page without signing me out | `steps/switching.steps.ts` |
| Feature flags | Enabling a vertical needs no deployment | `steps/flags.steps.ts` |
| Role switching | **A forged role cookie grants nothing** | `steps/security.steps.ts` |

Every other scenario in `identity.feature` is intentionally undefined. `strict: true`
is on, so an undefined step fails the run rather than passing quietly — which is why
the profiles select only the implemented set.

## Prerequisites

1. **A QA Supabase project with migrations 001–007 applied.** The suite creates
   and deletes users and toggles feature flags. It refuses to run if
   `NEXT_PUBLIC_APP_ENV` says production.
2. **The app running** at `E2E_BASE_URL` (default `http://localhost:3000`) with
   Supabase keys configured. `BeforeAll` fails with a specific message if
   `/api/health` reports `dbConfigured: false`.
3. **Chromium installed**: `npm run e2e:install`.

### Environment

Read from `.env.local` (gitignored) via `@next/env`, or the real environment.

| Variable | Required | Default |
|---|---|---|
| `SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_URL` | yes | — |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | — |
| `SUPABASE_ANON_KEY` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` | yes | — |
| `E2E_BASE_URL` | no | `http://localhost:3000` |
| `E2E_ACTOR_EMAIL_DOMAIN` | no | `e2e.mentorpool.test` |
| `E2E_ADMIN_EMAIL_DOMAIN` | no | `e2e-staff.mentorpool.test` |
| `E2E_TIMEZONE` | no | `Asia/Kolkata` |
| `E2E_HEADED=1` | no | headless |
| `E2E_SLOW_MO` | no | `0` |
| `E2E_UI_SIGNUP=1` | no | admin-API signup |

## Running

```bash
npm run test:e2e          # smoke profile, then the forged-cookie scenario
npm run test:e2e:smoke    # @p1 and @smoke
npm run test:e2e:forged   # the security scenario alone
npm run test:e2e:ci       # retry 1, parallel 2
```

Headed, for debugging (bash):

```bash
E2E_HEADED=1 E2E_SLOW_MO=250 npm run test:e2e:smoke
```

Reports land in `test-results/`; a failing scenario also writes a Playwright trace
to `test-results/traces/` and attaches a screenshot, the URL, the acting actor and
the last HTTP response to the Cucumber report.

```bash
npx playwright show-trace test-results/traces/<file>.zip
```

## Design decisions worth knowing

**Sign-in is injected, not driven.** The app sends a magic link and has no
`/auth/callback` route to exchange the returned code, so no browser-driven sign-in
can produce a server-readable session. `support/session.ts` therefore asks
`@supabase/ssr` to serialise a real session against an in-memory cookie jar and
copies the result into the browser context. The cookie name, `base64-` prefix and
3180-byte chunking are never reproduced by hand — the library writes them, at the
same version the app reads them with. If that contract ever changes, the helper
throws instead of handing back a context that merely looks signed in.

**Signup uses the admin API by default.** What the scenario asserts is the
`on_auth_user_created` trigger, which fires however the `auth.users` row appears.
Supabase's built-in SMTP allows only a handful of messages an hour, so driving the
real form would make the suite flaky. `E2E_UI_SIGNUP=1` drives `/login` instead.

**The config payload is polled anonymously.** The verticals RLS policy is
`enabled = true or is_admin()`, so an admin sees dormant verticals too. Polling
`/api/config` with the admin's cookies would make "gate appears in the config
payload" pass whether or not the toggle worked.

**"No role switcher is rendered" asserts the shell is authenticated first.** A
signed-out page has no switcher either, and would satisfy the scenario for entirely
the wrong reason.

**The forged-cookie test asserts the cookie was sent.** A 403 also happens when the
cookie never arrived. That scenario captures the outgoing `Cookie` header from a
page-initiated fetch and asserts `active_role=admin` is in it, so the test cannot
pass vacuously. It then checks reads, mutations, `/api/me`, the admin console UI,
and the database — a guard that refuses the response but performs the write is
still a breach.

**"No deployment occurred" is a restart check.** `support/health.ts` polls
`/api/health` every 200ms across the toggle-and-observe window; a restart drops the
socket. It cannot prove nobody deployed identical code elsewhere — that is the
honest ceiling without a build-id or uptime endpoint, and it is enough to falsify
the claim the scenario cares about.

## Teardown, and one schema constraint to know about

Cleanup is ordered by foreign keys: verticals and flags first (restoring a flag also
clears `updated_by`, which otherwise pins the admin actor in place), then
`flag_audit`, then `admin_profiles` and memberships naming a created user as
`granted_by`, then users newest-first.

**Some test users cannot be deleted at all.** `audit_log.actor_id` references
`profiles(id)` with no `ON DELETE` clause, and `audit_log` is append-only by
trigger — so `UPDATE` cannot null the reference and `DELETE` cannot remove the row.
Any actor that produced an audit row (a granting admin, a flag-toggling admin, a
learner who requested the mentor role) is permanently undeletable. Teardown reports
these as retained rather than failing. Addresses are unique per run, so nothing
collides, but the QA project accumulates users.

That is worth a decision at product level, not just in the test harness: as written,
a user who has ever triggered an audited action cannot be erased, which is in
tension with a data-deletion request.
