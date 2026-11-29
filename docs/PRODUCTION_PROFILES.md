# Production profiles

MentorPool ships one application and two supported deployment topologies. The
business rules, database schema, feature flags and APIs are identical in both.

> ### Which one is real, as of 6 Sep 2026
>
> **The native profile, on Render.** `render.yaml` and `Dockerfile` are both
> present and Render deploys containers, so "containerised Next.js behind TLS"
> below describes the actual target — this document was the only one of the
> four hosting docs that was not contradicted by the repository.
>
> For completeness, the other three were: `VENDOR_BOUNDARIES.md` said Vercel
> (no `vercel.json`, no Vercel dependency), `V12_MEDIA_ARCHITECTURE.md` said
> Cloudflare Workers (`wrangler.jsonc` exists but no wrangler/opennext package
> is installed, so it cannot be deployed), and `AI_HANDOVER.md` offered both.
> All three now carry corrections. `ENVIRONMENTS.md` and `CLAUDE.md` were
> right all along: `develop` → QA, `main` → prod, via
> `RENDER_DEPLOY_HOOK_QA` / `_PROD`.

## Native profile

`DEPLOYMENT_PROFILE=native` is the in-house-first topology.

| Capability | Native production implementation |
|---|---|
| Application | Containerised Next.js deployment behind TLS |
| Database, auth and object storage | Supabase-compatible Postgres/Auth/Storage operated by the platform team; all buckets private |
| Live video | Jitsi on the operator-selected `JITSI_HOST` |
| Chat, pulse, attendance, questions, progress, support | MentorPool application and Postgres |
| Product analytics | First-party `product_events` ledger and admin dashboard |
| Notifications | In-app notifications are authoritative; SMTP/SMS are optional delivery channels |
| Payments and marketplace settlement | Razorpay, enabled only after test-mode and production onboarding |
| External LMS | Optional signed-webhook/CSV connector; failures queue and never block the class or checkout |

"Native" does not mean no infrastructure. Compute, DNS, TLS, backups, an SMTP
relay for email sign-in, and a scheduler still need to be operated. It means
there is no required commercial SaaS in the core learning path besides the
licensed payment provider when payments are enabled.

## Managed profile

`DEPLOYMENT_PROFILE=managed` uses the same seams with managed Supabase, hosted
video, communication and analytics providers where desired.

## Production configuration

Start from `.env.production.native.example` or the managed equivalent, then:

1. Apply every migration to QA first and run RLS/trigger tests.
2. Create private storage buckets.
3. configure `/auth/callback`, TLS and the public application URL.
4. Set a cron secret and schedule the sweep and integration-dispatch routes.
5. Configure the live provider and validate reconnect/join behaviour.
6. Configure Razorpay test mode, webhooks, refunds and Route onboarding.
7. Run `npm run preflight -- --env production` before promotion.

Runtime feature flags remain OFF or audience-targeted until an administrator
activates them. No production-only application fork is required.
