# Feature-flag coverage and invariants

## One release-control model

Every connected optional capability supports:

1. **Master/global** emergency switch.
2. **Learner audience** state: follow master, force on or force off.
3. **Learning Partner audience** state: follow master, force on or force off.
4. **Anonymous audience** state where a signed-out surface exists.
5. **Per-user override**: Force ON/OFF/clear after identity is known, resolved from ID, username or email.

Master OFF always wins. Background work evaluates the recipient through `feature_flag_for_user`, not the cron/service actor.

An anonymous visitor has no stable user ID before authentication. Anonymous audience settings apply there; named-user overrides apply after identity resolution.

## Runtime-truth gate

Run:

```bash
npm run verify:flags
```

The verifier parses every mock-seeded flag and production TypeScript/TSX source. It fails when an operator-visible row is marked connected but no runtime path evaluates its key. CI, the ordinary production release and the Cloudflare budget release all run this gate.

Migration 088 preserves historical keys and audit history but marks metadata-only core invariants or incomplete slices non-toggleable. This is safer than presenting a switch that does nothing.

## Connected V12 controls

- Any-email, Google, Microsoft/Outlook and phone OTP login.
- Email and WhatsApp notification delivery.
- FormSubmit anonymous general-contact fallback.
- Cloudflare RealtimeKit provider, video, audio, private text fallback, provider fallback and low-bandwidth mode.
- Learning Partner local-demand radar.

`enableR2MediaStorage` remains planned and not connected.

## Connected V16 controls

- Install hub, first-party QR sharing, referral deep links and native-store links.
- Adaptive onboarding and editable learner focus.
- Personalized learner and Learning Partner homes.
- Opt-in Learning Partner discovery of coarse, same-field learner demand and relevant session invitations.
- Profile match-score display and trust-weighted partner ordering after strict relevance.
- Source-attributed seasonal spotlights and optional countdowns.

V16 does not add a blanket signup-discount flag, an in-product QR scanner, a Firebase/Branch runtime dependency, or per-exam hard-coded feature switches. Referral qualification remains attendance-backed, phone cameras handle scanning, native app links use the platform domain, and seasonal events are audited data rows under one capability flag.

## Invariants that must never be feature-gated away

Do not place these behind a user-facing off switch:

- RLS and default deny;
- append-only audit/payment-event history;
- webhook signature verification and idempotency;
- mandatory full refund for non-delivery;
- integer-paise arithmetic;
- blocks, safety rules and rate limits;
- credential honesty labels;
- legal/tax guardrails;
- the hard metered-media ceiling.

A surrounding workflow may be disabled, but enabling it must never disable the rule that makes it safe.

## Adding a feature

A feature is not connected until it has:

1. Forward-only migration metadata: label, category, description, risk, lifecycle, audience defaults, guardrail and connection state.
2. Mock seed parity.
3. Server-side evaluation at every action boundary.
4. UI explanation when disabled.
5. Audience and per-user tests where meaningful.
6. Mandatory audited reason for operator changes.
7. Gherkin/regression coverage.
8. A source-contract assertion and a passing `verify:flags` result.

Database/API/UI must ship as one vertical slice. A table or admin switch alone is not a feature.

## ⚠️ Writing the INSERT: `values (false, 'all')` creates an ENABLED flag

`enabled` is **not an input.** `sync_flag_rollout` (migration 125) is
`before insert **or update**` and ends every branch with:

```sql
new.enabled := (new.rollout = 'all');
```

So the `false` you write is discarded before the row is stored.

| Intent | Write |
|---|---|
| off, and killable | `rollout = 'none'` |
| on for everyone | `rollout = 'all'` |
| on only for named people | `rollout = 'listed'` + `admin_set_flag_user_overrides(...)` |

- **Never set `enabled` directly.** At best a no-op; at worst it reads as
  deliberate and misleads the next person.
- **Set the three audience columns explicitly** if the flag should not reach
  everyone the moment the master goes on. `null` inherits the master.
- **Leave `is_connected = false` until a runtime reader exists.**
  `npm run verify:flags` fails the build on a flag that claims one it lacks,
  and it is right to.
- Migration 178 adds `feature_flags_enabled_matches_rollout`, so an
  inconsistent pair now fails at write time rather than applying and lying.

**This has already cost a live flag.** Migration 177 shipped
`enableRuntimeBranding` **ON** with `values (false, 'all')`, while its own
comment and the change report both said it was off. Nothing looked wrong,
because the table it gates seeds empty — an enabled flag over zero rows
renders the compiled brand perfectly. It was found by reading `/api/config`
over HTTP, not by reading the migration.

**A related trap in the seed data.** `mock-data/feature_flags.csv` omitted
`rollout` on 96 of 170 rows, and the column is `not null default 'all'` — the
**most permissive** value. Those flags still resolved off (the resolver falls
through to `enabled`), so nothing leaked, but the documented kill switch was
unreachable for 52 of them. `src/lib/config/flagSeedConsistency.test.ts` now
fails if any row omits `rollout`.

**`anonymous_enabled = true` under `rollout = 'none'` is NOT a defect.** It is
pre-staging — "not launched yet, public the moment it is" — and six rows use
it legitimately. What makes it safe is that any rollout other than `'all'`
resolves off for every audience, which that same test asserts.
