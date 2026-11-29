# Institution and LMS connectors

## Purpose

MentorPool is the source of truth for learning pools, seats, delivery,
attendance, payments, refunds, recordings and certificates. A college or
enterprise LMS may receive selected lifecycle events without becoming a
synchronous dependency of checkout or class delivery.

This release provides:

- institution-admin configuration;
- event allowlisting;
- signed HTTPS webhooks;
- private CSV export;
- durable outbox, retry, dead-letter visibility and test events;
- environment-referenced secrets;
- endpoint SSRF protection and pinned-IP TLS transport.

It does not claim LTI 1.3 Advantage, SCORM, xAPI or vendor-specific
certification. Those can be implemented as adapters after a paying
institution defines the required roster, course, attendance and gradebook
contract.

## Outbound webhook envelope

```json
{
  "id": "event-uuid",
  "type": "attendance.recorded",
  "entity": { "type": "session", "id": "session-uuid" },
  "data": {},
  "sentAt": "2026-08-07T00:00:00.000Z"
}
```

Headers include:

```text
X-MentorPool-Event-Id: <stable event id>
X-MentorPool-Timestamp: <unix seconds>
X-MentorPool-Signature: v1=<hex HMAC-SHA256>
```

The signature input is:

```text
<timestamp>.<raw JSON body>
```

Recipients should reject stale timestamps, verify the HMAC in constant time
and de-duplicate on event ID before changing state.

## Secret management

Database rows store only a validated reference such as `COLLEGE_A_PROD`.
The actual secret is supplied to the runtime as:

```dotenv
LMS_INTEGRATION_SECRET_COLLEGE_A_PROD=<random secret>
```

Secrets are never returned to the browser or included in exports.

## Endpoint safety

Connector endpoints must:

- use HTTPS;
- contain no URL credentials or fragment;
- use a public, fully qualified host;
- not resolve to loopback, link-local, private, metadata, documentation,
  multicast or other special-use ranges.

DNS is resolved immediately before each dispatch. Every answer must be public.
The HTTP transport connects to the exact checked address while preserving the
original hostname for TLS SNI and certificate validation. Redirects are not
followed, preventing redirect-to-private-host bypasses.

## Delivery semantics

1. A MentorPool transaction commits.
2. A database trigger/function inserts an outbox event with a unique dedupe key.
3. The integration worker claims a bounded batch using a lock token.
4. The worker signs and sends the event.
5. A 2xx response marks it delivered.
6. Failure records an error and schedules bounded exponential retry.
7. Exhausted events remain visible for operator action.

An LMS failure never rolls back the MentorPool transaction. Reconciliation is
explicit and observable instead of silently mutating the source of truth.

## Private CSV

CSV export is generated only for an authorised institution administrator and
contains the explicitly supported institution data projection. It should be
handled as a private transfer, not published at a permanent public URL.

## Adding a vendor-specific adapter

Add an adapter behind the institution integration repository/dispatcher rather
than importing a vendor SDK into class, payment or attendance pages. Keep a
stable mapping of MentorPool IDs to external tenant/course/user IDs, make writes
idempotent, and preserve the outbox/retry model.
