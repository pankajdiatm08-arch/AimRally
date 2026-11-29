# MentorPool Business, Live Track, Commission and UI Hardening

Date: 2026-08-25 (Asia/Kolkata)
Baseline: hardened MentorPool working tree before this business/UI round
Scope note: DPDP, child/guardian and 18+ onboarding work was explicitly excluded by product direction and is not part of this change set.

## Release conclusion

The requested business/UI behaviors are implemented and protected by source-level release contracts. This tree is **not yet production-certified** because the dependency-backed build/browser suite cannot execute in this sandbox and no QA Supabase/Postgres credentials are available. The repository intentionally remains fail-closed on its known-vulnerable Next.js 15.0.3 pin.

## 1. Configurable platform commission

### Server-authoritative rule engine

Migration `134_configurable_commission_rules.sql` adds effective-dated, priority-ordered commission rules. The first matching active rule wins, with the existing effective-dated global/vertical rate table as the final fallback.

Seeded examples requested by product:

- Mentor has at least one prior mentor-caused cancellation or protected mentor no-show: **30%** (priority 400).
- Series with 4+ occurrences: first class **20%** (priority 320), second **10%** (310), third and later **5%** (300).
- Advertised per-seat session price strictly below **Rs 500**: **5%** (priority 200). Rs 500 exactly does not match.

Amount-window rules use the advertised session seat price, not a temporary late-join residual or a multi-seat basket. The selected percentage is still applied to the amount actually charged.

### Configurability

Finance operators can add, replace/effective-date, disable or retire rules from `/admin/commission`. Conditions can target:

- any session (global rule by leaving targets blank),
- a specific mentor user ID,
- a specific session,
- a vertical/track,
- min/max session price,
- recurring-series position and series size,
- prior mentor cancellation/no-show count and optional lookback.

Priority is configurable. The DB caps commission at 30%.

### Global and named-user controls

The existing `enablePlatformFee` feature flag remains the master/rollout control. Existing global, audience/listed and named-user overrides are reused; commission user targeting resolves against the mentor receiving the payout. A mentor-targeted pricing rule can additionally set a mentor-specific rate.

The platform-fee feature remains safe-off by default in the existing seed. Rules can therefore be staged and reviewed before enabling commission globally or for selected mentors.

### Money-path security hardening

Previously, payment RPCs accepted a caller-selected `p_platform_fee_bps`. The new final definitions ignore that caller value and resolve commission inside Postgres. `create_payment_order` and `create_seat_order` therefore cannot be undercut by a browser asking for zero commission.

The internal rule resolver is not executable by browser roles. Party-readable `payment_orders` snapshot the applied basis points and immutable internal rule ID, but intentionally do **not** expose private rule names/reasons such as a mentor risk incident. Finance can resolve the rule ID through the finance-only rule table and audit log.

The payer/payment-link path remains safe because it delegates to the final server-authoritative `create_seat_order` definition.

## 2. Live screen sharing

Migration `135_live_screen_share_control.sql` adds `enableLiveScreenShare` as a connected, safe-off delivery flag.

Both interactive roles are supported:

- mentor/host can receive a share-capable host preset,
- learner/interactive guest can receive a share-capable guest preset.

Enforcement is at the provider permission/preset layer, not merely by hiding a button. Webinar audience members remain receive-only regardless of the screen-share flag. Audio-only and text-only modes also cannot receive screen-share permission.

RealtimeKit configuration supports separate baseline no-share presets and optional share-capable host/guest presets. If the flag is enabled but a required share preset is missing, MentorPool fails that capability closed and issues the ordinary no-share preset rather than breaking the class or granting unintended media rights. Reconnect updates the participant preset before refreshing the token, so changed feature/user targeting is enforced on reconnect.

Production preflight can make the share presets mandatory with `LIVE_SCREEN_SHARE_REQUIRED=true`.

## 3. Personalized Live Track

`src/lib/discovery/liveTrack.ts` and `LiveTrackShelf.tsx` implement a finite, explainable live-session shelf.

Signed-in learner ordering is deliberately lexicographic:

1. current field/domain,
2. explicit interests,
3. past learning engagement,
4. approaching scheduled date,
5. mentor trust/track record,
6. learner popularity.

Relevant supply is exhausted before strong other-domain supply fills the shelf. This prevents a famous/popular unrelated class from displacing a materially more relevant class.

Anonymous landing behavior first diversifies across broad vertical categories, then fills remaining slots from strong upcoming/popular supply.

The shelf is horizontally scrollable with snap behavior, has its own local filter/search box, and uses full-card links. Signed-in users go directly to the class. Anonymous visitors go to `/login?next=/sessions/<id>` so login returns them to the exact class they clicked.

A first implementation would have enriched mentors one-by-one. Migration `136_live_track_mentor_signal_batch.sql` replaces that N+1 behavior with one narrow public batch RPC for the mentor trust signals required by ranking.

