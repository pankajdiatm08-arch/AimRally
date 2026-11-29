# LearnRelay — working public brand

LearnRelay is the current **configurable public brand** for this repository. The internal repository/package/database namespace remains `mentorpool` deliberately: changing a consumer brand must not rewrite historical migrations, payment ledgers, webhook contracts or connector protocol names.

Public branding is configured with `NEXT_PUBLIC_BRAND_NAME`, `NEXT_PUBLIC_BRAND_SHORT_NAME`, `NEXT_PUBLIC_BRAND_MARK`, `NEXT_PUBLIC_BRAND_SLOGAN`, `NEXT_PUBLIC_BRAND_TAGLINE`, `NEXT_PUBLIC_BRAND_DESCRIPTION` and `NEXT_PUBLIC_SUPPORT_EMAIL`. The checked-in defaults are for local/demo coherence only; production preflight requires an explicit name, slogan and support address.

## Start here

```bash
npm ci
cp .env.example .env.local
npm run verify:migrations
npm run dev
```

The application can run with its mock driver for local product work. **Mock/structural verification is not proof of PostgreSQL RLS, triggers, constraints or money concurrency.** Before any paid production launch, apply the full forward-only migration chain to isolated QA and run the connected Playwright+Cucumber E2E/RLS suite there.

## QA database setup

The migration runner uses a direct/pooler PostgreSQL connection, not an `exec_sql` RPC:

```bash
export SUPABASE_DB_URL_QA='postgresql://...'
npm run migrate -- --env qa --dry-run
npm run migrate -- --env qa
```

The runtime/E2E/seed paths use the Supabase API URL and keys separately:

```bash
export SUPABASE_URL_QA='https://PROJECT.supabase.co'
export SUPABASE_SERVICE_ROLE_KEY_QA='...'
```

See [`docs/ENVIRONMENTS.md`](docs/ENVIRONMENTS.md) for the complete QA→production promotion flow.

## Release verification

```bash
npm run verify:contracts
npm run docs:verify
npm run verify:migrations
npm run release:check
```

`release:check` is intentionally fail-closed if the checked-in Next.js security baseline is below the repository's required patched version or if dependency-backed checks cannot complete. Do not bypass that gate to make a release look green.

The connected QA workflow lives in `.github/workflows/deploy-qa.yml`: release checks → QA migrations → Render QA deploy → health wait → Playwright+Cucumber E2E/RLS tests.

## Capacity evidence

```bash
npm run capacity:load
npm run capacity:verify
```

See [`docs/CAPACITY_CERTIFICATION.md`](docs/CAPACITY_CERTIFICATION.md). The project is designed for horizontal scaling, but no “millions” claim is valid until a named build/topology has measured p95/p99 throughput **and** passed seat/payment/refund invariants under load.

## Current truth and architecture

- [`docs/STATUS.md`](docs/STATUS.md) — measured repository status and remaining proof gaps.
- [`docs/NATIVE_V9_RELEASE.md`](docs/NATIVE_V9_RELEASE.md) — native/in-house-first profile.
- [`docs/PRODUCTION_PROFILES.md`](docs/PRODUCTION_PROFILES.md) — deployment profiles.
- [`docs/INSTITUTION_CONNECTORS.md`](docs/INSTITUTION_CONNECTORS.md) — institution integration boundary.
- [`docs/CAPACITY_CERTIFICATION.md`](docs/CAPACITY_CERTIFICATION.md) — load/correctness certification.

Razorpay remains the licensed external payment/settlement boundary when paid features are enabled. RealtimeKit carries managed live media when that provider profile is selected; large recording bytes upload directly to storage rather than traversing the Next.js application process.
