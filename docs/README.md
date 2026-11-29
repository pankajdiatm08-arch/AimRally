# Documentation

Everything decided so far, so no decision has to be re-derived. `CLAUDE.md` in the repo root is the short index Claude Code loads automatically; this folder holds the detail.

---

## Read first

| File | What's in it |
|---|---|
| **[PLAYBOOKS.html](PLAYBOOKS.html)** | Role-by-role handoff for sixteen audiences — learner, mentor, both, college, coordinator, admin, support, production support, developer, QA, DevOps, DBA, data analyst, product owner, and the two kinds of newcomer. Each one: the first thing to do, the trap that will catch you, and where the real answer lives. **Open it in a browser.** |
| **[architecture.md](architecture.md)** | ADRs 001–012: modular monolith, stack choices, why Razorpay Route is an *architecture* decision, feature-flag design, testing strategy, hosting, cost. |
| **[architecture-round2.md](architecture-round2.md)** | Supabase vs Neon with the portability seams, session-delivery design (BYO video, platform-owned chat), external approval lead times, and the story dependency map. |
| **[portability-identity-timezones.md](portability-identity-timezones.md)** | Full-stack vendor lock-in ratings, the domain + Cloudflare routing decision, multi-role identity model, timezone rules. |
| **[ENVIRONMENTS.md](ENVIRONMENTS.md)** | QA and production setup, promotion flow, secrets, safety guards, cost. |

## Building

| File | What's in it |
|---|---|
| **[backlog.md](backlog.md)** | 15 epics, 68 vertically-sliced stories, milestones, definition of done, critical path. |
| **[sprint1-spec.md](sprint1-spec.md)** | Sprint 1 in full: schema, API contracts, UI components, Gherkin. |
| **[gap-analysis.md](gap-analysis.md)** | The 25 features that were missing from the first spec pass, tiered by whether they block launch. |

## Acceptance criteria — 224 Gherkin scenarios

These are the specification *and* the intended test suite. Written to run under cucumber-js + Playwright.

| File | Covers |
|---|---|
| [01-core.md](acceptance-criteria/01-core.md) | Profiles, verification, hyper-profile, search, campaigns, session modes, verticals, escrow |
| [02-feed.md](acceptance-criteria/02-feed.md) | Landing page, feed signals, mentor demand feed, ranking guardrails |
| [03-search-campaigns.md](acceptance-criteria/03-search-campaigns.md) | Search fallback, learner-created demand campaigns |
| [04-peer-invite.md](acceptance-criteria/04-peer-invite.md) | Peer-invite pooling and unified discovery — **the moat** |
| [05-pricing-dropout.md](acceptance-criteria/05-pricing-dropout.md) | Fixed per-head pricing, volume tiers, drop-out policy, non-delivery refunds |
| [06-milestone-payouts.md](acceptance-criteria/06-milestone-payouts.md) | Staged mentor payouts, disputes, payout mechanics |
| [07-gap-closure.md](acceptance-criteria/07-gap-closure.md) | Scheduling, notifications, attendance, KYC, free sessions, invoicing, safety, data rights |

## Compliance — read before touching money

**[compliance.md](compliance.md)** — the RBI payment-aggregator position (why funds must never land in your account), the PPI/wallet finding (the draft direction removes the closed-loop exemption for marketplaces — verify its current status), plus the open items: GST, TDS, DPDP, entity structure, and **your own employment contract**.

## Research — why the product is shaped this way

| File | Finding |
|---|---|
| [demand-signals.md](research/demand-signals.md) | Real signals from reviews, regulator actions and forums, with a feature-by-feature evidence rating. **The most decision-relevant document here.** |
| [competitor-scan.md](research/competitor-scan.md) | ~24 platforms across five categories |
| [platform-comparison.md](research/platform-comparison.md) | 30-platform table with disclosed financials |
| [strategic-insights.md](research/strategic-insights.md) | BPSC demand maths, the result-day timing window, edtech failure post-mortems |
| [positioning-pricing.md](research/positioning-pricing.md) | The empty-box positioning and price-tier comparison |

## Design

- **[design/m1-mock-screens.html](design/m1-mock-screens.html)** — ten clickable mock screens for the M1 critical path. Open in a browser.
- **[design/brand-reference.html](design/brand-reference.html)** — earlier visual direction, kept for reference.

---

## Three things to know before changing anything

**The moat is peer-invite demand aggregation, not the booking page.** Research on the incumbent found that most mentors there earn nothing unless they already have an audience. Your model inverts that: learners assemble the group, then recruit a mentor. Judge every feature by whether it supports that.

**Verification is the strongest-evidenced feature.** India's exam-prep market has a prosecuted credibility crisis — regulators have fined institutes for fake topper claims and for using candidates' photos without consent. "Verified, and the mentor consented" sells into an open wound.

**Notifications are moat infrastructure, not a supporting feature.** The invite mechanic is entirely notification-dependent. Build them before the pooling stories, not after.
