# Fixes applied on top of v22 — 25 Aug 2026

`npm run release:check` exits **0** on this tree: framework gate, typecheck,
lint, gherkin lint, migration verify, migration replay, docs verify, a11y
scan, 873 unit tests, all 15 contract verifiers, and a production
`next build` (109 routes, compiled in 103s).

Baseline before these fixes: **10 typecheck errors, 12 failing unit tests**,
and `release:check` failing at three separate stages.

## 1. Next.js upgraded — the P0 the gate was already refusing to ship

`next`, `@next/env` and `eslint-config-next` moved **together** from
`15.0.3` to `15.5.23` (newest in the 15.5 line; the gate demands ≥ 15.5.21).
Staying inside 15.5.x keeps React on 18.3.1 — 15.5.x accepts `react ^18.2.0`,
so there is no React 19 migration and no rendering-behaviour change.

### What actually blocked the previous attempt

`HARDENING_REPORT_2026-08-25.md` records that `npm ci` "terminated during
dependency resolution" and that the lockfile was therefore deliberately left
alone rather than hand-edited. That was the right call, and the cause is
specific:

```
npm error ERESOLVE could not resolve
npm error While resolving: next@15.5.23
npm error Found: @playwright/test@1.48.2
npm error peerOptional @playwright/test@"^1.51.1" from next@15.5.23
```

`next@15.5.x` requires `@playwright/test@^1.51.1`; the project pinned
`1.48.2`. Fixed by upgrading `@playwright/test` to `1.62.1`.

**Not** with `--force` or `--legacy-peer-deps`. Those accept a knowingly
broken tree, which is the same class of shortcut as the `npm ci || npm
install` fallback this project just removed from its Dockerfile. The
lockfile was regenerated cleanly with no peer overrides.

> Playwright's browser binaries are versioned separately — run
> `npm run e2e:install` before the Cucumber suites.

## 2. Two error codes returned silent 500s

`ASSESSMENT_NOT_PASSED` and `SESSION_ASSESSMENT_REQUIRED` are raised by
migration 141 and were absent from `CODE_STATUS`, so both surfaced as
500 INTERNAL_ERROR — precisely the drift `src/lib/api/codes.ts` exists to
prevent. Caught by `codes.test.ts` and `contract.test.ts`, not by review.

- `ASSESSMENT_NOT_PASSED` → **409**, matching `ATTEMPT_EXPIRED`. The request
  is well formed and no different input makes a failed attempt a pass.
- `SESSION_ASSESSMENT_REQUIRED` → **422**, matching
  `ASSESSMENT_QUESTION_REQUIRED`. The refusal is about how the template is
  configured, not about the caller's standing.

## 3. The commission engine had zero passing coverage

`commissionRules.test.ts` had two independent bugs, and their combination is
the reason it mattered: the product's **only revenue mechanism** was
completely untested while looking merely "red".

- `new MockStore()` **is empty** — no feature flags, no `platform_fee_rules`
  — so `enableCommission()` threw in `beforeEach` and all seven tests died
  before asserting anything. Now uses `seededStore()`, which already existed
  in this tree for exactly this purpose.
- `callRpc` **is async**; `quote()` read `.data` off the returned Promise.
  That was `undefined` at runtime and three of the ten type errors at
  compile time. Every call site now awaits.

Those seven tests now genuinely assert the 5%-under-₹500 boundary, the
20/10/5% series tiers, the 30% mentor-risk override, mentor-specific rule
priority, the per-mentor flag override, and that a caller-supplied fee is
ignored when creating an order.

## 4. A new commission rule no longer defaults to 5%

`CommissionRulesConsole.tsx` prefilled `feeBps: 500`, so an admin who filled
in the targeting fields and saved without touching the rate created a live 5%
rule they never chose. New rules now start at **no commission** — the rate is
the one field on that form that must be entered deliberately.

The `community.test.ts` guard was also refined: `fee_bps: 0` is the
*absence* of a rate (the resolver's "no session" / "commission disabled"
returns, and a fresh admin form), not a hardcoded rate. Only non-zero
literals are offenders now, so `fee_bps: 500` still fails exactly as before —
verified by mutation-testing the pattern against 500/1500/250/2000 (all
caught) and 0/00 (exempt).

