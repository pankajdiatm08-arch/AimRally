#!/usr/bin/env node
/**
 * Append this drive's three findings to the regression register.
 *
 * ⚠️  WRITTEN THROUGH NODE, NOT POWERSHELL. A previous edit to a data file
 *     via the shell mangled an em-dash twice (`â€"`, then `â`) and had to be
 *     repaired. These rows contain em-dashes and ₹.
 */
import { readFileSync, writeFileSync } from "node:fs";

const PATH = "tests/REGRESSION.md";
const lines = readFileSync(PATH, "utf8").split("\n");

const ROWS = [
  "| A refund that computes its own amount from the situation goes through `payments/service.requestRefund`, never straight at `store().payments.requestRefund` | the repository method of the same name has none of the guards. `PUT /api/payments/refund-quote` — the endpoint behind the learner's \"Withdraw and get ₹999 back\" button — wrote a ₹999 refund row and issued credit note MP/CN/2026-27/000003 with `enablePayments`, `enableRefunds`, `enableEscrow` and `enableInvoices` all false, breaking rule 7 on the money path. The missing flag was the lesser half: the repository call never submits to the gateway, so the intent sat `pending` with a null `gateway_refund_id` and the money never went back to anybody | `moneyFlagGates.test.ts` — \"refunding by what happened, not by an amount\", both directions; `scripts/probe-refund-fail-closed.mjs` counts rows on disk, because \"refused\" and \"refused but wrote anyway\" are indistinguishable from the HTTP status | unit | covered — the gate is also checked before the quote now, so a disabled refund refuses before reading the order |",
  "| The dry-run aggregator returns a refund id matching `^rfnd_[A-Za-z0-9]+$` | `record_refund_gateway_result` rejects anything else (migration 069, restated in 138, mirrored in the mock). The mock returned `mock_rfnd_…`, so every offline refund was recorded as a FAILED gateway submission: 200 with `retryScheduled: true`, intent left pending, no refund could ever complete. QA runs dry-run too, so the whole refund path was dead in the one environment meant to rehearse it | `moneyFlagGates.test.ts`'s sweep cases now build their own unsubmitted intent — the old ON case passed only BECAUSE of this defect, relying on a permanently stuck refund being in the claim queue | unit | covered |",
  "| Every column the mock RPC writes is declared in `mock/store.ts`'s column list for that table | the CSV writer is header-driven, so an undeclared column is silently dropped on persist. `refunds` was missing all six of migration 138's submission-recovery columns plus 139's `intent_key`: `gateway_submit_attempts` reset to 0 on every reload, so 138's bounded retry budget could never be exhausted, and the replay guard could not recognise a repeated intent — the two mechanisms that stop one refund reaching the aggregator twice. Third occurrence of this class (`session_ratings`, `topics`) | none yet — a reload-fidelity test needs a second store instance, and the value is in the declaration being complete rather than in asserting one table | — | pending (declaration fixed; the general rule is unenforced) |",
];

// The findings table is the last block of `|` rows in the file.
let last = -1;
for (let i = 0; i < lines.length; i++) if (lines[i].startsWith("|")) last = i;
if (last < 0) throw new Error("no table row found");

lines.splice(last + 1, 0, ...ROWS);
writeFileSync(PATH, lines.join("\n"), "utf8");
console.log(`inserted ${ROWS.length} rows after line ${last + 1}`);
