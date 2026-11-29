# Vendor boundaries and cost model

> ### ⚠️ Corrected 6 Sep 2026 — hosting is **Render**, not Vercel
>
> There is **no Vercel dependency** installed. (A `vercel.json` was added on
> 3 Oct 2026 as an **inert placeholder** with no crons, so a future move is
> prepared. It changes nothing while Render is the host. See
> `docs/HOSTING_SWITCH.md`.) `render.yaml` and `Dockerfile` are present, and
> `ENVIRONMENTS.md` / `CLAUDE.md` describe the real pipeline: `develop` → QA,
> `main` → prod, through `RENDER_DEPLOY_HOOK_QA` / `_PROD`.
>
> **This affects the numbers below, not just the name.** The cost model here
> rests on *"sub-daily Vercel cron"*, and Render's cron behaves differently —
> so the invocation assumptions in this document have not been re-derived for
> the platform actually in use. Time-based work in this project runs from
> `POST /api/cron/campaign-sweep` with a bearer secret, which is
> platform-agnostic and safe to call as often as you like; the figures below
> should be recomputed against Render's scheduler before anyone relies on
> them for budgeting.
>
> `wrangler.jsonc` also exists but cannot be deployed — there is no
> wrangler/opennext package installed. Treat Cloudflare references as
> historical.

## Core commercial providers

MentorPool can operate with three main external platforms:

1. **Render** — hosting, TLS and cron invocation (was written as Vercel; see the correction above).
2. **Supabase** — Postgres, Auth and private Storage.
3. **Razorpay** — payment collection, refund execution and Route settlement.

The application remains the source of truth for learning, pricing, seat entitlement, refund eligibility, invoices, attendance, credentials, certificates and support.

## What is native

- discovery, pools, classes and cohorts
- learning materials and cohort spaces
- live-room state, chat, pulse and attendance
- recordings, resume position and subtitle selection
- progress, certificates, learning passport and achievements
- career/advisory workflow
- learner credential wallet and external evidence links
- support and first-party analytics
- institution connector/outbox
- feature flags, audit and admin operations

## What the three providers do

| Provider | Responsibility | Must not become source of truth for |
|---|---|---|
| Vercel | serve the application and invoke scheduled routes | class/payment/credential state |
| Supabase | persist/enforce data, authenticate users, store private objects | business policy outside SQL/RPCs |
| Razorpay | authenticate/collect/refund/settle money | seat ownership or refund entitlement |

## Additional operational dependencies

They may not require another paid SaaS subscription, but production still needs:

- registered domain and DNS
- SMTP for passwordless authentication email
- retained logs and alerting
- backup/restore procedure
- a video topology if live video is required

A self-hosted Jitsi deployment is possible but is still infrastructure with compute/bandwidth cost.

## Optional DigiLocker dependency

Learners can use self-declared, linked, reviewed and Learning-Partner-endorsed credentials without DigiLocker API access.

Official provider verification requires MentorPool to be approved as a DigiLocker Requester through API Setu. When enabled, this becomes an optional fourth integration. Until then, a submitted DigiLocker document reference may be reviewed by an administrator but is labelled `reviewed reference`, not `DigiLocker API verified`.

## Cost reality

A lower-environment/demo can use free tiers plus a domain and may be close to ₹0–₹500 per month.

A responsible public commercial production setup is not realistically under ₹500/month because:

- sub-daily Vercel cron is required by the 15-minute outcome/refund sweep;
- production Supabase needs non-pausing service and automatic backups;
- Razorpay charges per successful transaction;
- a domain and possible SMTP/video/logging usage remain.

Keep a spend cap, budget alerts and usage alerts on every provider. Do not weaken refund scheduling, backup or security controls only to hit an arbitrary ₹500 target.