## 5. A kill-switch test that crashed instead of testing the kill switch

`v22ExplicitIntentContinuity.test.ts` read `.available` straight off
`specific.data`, which is `null` on a refusal — so the test died with
`Cannot read properties of null` and proved nothing about the switch it was
named after.

The RPC was **correct**: with the flag off it returns `FEATURE_DISABLED`
rather than answering `available: false`, and both drivers agree — migration
142 line 262 raises the same exception. Refusing outright is the stronger
behaviour. The test now asserts the real contract, including that **no
payload is returned** — a leaked `availableUntil` or partner name would
survive an `available: false` check.

## 6. Type errors — root causes, not symptom suppression

| Site | Cause | Fix |
|---|---|---|
| `liveTrack.ts` (×3 callers) | Parameter typed `VerticalRecord[]`, the **database row** type, which carries `enabled`. The three callers pass verticals from the platform **config** payload, which has no `enabled` by design — a dormant track is *absent* from the payload, not present-and-flagged. The signature asked for a property that cannot exist. | New `TrackVertical = Pick<VerticalRecord, "key" \| "label" \| "category">` — only what the shelf reads. `Pick` keeps the category union tied to the row type so it cannot drift. |
| `sessions/[id]/page.tsx:71` | `session.mode === "in_person"`, but `SessionMode` is `"video" \| "audio" \| "text"` — every member online, and no in-person concept exists on `sessions` (not in the type, not in any migration; in-person work is the separate offline-consulting feature). Statically always false, so every class was advertised to search engines as online. | Branch removed. **Emitted output is unchanged** — it was already always online — so this is a zero-behaviour-change fix that deletes a conditional reading as if in-person were handled. |
| `mock/rpc.ts:14036` | Spreading into `{...c, revoked}` widened the element type to `{revoked: boolean}`, hiding `issued_at` from the comparator. | Sort before the map. Ordering unchanged, and `.filter()` already returns a fresh array so the live store rows are not reordered. |
| `api/mentor/availability/route.ts` | Zod `.nullish()` yields `string \| null \| undefined`; `setAvailability` declares `note: string \| null`. | Normalised **in the schema** (`.transform(v => v ?? null)`) per rule 8, rather than making every caller remember `?? null`. |

## 7. Verified, not changed

- **The 9 migration-verifier RLS warnings are intentional.** All eight new
  tables from migrations 140/142/143 (`campaign_waiting_*`,
  `partner_live_availability`, `partner_availability_queue`,
  `session_scratchpad*`, `session_action_items`) have RLS enabled with no
  policy, which is safe only if access is RPC-only. Confirmed: **zero**
  direct `.from()` reads in any repository. Same accepted pattern as the
  pre-existing `phone_signin_challenges` warning.

## Deliberately NOT done

- **No age or guardian-consent gate.** Raised as a possible DPDP exposure and
  explicitly ruled out by the product owner: there is to be no age
  restriction. Registration is untouched and `Class 12 / school` remains the
  first education stage. Recorded here as a product decision, not an
  oversight.
- **Platform commission still defaults to 0 bps** with `enablePlatformFee`
  off. That is a business decision, not a defect — migration 134 now provides
  the rule engine to change it without a deploy.
- **The seven flags with no `src/` reference** remain unwired; migration 133
  correctly stopped claiming they are connected. The live-session degradation
  controls (`enableLiveVideo/Audio/TextFallback/ProviderFallback`,
  `enableLowBandwidthMode`) are still unimplemented, so operators must not be
  told those switches do anything.

## The standing blocker, unchanged

**No migration has ever executed against real Postgres.** 143 migrations,
198 tables, 527 functions, 285 policies and 102 triggers are verified only
structurally and against a CSV mock that enforces no RLS, no triggers and no
check constraints.

A green `release:check` does not change this. Concrete evidence of the gap:
a `status = 'settled'` write was nearly shipped to a column whose check
constraint permits only four other values — green mock, guaranteed failure on
first real execution. Applying these migrations to a QA database
(`SUPABASE_DB_URL_QA`) remains the gating item for production.
