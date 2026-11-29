#!/usr/bin/env node
/**
 * Add the 160 refund-family flags to the mock seed.
 *
 * ⚠️  `seed.test.ts` CAUGHT THIS, WHICH IS THE POINT OF IT. Every flag a
 *     migration declares must also exist in the mock seed, or the offline
 *     driver silently resolves it to "off" and a feature looks broken for
 *     reasons that have nothing to do with the feature.
 *
 *     `parent_key` goes in too: the whole value of 160 is that a child is
 *     off when its parent is off, and a mock that does not carry the parent
 *     cannot reproduce that.
 */
import { readFileSync, writeFileSync } from "node:fs";

const FLAGS = [
  {
    key: "enableNonDeliveryRefunds", enabled: true, parent: "enableRefunds",
    label: "Refund for a class not delivered", category: "money", risk: "low",
    lifecycle: "core", guardrail: true, connected: false, rollout: "all",
    description: "Automatic full refund when a class is not delivered. A mandatory learner-protection invariant: it cannot be switched off, only superseded by the meta switch pausing payouts, and even then the obligation is still recorded.",
  },
  {
    key: "enableLearnerWithdrawalRefunds", enabled: true, parent: "enableRefunds",
    label: "Learner withdrawal refunds", category: "money", risk: "medium",
    lifecycle: "active", guardrail: false, connected: true, rollout: "all",
    description: "A learner withdrawing under the published terms. What the tier owes is computed from the policy frozen onto their order.",
  },
  {
    key: "enablePartnerInitiatedRefunds", enabled: false, parent: "enableRefunds",
    label: "Partner-initiated refunds", category: "money", risk: "medium",
    lifecycle: "beta", guardrail: false, connected: true, rollout: "none",
    description: "A partner refunding a learner on their own class, above what the terms require.",
  },
  {
    key: "enableInstitutionInitiatedRefunds", enabled: false, parent: "enableRefunds",
    label: "Institution-initiated refunds", category: "money", risk: "medium",
    lifecycle: "beta", guardrail: false, connected: true, rollout: "none",
    description: "An institution refunding a learner on one of its cohorts.",
  },
  {
    key: "enablePartnerRefundRuleSetting", enabled: false, parent: "enableRefunds",
    label: "Partners set their own refund terms", category: "money", risk: "high",
    lifecycle: "beta", guardrail: false, connected: true, rollout: "none",
    description: "Whether a partner may choose the refund terms their own classes are sold under.",
  },
  {
    key: "enableInstitutionRefundRuleSetting", enabled: false, parent: "enableRefunds",
    label: "Institutions set their own refund terms", category: "money", risk: "high",
    lifecycle: "beta", guardrail: false, connected: true, rollout: "none",
    description: "Whether an institution may set the refund terms it accepts for classes shown to its students.",
  },
  {
    key: "enableStoreCreditRail", enabled: false, parent: "enableRefunds",
    label: "Store credit as a refund rail", category: "money", risk: "high",
    lifecycle: "beta", guardrail: false, connected: true, rollout: "none",
    description: "Allow a refund to be settled as store credit rather than money back. Never the default for a class that was not delivered, and a learner may always ask for money instead.",
  },
];

const p = "src/lib/db/mock/store.ts";
let text = readFileSync(p, "utf8");

// Anchor on an existing money flag so the new rows land inside the flag seed
// array rather than anywhere else in the file.
const ANCHOR = `{ key: "enableRefunds",`;
const at = text.indexOf(ANCHOR);
if (at === -1) { console.error("could not find the enableRefunds seed row"); process.exit(1); }
const lineStart = text.lastIndexOf("\n", at) + 1;
const indent = text.slice(lineStart, at);

const rows = FLAGS
  .filter((f) => !text.includes(`{ key: "${f.key}"`))
  .map((f) =>
    `${indent}{ key: "${f.key}", enabled: ${f.enabled}, description: ${JSON.stringify(f.description)}, ` +
    `updated_by: null, updated_at: SEED_TIME, label: ${JSON.stringify(f.label)}, ` +
    `category: "${f.category}", risk_level: "${f.risk}", lifecycle: "${f.lifecycle}", ` +
    `learner_enabled: null, mentor_enabled: null, anonymous_enabled: null, ` +
    `is_guardrail: ${f.guardrail}, is_connected: ${f.connected}, rollout: "${f.rollout}", ` +
    `parent_key: "${f.parent}" },`
  );

if (rows.length === 0) { console.log("all seven already seeded"); process.exit(0); }

text = text.slice(0, lineStart) + rows.join("\n") + "\n" + text.slice(lineStart);
writeFileSync(p, text);
console.log(`seeded ${rows.length} refund-family flag(s):`);
for (const f of FLAGS) console.log(`  ${f.key}  (parent ${f.parent})`);