Live Track is wired into:

- public landing,
- Discover,
- personalized learner home.

## 4. Search vs Discover

The two surfaces are intentionally different rather than duplicates:

- **Discover**: browse current supply and personalized Live Track; its text box is explicitly a local `Filter this page` control.
- **Search**: explicit whole-network query across supported entity types, filters and explainable recommendations.

Discover includes an explicit `Search the whole network` path to Search.

## 5. Visual system and clickability

The high-traffic marketplace surfaces now use the existing semantic theme (`primary`, `accent`, `card`, `muted`, `border`, semantic success/destructive states) instead of accumulating feature-specific indigo/sky/slate palettes.

The result is consistent rather than literally one color:

- one primary action/accent language,
- neutral surfaces,
- semantic status colors,
- coherent light/dark behavior,
- shared card elevation/hover/focus behavior,
- primary-token loading spinner,
- whole-card click targets with explicit `Open` affordances.

Session, pool, series, Live Track and search result cards have obvious interactive states. Search cards preserve a separate Share control without creating invalid nested links.

## 6. Governance added

`verify:v17-business-ui` is wired into `verify:contracts`, which CI already executes. It checks durable behavior markers rather than user-facing copy.

Latest result: **38/38 V17 business/UI contracts passed.**

The contracts cover commission precedence/configurability/security, screen-share provider enforcement/fallback/preflight, Live Track ranking/diversification/N+1 protection/navigation, Search-vs-Discover separation, interactive-card behavior and spinner/shelf styling.

## 7. Verification actually executed in this sandbox

Passed:

- Global TypeScript parser: **716 TS/TSX files, 0 syntax errors**.
- Migration structural verification: **136 migrations, 188 tables, 495 function definitions, RLS on 188, policies on 187, 0 errors, 1 intentional RPC-only warning**.
- Ordered migration replay simulator: **188 tables, 286 policies, 102 triggers, 0 errors**. This simulator explicitly does not execute PostgreSQL function bodies/RLS/triggers/constraints.
- `docs:verify`: **11/11**.
- static accessibility scan: **0 findings** (not a browser/axe substitute).
- Gherkin lint: **42 feature files, 0 errors**.
- V15: **31/31**.
- V16: **28/28**.
- V17 business/UI: **38/38**.
- feature-flag truth check: all operator-visible connected flags have production source references.
- demo/SEO: **35/35**.
- complete `verify:contracts` chain: **exit 0**.

The combined static verification log is retained at `/mnt/data/mentorpool_final_static_verification.log`.

## 8. Verification that is still blocked, not claimed as passed

### Framework security

`verify:framework` intentionally fails because the checked-in dependency graph is still Next.js **15.0.3**, below the current 15.x maintenance security baseline used by the gate (**15.5.21** as of 2026-08-25). The lockfile was not hand-edited.

### Dependency-backed tests/build

The local dependency tree is incomplete:

- `typecheck` cannot load multiple type-definition packages,
- `vitest` binary is absent,
- `next` binary is absent,
- Playwright/Cucumber binaries are absent.

One `npm ci --ignore-scripts --prefer-offline --no-audit --no-fund` restore attempt was made and timed out. It was not retried in a loop.

Therefore the newly added Vitest commission/provider regression cases exist but have **not** been executed here, and no browser/API runtime result is being claimed.

### Real QA Postgres/RLS/E2E

The sandbox has none of the required QA runtime credentials (`SUPABASE_DB_URL_QA`, Supabase URL/anon/service-role values, `E2E_BASE_URL`). Consequently the 136 migrations have not been applied to real QA PostgreSQL from this environment, and real RLS/trigger/check-constraint/concurrency behavior remains a release gate.

The repository's native browser suite is Playwright + Cucumber, not Cypress. Cypress was not added as an unexecuted duplicate harness. The QA workflow from the prior hardening pass is already wired to run the native smoke + forged-role suite against deployed QA once credentials and dependencies are present.

## 9. Remaining production gates

1. Regenerate dependencies/lockfile with a currently patched supported Next.js line and rerun framework gate, typecheck, lint, unit tests and production build. Next.js has also announced an August 26 security release; use the latest patched Maintenance/Active LTS version available at the actual production cut.
2. Apply all 136 migrations to real QA Postgres and run the real RLS/constraint/trigger/concurrency test tier.
3. Configure RealtimeKit share-capable host/guest presets before enabling `enableLiveScreenShare` for production users; optionally require them in preflight.
4. Review commission rules in finance admin and deliberately enable `enablePlatformFee` globally/listed/named-user only when commercial rollout is approved.
5. Run the deployed QA Playwright/Cucumber/API/payment flows and browser accessibility pass before public paid production.

Until those gates are completed, the correct status is **source/business hardening complete; production release remains fail-closed, not certified**.
