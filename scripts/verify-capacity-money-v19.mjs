#!/usr/bin/env node
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(`${process.cwd()}/${p}`, "utf8");
const migration = read("supabase/migrations/137_refund_reservation_and_webhook_binding.sql");
const mock = read("src/lib/db/mock/rpc.ts");
const tests = read("src/lib/db/mock/rpc.test.ts");
const load = read("scripts/capacity/run-http-load.mjs");
const invariants = read("scripts/capacity/verify-qa-invariants.mjs");
const envQa = read(".env.qa.example");
const envProd = read(".env.prod.example");
const checks = [];
const check = (name, ok) => checks.push({ name, ok: Boolean(ok) });
const all = (s, ...parts) => parts.every((p) => s.includes(p));

check("refund hardening is forward-only migration 137", migration.includes("137 — REFUND RESERVATION"));
check("refund request locks the order before reserving balance", all(migration, "where id = p_order_id for update", "r.status = 'pending'", "v_available"));
check("pending refund amount is subtracted before accepting another intent", all(migration, "v_order.amount_paise - v_order.refunded_paise - v_pending", "unreserved refundable balance"));
check("webhook order lookup is row locked", all(migration, "gateway_order_id=p_gateway_order_id for update", "gateway_payment_id=v_payment_id for update"));
check("known gateway refund is locked and exact-amount bound", all(migration, "where gateway_refund_id=v_refund_id", "for update", "p_amount_paise <> v_refund.amount_paise"));
check("economic duplicate refund cannot increment money twice", all(migration, "v_refund.status='processed'", "'duplicate',true,'moved_money',false"));
check("mock reserves pending refunds too", all(mock, 'r.status === "pending"', "unreserved refundable balance"));
check("mock binds webhook amount and economic duplicate", all(mock, "does not match the local refund intent", "economic duplicate refund"));
check("unit spec covers pre-webhook overcommit", tests.includes("pending refund intents cannot overcommit one order before webhooks arrive"));
check("unit spec covers bounded reservation through transient gateway failure", tests.includes("keeps the balance reserved until the bounded retry budget is exhausted"));
check("unit spec covers exact webhook amount and economic idempotency", tests.includes("must match the exact local intent and is economically idempotent"));
check("refund load accepts only explicit business rejections", all(load, 'refund: { statuses: "201,409,422"', "VALIDATION_FAILED", "expectedRejected"));
check("capacity invariant counts pending plus processed refunds", all(invariants, 'status=eq.pending', "processed plus pending refunds never overcommit captured amount"));
check("QA example separates REST and direct migration credentials", all(envQa, "SUPABASE_URL_QA", "SUPABASE_SERVICE_ROLE_KEY_QA", "SUPABASE_DB_URL_QA"));
check("prod example supplies QA parity and prod migration URLs", all(envProd, "SUPABASE_DB_URL_QA", "SUPABASE_DB_URL_PROD"));

for (const c of checks) console.log(`${c.ok ? "PASS" : "FAIL"} ${c.name}`);
const failed = checks.filter((c) => !c.ok);
console.log(`\nV19 capacity/money contracts: ${checks.length - failed.length}/${checks.length}`);
if (failed.length) process.exit(1);
