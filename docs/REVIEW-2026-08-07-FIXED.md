# MentorPool — Fixed Build Review

**Review date:** 7 August 2026  
**Reviewed tree:** `mentorpool-2026-08-07-fixed`  
**Basis:** source review, forward-only migration review, mock-driver parity review, static TypeScript/import audit, internal-route audit, and all dependency-free project gates available in the environment.

## Executive verdict

The code-addressable defects from the independent recheck have been corrected. The implementation and controlled-pilot rating is now **8.5/10**. The broader product-build rating is **8.2/10 — Strong Conditional GO**.

A 9/10 overall rating is not yet supportable because production proof still depends on systems that cannot be simulated honestly: QA PostgreSQL/RLS execution, Razorpay checkout and payout onboarding, credential-based live-provider runs, real Resend webhook delivery, backup/restore, browser E2E/accessibility, and paid-market behaviour.

| Dimension | Earlier | Fixed build | Assessment |
|---|---:|---:|---|
| Product / controlled-pilot implementation | 7.8 | **8.5** | The previously identified trust and workflow defects are closed in code |
| Functional trust and security | 7.1 | **8.4** | Live attendance, recording objects and support-message integrity now have database backstops |
| Feature flags / release controls | 8.6 | **8.9** | Connected-state drift is repaired and inert controls remain disabled |
| UI/UX, source-level | 7.8 | **8.2** | Mobile navigation, workflow copy, institutions route, recording and support operations are coherent |
| Lower-environment QA readiness | 7.6 | **8.7** | Test Lab, scrypt operator login, personas, mock parity and dry-run seams are strong |
| Business / market confidence | 7.4 | **7.4** | Code does not prove pool fill, payment conversion, attendance or repeat purchase |
| Production readiness | 5.0 | **5.2** | Architecture is safer, but real infrastructure proof remains missing |

## Corrections completed

### 1. Live-room evidence and provider integrity

Migration `047_live_room_integrity.sql` and the application route now enforce:

- Heartbeat, chat and live pulse are accepted only while a room is open.
- Cancelled, completed and otherwise terminal classes cannot open or reopen a room.
- Mentor ownership and session state are checked before an external provider call.
- A database lease serialises concurrent room creation.
- Ordinary reopen uses the stored provider and room reference.
- Failed finalisation performs best-effort provider cleanup, but only after re-reading the database to avoid deleting a room another request successfully bound.
- Provider security is represented by explicit facts; Jitsi and reusable 100ms role codes are not described as identity-bound or provider-expiring.
- The unsupported `zoom` value has been removed from the database/provider contract.

The live-room UI already uses fetch-and-refresh instead of navigating to raw JSON, and the learner waiting page polls and transitions automatically when the mentor opens the room.

### 2. Recording upload, access and cleanup

Migration `048_recording_upload_integrity.sql` and the recording UI now provide:

- A reservation row before upload.
- Exact binding to class, mentor, purpose, MIME type, expected byte count and storage path.
- Direct signed resumable upload rather than proxying a full recording through the Next.js process.
- The documented Supabase TUS endpoint shape, signed token header and six-MiB chunk contract pinned by a source-level test.
- A PostgreSQL maximum of 365 availability days, not merely an API validation rule.
- Optional VTT captions bound to the same class and mentor.
- Safe replacement of a recording.
- Explicit `abandoned`, `deleted` and `deferred` cleanup results.
- A mentor-facing upload/publish/replace/status interface.

Mentor access to their own recording status remains appropriate. The material risk was arbitrary object-path attachment; that is now closed by the reservation and publish RPC checks.

### 3. Support-message and email-delivery integrity

Migrations `049_support_email_integrity.sql` and `051_support_email_webhooks.sql` now ensure:

- No broad UPDATE policy exists on `support_messages`.
- Staff can change only delivery bookkeeping through narrow security-definer RPCs.
- The support message body, sender and timestamp remain immutable through the delivery path.
- `pending`, provider-`accepted`, mailbox-`delivered`, `failed` and `bounced` are distinct states.
- One attempt receives a stable Resend idempotency key derived from message ID and durable attempt number.
- Concurrent sends are serialised; stale pending attempts safely resume the same attempt number.
- Resend/Svix signatures are checked against the exact raw request body with a bounded timestamp tolerance.
- Provider webhook event IDs are de-duplicated.
- Older events cannot overwrite newer delivery facts.
- A webhook that arrives before the provider response is retained as unmatched and replayed when the provider message ID is subsequently bound.
- Real provider message IDs are unique across support messages.
- Delivery state is visible to administrators, including retry eligibility and failures.
- Production preflight requires both the email API key and webhook secret.

The mock RPC now mirrors the early-webhook replay behaviour, avoiding lower-environment/production drift.

### 4. Lower-environment operator login

The lower-environment credential flow now:

