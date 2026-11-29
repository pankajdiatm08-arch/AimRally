#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  IS MONEY COMING IN BEHIND THE MASTER FLAG?
 * ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  THE FIRST VERSION OF THIS SCRIPT ASKED THE WRONG QUESTION and
 *      reported six of eight money functions as unguarded, which read as
 *      six bugs. It was not: `enablePayments` is described as the "master
 *      switch for TAKING money", and money going OUT is deliberately
 *      independent of it.
 *
 *      Requiring the master flag for refunds would trap a learner's money
 *      during exactly the incident that made somebody switch payments off —
 *      and `enableAutoRefunds` is a guardrail precisely because refunds are
 *      "a mandatory learner-protection invariant". A webhook reports money
 *      that has already moved, so refusing it discards the only record.
 *
 *      So the rule is a SPLIT, and this script encodes the split. An
 *      in-flow missing the master flag is a real finding; an out-flow
 *      without it is correct.
 */
import { readFileSync } from "node:fs";

/**
 * Money coming in — must fail closed on the master flag (rule 7).
 *
 * ⚠️  `seats.ts` IS SCANNED TOO (3 Oct 2026). `buySeats` and
 *     `payForSomeoneElse` take money exactly as `startCheckout` does, and
 *     they checked `enablePayments` by hand but NOT the readiness guard, so
 *     a misconfigured environment could open a checkout for them and not
 *     for a single seat. Both now call `assertPaymentsOn`; this list is what
 *     keeps them calling it.
 */
const INFLOWS = new Set(["startCheckout", "startSeriesCheckout", "buySeats", "payForSomeoneElse"]);

/** Money going out, or recording money that already moved. Deliberately not. */
const EXPECTED_INDEPENDENT = new Map([
  ["requestRefund", "learners must be repayable while payments are off"],
  ["requestRefundForSituation", "a learner's own refund (264) — repayable while payments are off"],
  ["retryPendingRefunds", "same, on the sweep"],
  ["releasePayout", "a delivered class is owed for regardless"],
  ["retryFailedPayouts", "same, on the sweep"],
  ["runAutomaticPayouts", "283: automatic payouts on the sweep, behind enablePayouts like the retry"],
  ["handleWebhook", "reports money that has ALREADY moved"],
  ["recordPayoutFailure", "refusing this would lose the failure"],
  ["requestPayment", "creates a pay-for-me link; the payment is payForSomeoneElse"],
  ["previewPaymentRequest", "a read — what the link asks for"],
  ["seatFunding", "a read — who paid for a seat"],
  ["checkoutCustomer", "285: a read — the payer's name and contact for providers that need them; called only from in-flows, after their guard"],
  ["resumeHandoff", "285: rebuilds the sheet for an order already bound; called only from in-flows, after their guard"],
]);

/** The guard itself — calls nothing, IS the check. */
const GUARDS = new Set(["assertPaymentsOn"]);

const FILES = ["src/lib/payments/service.ts", "src/lib/payments/seats.ts"];

const fns = [];
for (const file of FILES) {
  const lines = readFileSync(file, "utf8").split("\n");
  const found = [];
  lines.forEach((l, i) => {
    const m = l.match(/^export async function (\w+)/);
    if (m) found.push({ name: m[1], start: i, lines });
  });
  found.forEach((f, k) => { f.end = k + 1 < found.length ? found[k + 1].start : lines.length; });
  fns.push(...found);
}

let problems = 0;
const unknown = [];

console.log(`${"function".padEnd(30)} ${"master flag".padEnd(12)} verdict`);
console.log("─".repeat(78));

for (const f of fns) {
  const body = f.lines.slice(f.start, f.end).join("\n");
  // The definition line names the function; only a CALL counts as guarded.
  const guarded = /assertPaymentsOn\(\)/.test(body.split("\n").slice(1).join("\n"));
  const others = [...body.matchAll(/isEnabled\("(\w+)"\)/g)].map((m) => m[1]);
  const flags = GUARDS.has(f.name) ? "is it" : guarded ? "yes" : others.length ? others.join(",").slice(0, 11) : "none";

  let verdict;
  if (GUARDS.has(f.name)) {
    verdict = "ok — the guard every in-flow calls";
  } else if (INFLOWS.has(f.name)) {
    // The one case where a missing master flag is a real bug.
    verdict = guarded ? "ok — in-flow, fails closed" : "*** IN-FLOW WITHOUT THE MASTER FLAG ***";
    if (!guarded) problems++;
  } else if (EXPECTED_INDEPENDENT.has(f.name)) {
    verdict = `ok — ${EXPECTED_INDEPENDENT.get(f.name)}`;
    // A guard appearing here is also worth knowing: somebody may have
    // "fixed" a non-bug and trapped a learner's refund.
    if (guarded) { verdict = "*** now behind the master flag — check this was intended ***"; problems++; }
  } else {
    verdict = "unclassified — decide which side it is on";
    unknown.push(f.name);
  }

  console.log(`${f.name.padEnd(30)} ${flags.padEnd(12)} ${verdict}`);
}

console.log("─".repeat(78));
console.log(`${fns.length} money functions · ${problems} problem(s)` +
  (unknown.length ? ` · ${unknown.length} unclassified: ${unknown.join(", ")}` : ""));
if (unknown.length) {
  console.log("\nA new money function must be classified here as an in-flow or an");
  console.log("out-flow, or this check silently stops covering it.");
}
process.exit(problems === 0 && unknown.length === 0 ? 0 : 1);
