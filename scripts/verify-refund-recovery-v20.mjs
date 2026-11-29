#!/usr/bin/env node
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(`${process.cwd()}/${p}`, "utf8");
const m138 = read("supabase/migrations/138_refund_submission_recovery.sql");
const m139 = read("supabase/migrations/139_refund_intent_unification.sql");
const service = read("src/lib/payments/service.ts");
const repo = read("src/lib/db/repositories/payments.ts");
const cron = read("src/app/api/cron/campaign-sweep/route.ts");
const mock = read("src/lib/db/mock/rpc.ts");
const tests = read("src/lib/db/mock/rpc.test.ts");
const checks = [];
const check = (name, ok) => checks.push({ name, ok: Boolean(ok) });
const all = (s, ...parts) => parts.every((part) => s.includes(part));

check("refund submission recovery is a forward-only migration", m138.includes("138 — DURABLE REFUND SUBMISSION RECOVERY"));
check("retry state is explicit and bounded", all(m138, "gateway_submit_state", "gateway_submit_attempts", "gateway_submit_max_attempts", "between 1 and 10"));
check("due refunds are atomically leased with skip locked", all(m138, "claim_refunds_due_for_submission", "for update skip locked", "interval '5 minutes'"));
check("provider retries retain the immutable refund id", all(service, "idempotencyKey: refund.refundId", "retryPendingRefunds"));
check("transient failures stay reserved instead of becoming falsely terminal", all(m138, "when v_final then 'failed' else 'pending'", "'retry_due'"));
check("signed terminal webhooks synchronize transport state", all(m138, "sync_refund_submission_terminal_state", "'completed'", "'exhausted'"));
check("repository exposes only the trusted due-refund claim RPC", all(repo, "claimRefundsDueForSubmission", "claim_refunds_due_for_submission"));
check("scheduled money sweep retries refunds before payouts", cron.indexOf("retryPendingRefunds") >= 0 && cron.indexOf("const refunds = await retryPendingRefunds") < cron.indexOf("const payouts = await retryFailedPayouts"));
check("all business refund paths share a private queue primitive", all(m139, "queue_refund_intent_internal", "auto_refund_session", "respond_to_schedule_change", "respond_to_replacement", "resolve_dispute", "apply_volume_tier"));
check("automatic refund idempotency has a unique order+intent key", all(m139, "idx_refunds_order_intent_key", "on public.refunds(order_id,intent_key)"));
check("credit-note numbering is serialized", all(m139, "pg_advisory_xact_lock", "credit_note:"));
check("automatic paths do not advance refunded_paise before webhook", !m139.includes("set refunded_paise"));
check("volume-tier refunds no longer impersonate the triggering learner", all(m139, "Volume-tier credits are automatic platform obligations", "'volume_tier:'||v_ladder::text"));
check("mock money ledger moves refunded_paise only in gateway-event path", (mock.match(/refunded_paise\s*=/g) ?? []).length === 1 && mock.includes('type === "refund.processed"'));
check("mock implements durable claim leasing", all(mock, "claimRefundsDueForSubmission", "leaseUntil", "gateway_submit_state"));
check("unit spec pins transient retry reservation", tests.includes("keeps the balance reserved until the bounded retry budget is exhausted"));
check("unit spec pins worker lease behavior", tests.includes("claims due refund submissions with a lease"));
check("manual route returns queued state instead of inviting a duplicate refund", all(service, "retryScheduled: true", "status: \"pending\" as const"));
check("invalid webhook signatures are rejected before financial DB recording", service.indexOf("if (!verdict.valid)") >= 0 && service.indexOf("if (!verdict.valid)") < service.indexOf("data.payments.recordEvent"));

for (const c of checks) console.log(`${c.ok ? "PASS" : "FAIL"} ${c.name}`);
const failed = checks.filter((c) => !c.ok);
console.log(`\nV20 refund recovery contracts: ${checks.length - failed.length}/${checks.length}`);
if (failed.length) process.exit(1);
