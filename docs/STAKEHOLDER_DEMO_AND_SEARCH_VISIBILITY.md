# Stakeholder demo and public search visibility

## Purpose

MentorPool has two separate concerns that must never be conflated:

1. the real production application, which uses production identity/data and must never expose synthetic identities; and
2. a stakeholder showcase, which intentionally contains seeded personas and synthetic lifecycle data.

V14 keeps those concerns in separate Cloudflare deployments. The production application provides a feature-flagged `/demo` launcher. The launcher creates a short-lived signed token and sends the visitor to an isolated demo Worker running `DB_DRIVER=mock` and `NEXT_PUBLIC_APP_ENV=qa`.

The demo Worker is not a hidden production back door. It cannot be reached without a valid signed token, is protected by middleware, and returns `noindex, nofollow, noarchive` to crawlers.

## Topology

```text
production.example.com
  production Supabase / production Razorpay
  /demo  -- enableStakeholderDemo --> signed token
                                      |
                                      v
                         demo.example.com/demo-access
                         isolated Worker
                         APP_ENV=qa
                         DB_DRIVER=mock
                         synthetic personas only
```

The same `STAKEHOLDER_DEMO_SIGNING_SECRET` must be configured on both deployments. Do not store it in source control.

## Configure the demo deployment

```bash
cp .env.demo.cloudflare.example .env.demo.cloudflare.local
```

Set at minimum:

```dotenv
NEXT_PUBLIC_APP_URL=https://demo.example.com
STAKEHOLDER_DEMO_SIGNING_SECRET=<32+ random characters>
CLOUDFLARE_API_TOKEN=...
CLOUDFLARE_ACCOUNT_ID=...
CLOUDFLARE_DEMO_WORKER_NAME=mentorpool-demo
```

Generate a signing secret with the existing secret generator or an operating-system cryptographic random generator. Production and demo must receive the same value through their secret stores.

Build the isolated showcase:

```bash
`demo:build` — never built (see `npm run docs:verify`)
```

Deploy it:

```bash
`demo:deploy` — never built (see `npm run docs:verify`)
```

## Configure the production launcher

In the production Cloudflare environment configure:

```dotenv
NEXT_PUBLIC_DEMO_BASE_URL=https://demo.example.com
STAKEHOLDER_DEMO_SIGNING_SECRET=<same secret as demo worker>
```

The feature remains OFF after migration. A platform administrator enables `enableStakeholderDemo` in `/admin/flags` only when a showcase is needed. Because a stakeholder is normally signed out, the anonymous audience must also be enabled for the launcher to be usable before authentication.

Open:

```text
https://production.example.com/demo
```

Select **Open stakeholder demo**. The visitor is sent to the isolated demo deployment and then to the normal login screen containing the synthetic personas.

To stop issuing new demo sessions, turn `enableStakeholderDemo` OFF. Existing access cookies expire after at most 15 minutes. If an already-issued session must be invalidated immediately, rotate `STAKEHOLDER_DEMO_SIGNING_SECRET` on both deployments.

## Data safety

The demo deployment intentionally uses the CSV/mock driver. It must never be configured with production Supabase or Razorpay credentials. Its example configuration keeps payments, OTP and outbound notifications in dry-run mode.

No test-persona link is rendered on the normal production login page. Synthetic identities are visible only after the isolated demo access gate succeeds.

## Search visibility architecture

MentorPool now provides:

- dynamic `robots.txt`;
- dynamic `sitemap.xml`;
- canonical metadata for the homepage, public sessions and public Learning Partner pages;
- `Organization` and `WebSite` JSON-LD at the site layer;
- `Event` JSON-LD on public session pages;
- `Person` JSON-LD on public Learning Partner pages;
- Open Graph/Twitter metadata and a first-party generated social preview image;
- a brand-aware dynamic web manifest;
- noindex on internal search-result URLs to avoid filter/query crawl traps;
- `X-Robots-Tag: noindex` on authentication, admin, settings, orders and other private application surfaces;
- a complete crawler block on the isolated stakeholder demo.

Structured data describes information visible on the corresponding page. Do not add fabricated ratings, attendance, prices, credentials or reviews solely to obtain rich results.

## AI-search crawler policy

Search inclusion and model-training access are separate choices.

The default production policy allows:

```text
OAI-SearchBot
Claude-SearchBot
Googlebot (through the normal '*' rule)
```

Training crawlers default to disallowed:

```text
GPTBot
ClaudeBot
```

To deliberately permit model-training crawling, set:

```dotenv
AI_TRAINING_CRAWLERS_ALLOWED=true
```

Do not enable it because somebody claims it improves ranking; make it as a data-governance decision.

## What actually improves Google/AI visibility

Treat so-called GEO/AEO as an extension of good public-web publishing, not a shortcut. Priorities are:

1. Fast, indexable public pages with useful text visible without signing in.
2. A clear entity: one stable brand name, organization description, contact/about/trust pages and consistent public profiles.
3. Original information: real class outcomes, transparent instructor credentials, public answered pre-join questions, anonymized aggregate learning-demand reports and genuine case studies.
4. Descriptive titles and headings written for humans.
5. Canonical URLs and a clean sitemap.
6. Valid structured data that matches visible content.
7. Earned citations/backlinks from colleges, employers, trainers, professional communities and legitimate media.
8. Genuine reviews. Never manufacture Reddit/Quora posts, fake testimonials or paid undisclosed endorsements.
9. Search Console/Bing Webmaster monitoring after the real domain is live.
10. Core Web Vitals and real-device monitoring. Realtime media clients remain route-scoped and do not load on the public landing page.

Neither schema markup nor allowing a crawler guarantees a high ranking. Search engines and answer engines decide what is relevant and authoritative for each query.

## Brand/domain decision

The application remains environment-brandable through `NEXT_PUBLIC_BRAND_NAME`, `NEXT_PUBLIC_BRAND_SHORT_NAME` and the central `brand` configuration. Do not hard-code a replacement name until domain and trademark clearance have been performed.

`MentorPool` is useful as an internal working name, but it is not highly ownable: existing public services already use Mentor Pool / Mentors Pool. The product has also expanded beyond classic mentoring into pooled learning, workshops, consulting, research participation and webinars. A final consumer name should therefore be broader than `mentor` and more distinctive than generic `skill + noun` or `learn + noun` combinations.

Before a public rename:

1. shortlist 5–10 coined names;
2. check `.com` and `.in` plus confusingly similar domains;
3. search Indian and target-market trademark registries;
4. search app stores, LinkedIn, YouTube and major social handles;
5. pronounce the name with Indian and international users;
6. reject spellings that must be explained verbally;
7. choose one canonical domain and redirect every alternative to it.

Once cleared, changing the brand does not require a product fork: set the production brand environment variables, update owned logos/assets, and redeploy.

## Release checks

```bash
npm run verify:demo-seo
npm run verify:migrations
npm run verify:flags
npm run verify:v13
`verify:ts-static` — never built (see `npm run docs:verify`)
npm run a11y:scan
npm run docs:verify
```

The dependency-backed release gate must additionally execute typecheck, lint, unit tests and the production build in connected CI.
