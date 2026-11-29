# Capacity certification — evidence before claims

The application is designed to scale horizontally, but **no fixed “millions” claim is valid until a named build and infrastructure profile are load-tested**. Capacity is a property of code + database + provider quotas + connection pools + topology, not source code alone.

## Safety

Run against an isolated QA project. The harness refuses `CAPACITY_TARGET=production` unless an explicit break-glass acknowledgement is supplied. Booking/refund/webhook/recording scenarios mutate state. Set `CAPACITY_EXPECT_HOST=qa.example.com` in serious runs so a mistyped URL cannot silently hit the wrong host.

## Scenarios

`npm run capacity:load` invokes a dependency-free HTTP driver. Set `CAPACITY_SCENARIO` to:

- `public` — homepage/discover/search read pressure.
- `enrol` — many distinct learner cookies contend for one limited-capacity class. Requires `CAPACITY_ACTORS_FILE`, a JSON array of Cookie headers. `SESSION_FULL` is an **expected business rejection**, not a server error.
- `checkout` — repeated checkout for one learner/session, validating idempotent duplicate clicks and the effective rate-limit envelope.
- `webhook` — replay the exact same signed Razorpay event body at concurrency. Requires a retained QA webhook body and secret.
- `refund` — concurrent refund requests against one QA order. A state conflict after the refundable balance is consumed is reported separately from a 5xx failure.
- `live` — concurrent live-ticket refresh for a participant.
- `recording` — concurrent mentor requests for direct-to-storage recording upload grants. This tests the application/storage control plane, **not media-byte throughput**; large bytes travel directly to Supabase Storage/TUS and need their own provider bandwidth test.

The driver reports p50/p95/p99, throughput, HTTP statuses, API error codes, successful 2xx responses, expected business rejections and unexpected failures. Thresholds are configured by `CAPACITY_MAX_P95_MS`, `CAPACITY_MAX_ERROR_RATE`, `CAPACITY_ACCEPT_STATUS` and `CAPACITY_EXPECT_REJECTION_CODES`. `CAPACITY_RESULT_FILE` can retain the JSON evidence.

Example hot-seat run:

```bash
CAPACITY_TARGET=qa \
CAPACITY_BASE_URL=https://qa.example.com \
CAPACITY_EXPECT_HOST=qa.example.com \
CAPACITY_SCENARIO=enrol \
CAPACITY_SESSION_ID=<fresh-limited-capacity-session> \
CAPACITY_ACTORS_FILE=./tmp/qa-actor-cookies.json \
CAPACITY_REQUESTS=5000 \
CAPACITY_CONCURRENCY=250 \
CAPACITY_RESULT_FILE=./artifacts/capacity-enrol.json \
npm run capacity:load
```

## Correctness after load

Run `npm run capacity:verify`. It uses the QA service role to assert the invariants that latency graphs cannot prove:

- active seats never exceed session capacity;
- platform fee + mentor amount equals order amount;
- processed refunded amount + reserved pending refund intents never exceeds the captured order amount;
- a replayed gateway event has exactly one payment-ledger row.

For a hot-seat run, the correct result is not “every request got 201”; it is “the available seats were allocated, excess learners received the expected `SESSION_FULL` rejection, and the database still contains no oversell.”


## Refund correctness under load

Every refund producer uses the same queue-first model: manual learner/admin requests, non-delivery/cancellation, dispute resolution, schedule-change withdrawal, replacement decline and volume-tier credits all create an idempotent local refund intent first. Pending intents reserve refundable balance immediately. The gateway then executes the refund, and only a signed `refund.processed` event advances the order ledger.

The scheduled money sweep leases due refund submissions with `FOR UPDATE SKIP LOCKED`. A crashed worker therefore delays work rather than duplicating money movement; retries reuse the immutable local refund ID as the provider idempotency key and are bounded. Capacity certification must test both the happy path and a crash between local intent creation and provider acknowledgement.

## Recording and live media

The application control plane issues live-room tickets and direct recording upload grants. RealtimeKit carries the live media plane and Supabase Storage/TUS carries large recording bytes, so certify their quotas separately. Application request throughput must never be presented as simultaneous-viewer or storage-bandwidth capacity.

## Certification ladder

1. **Local smoke:** hundreds of requests, catches harness/config regressions only.
2. **Single-runner QA:** thousands/tens of thousands, useful for application/DB contention and p95/p99 baselines.
3. **Distributed QA:** multiple generators across regions; establish the supported requests/sec and concurrent-user envelope.
4. **Failure tests:** kill/restart web instances and workers during webhook/booking/refund bursts; verify idempotency and recovery. A refund intent must remain reserved through transient provider failure, be reclaimed after a worker lease expires, reuse the same gateway idempotency key, and move `refunded_paise` only after the signed `refund.processed` event.
5. **Provider limits:** separately certify Razorpay, RealtimeKit and storage quotas. App throughput does not imply provider throughput.

Publish only measured statements such as: “Build `<sha>` sustained X checkout requests/sec at p99 Y ms with zero split/seat/refund invariant failures on topology Z.”