- Exists only with `DB_DRIVER=mock`.
- Uses an operator-set username and salted, memory-hard scrypt credential.
- Contains no literal requested password in application source.
- Requires one unambiguous internal administrator with the platform scope.
- Performs the password derivation even for unknown usernames to reduce account-oracle behaviour.
- Rate-limits by username and caller.
- Audits success, failure, rate limiting and privilege mismatch without storing a raw IP address.
- Is linked from the ordinary login screen for discoverability.

The included command generates the hash:

```bash
npm run test-login:hash -- 'your lower-environment password'
```

The resulting value is assigned to `TEST_LOGIN_PASSWORD_SCRYPT`; the seeded username remains `pkmuar756` through `TEST_LOGIN_USERNAME`.

### 5. Feature metadata and Test Lab parity

- Mock feature metadata is normalised at the source, fixing the 42-of-52 missing `is_connected` values rather than patching individual rows.
- Migration `050_feature_metadata_alignment.sql` makes real PostgreSQL agree that `enableSupportBot` is connected.
- Not-connected controls remain disabled.
- `enableSupportBot` gates both FAQ call sites.
- Pending mentor personas now receive a valid mentor-oriented active role and destination.
- Case-insensitive username uniqueness matches the production constraint.

### 6. UI, public routes and copy

- `/institutions` now exists, so the public homepage link is valid.
- The payment statement now describes the implemented reserve-and-refund model rather than claiming nobody pays before the learner floor.
- Static internal-route audit found **57 pages, 136 static internal references, and zero broken destinations**.
- The static accessibility scanner reports zero findings.
- Recording, support-delivery and lower-environment login states have operator-visible UI.

## Added regression protection

The tree now declares **451 test cases across 34 test files**. The newest tests cover:

- Open-room requirements for heartbeat/chat/pulse.
- Terminal-class refusal.
- Room-creation lease and stored-room reuse.
- Provider security facts.
- Recording path and upload-reservation binding.
- Supabase resumable-upload endpoint/header/chunk contract.
- Scrypt credential parsing and verification.
- Support-message immutability and narrow RPC exposure.
- Attempt serialisation and provider-ID uniqueness.
- Svix raw-body signature and timestamp validation.
- Webhook idempotency, stale ordering and early-webhook replay.
- Mock Test Lab role and username rules.

`tests/REGRESSION.md` now contains **290 registered rules**, including 18 new hardening rules for migrations 047–051.

## Independent checks completed

| Check | Result |
|---|---|
| Migration structural verification | **Passed:** 51 files, 109 tables, RLS on all 109, 0 errors, 1 intentional RPC-only warning |
| Static accessibility scan | **Passed:** 0 findings, 0 warnings |
| Gherkin lint | **Passed:** 0 errors across 27 feature files |
| Documentation verifier | **Passed:** 11/11 checks; scale values match the tree |
| TypeScript syntax/import audit | **Passed:** 390 TS/TSX files, 0 syntax diagnostics, 0 missing relative imports |
| Static internal-route audit | **Passed:** 0 broken static destinations |
| Development preflight | **Passed:** all mock/dry-run seams reported honestly |
| Production preflight | **Correctly failed:** 10 blockers and 4 warnings without real credentials/infrastructure |

### Verification limitation

A complete fresh `npm ci`, semantic TypeScript check, Next.js lint, Vitest run and production build could not be independently rerun in this environment because the package registry was unavailable and the archive did not include installed dependencies. The previous archive reported 434/434 passing before this completion pass; 17 additional tests now bring the declared total to 451. These new tests must run in the project CI before a release tag is cut.

This limitation is why the result is 8.5 for implementation rather than 9.

## Release decision

| Release level | Decision |
|---|---|
| Lower-environment demonstration | **GO** |
| Internal functional QA | **GO** |
| Controlled mock/free pilot | **GO**, with normal operational monitoring |
| Limited paid pilot | **Conditional GO only after QA Supabase and Razorpay test-mode proof** |
| Public real-money production | **NO-GO until external production gates pass** |

## Gates that code alone cannot close

1. Apply migrations 001–051 to a QA Supabase/PostgreSQL project.
2. Execute RLS, trigger and security-definer tests with real authenticated identities.
3. Complete and test Razorpay hosted checkout and mentor payout onboarding.
4. Run simultaneous mentor/learner browser journeys against each configured live provider.
5. Register and exercise the real Resend webhook; confirm delivered, bounced and failed transitions.
6. Run browser axe, keyboard, focus-order and screen-reader checks.
7. Validate backup and restore.
8. Validate concurrent invoice/payment/refund/webhook operations in QA.
9. Replace tax placeholders only after qualified professional confirmation.
10. Run paid demand pools and measure fill, conversion, attendance and repeat purchase.

## Final rating

**Overall product build: 8.2/10 — Strong Conditional GO**  
**Implementation / controlled-pilot readiness: 8.5/10**  
**Production readiness: 5.2/10**  
**Business / market confidence: 7.4/10**

The software rating has moved above 8 because all identified code-addressable integrity defects have been fixed and protected by forward migrations, mock parity and new tests. A 9/10 overall rating should be earned by real database, payment, provider and market evidence rather than assigned from source breadth.
