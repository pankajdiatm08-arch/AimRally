# Enterprise and institutional readiness

**Status: DRAFT. Requires the owner's sign-off before it goes to any buyer.**

Every row below is marked as one of:

- **Built** — implemented and verifiable in the codebase today
- **Partial** — mechanism exists, not complete
- **Not built** — honest gap
- **Commitment** — a business or legal undertaking only the owner can make.
  These are deliberately left blank. **Do not fill them in to make the
  document look complete**; an SLA or a retention promise written by
  engineering and never agreed is worse than an acknowledged gap, because a
  buyer will hold you to it.

---

## 1. Data protection (India DPDP)

| Area | Status | Evidence / gap |
|---|---|---|
| Purpose-limited collection | **Built** | Sign-up collects name, username, phone. `profiles` holds identity, timezone, `is_internal`. No speculative profiling fields. |
| What is never stored | **Built** | Bank account numbers, PAN and passwords are never persisted — rule 9. Payout details live at the gateway; only an opaque reference is kept. Enforced by a unit test that fails the build on a literal. |
| Right to erasure | **Built** | `/settings/privacy` offers deletion, with blockers shown *before* the user commits. `process_deletion_queue` performs it. |
| Retention, stated to the user | **Built** | "Invoices kept for eight years because tax law requires it" — stated plainly on the privacy page rather than as "per applicable statute". |
| Public privacy notice | **Built** | `/privacy`, readable **before** sign-up. Shares one component with the authenticated page so the public copy cannot go stale. |
| Consent evidence for commercial contact | **Not built** | No suppression list or consent ledger for outbound marketing today. The LeadOps module introduces one; until it ships, outbound contact has no systematic opt-out record. |
| Data residency | **Commitment** | Depends on the chosen Supabase region. Not asserted here. |
| Breach notification process | **Commitment** | No documented process. |
| Named data protection officer | **Commitment** | — |

**Honest summary:** the *product* handles personal data carefully and can
prove it. The *organisational* obligations — DPO, breach process, residency
attestation — do not exist yet and should not be claimed.

---

## 2. Access control and separation of duties

| Area | Status | Evidence |
|---|---|---|
| Row-level security | **Built** | RLS enabled on **all 218 tables**; 207 carry explicit policies, 11 are RPC-only and deliberately deny direct access. |
| Scoped staff access | **Built** | Admin work is split by scope — `verification`, `finance`, `safety`, `platform` — so the person clearing the verification queue cannot browse every uploaded photograph. |
| Admin is internal-only | **Built** | Three database-enforced conditions: `granted_by` present, `granted_by` ≠ target, target `is_internal` with an allow-listed email domain. There is no public admin registration route. |
| Audit trail | **Built** | Every privileged mutation writes to `audit_log`, which is append-only **enforced by trigger**, not convention. |
| SSO / SAML / SCIM | **Not built** | Google and Microsoft OAuth exist for end users. No enterprise IdP integration, no SCIM provisioning, no directory sync. |
| Audit log export | **Partial** | Rows exist and are queryable; there is no self-serve export endpoint for a customer's auditor. |

---

## 3. Money handling

| Area | Status | Evidence |
|---|---|---|
| Funds never held by the platform | **Built** | A licensed payment aggregator holds and splits funds — rule 10, a regulatory requirement. Stated on the invoice, the trust centre and the order pages. |
| Integer paise throughout | **Built** | No floats anywhere in money code. |
| Idempotent money mutations | **Built** | Keyed by external event id. |
| Refund terms frozen at purchase | **Built** | Snapshot taken at checkout so a later tier change cannot alter an existing order's terms. |
| Gapless invoice numbering | **Built** | Serialised per financial year; credit notes are immutable by trigger. |
| TDS awareness | **Built** | Computed on the payout path. |
| **Payout path verified end-to-end** | **Not built** | ⚠️ **Razorpay Route is not enabled on the account.** Rule 10 is implemented *entirely* through Route transfers, so the payout leg is **unverifiable**, not merely untested. This is the single largest gap in this document. |
| PCI scope | **Commitment** | Card data never touches the platform (gateway-hosted checkout), but no formal attestation exists. |

---

## 4. Reliability and performance

| Area | Status |
|---|---|
| Uptime SLA | **Commitment** — none offered today |
| Support response times | **Commitment** — none offered today |
| Load / soak testing | **Not built.** Concurrency correctness proven on real Postgres (4/4 on genuinely concurrent connections); behaviour at volume is unmeasured. |
| Core Web Vitals | **Not built.** No LCP / INP / CLS measurement. |
| Disaster recovery / RTO / RPO | **Commitment** |
| Status page | **Not built** |

---

## 5. Accessibility

| Area | Status |
|---|---|
| Colour contrast | **Built** — measured, not estimated. Every semantic text pair clears WCAG AA in both themes; control boundaries meet 1.4.11 at 3:1. |
| Touch targets | **Built** — 44px floor, applied product-wide. |
| Keyboard navigation and visible focus | **Partial** — treated as a requirement in the design system; no formal keyboard-order audit. |
| Screen reader testing | **Not built.** One known defect: a countdown announces once per second for the length of a wait. |
| Automated axe run | **Not built.** A static source scan exists and says itself it is not a substitute. |
| VPAT / ACR | **Commitment** |

---

## 6. What an institution can use today

Genuinely built, and the strongest part of the enterprise story:

- **Private cohorts** with institution-owned rosters, visible only to members
- **Verified partners** with evidence-backed, immutable titles
- **Configurable commission**, including per-partner rates, resolved
  server-side rather than in the client
- **Reconciliation, invoices, credit notes and refunds** with an audit trail
- **Runtime feature flags** with risk classification and audience targeting,
  so a feature can be switched off for one audience without a deploy
- **Private-by-default assessments** — a score is never published without
  the learner choosing to

---

## 7. How to use this document

Take the **Built** rows to a buyer. They are defensible and the evidence is
in the repository.

Do not take the **Commitment** rows anywhere until they are decided — and
decide them before the first institutional conversation, because they are
the rows a procurement reviewer opens with.

The **Razorpay Route** gap in §3 should be closed before any paid pilot,
not because it is a compliance failure but because the regulatory
architecture the whole product rests on has never actually been exercised.
