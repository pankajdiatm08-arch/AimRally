#!/usr/bin/env node
/** Add the 158/159 tables to the mock store's TABLES list and seed map. */
import { readFileSync, writeFileSync } from "node:fs";

const NEW = [
  "learner_credit_ledger",
  "institution_mentors",
  "refund_grants",
  "refund_subject_groups",
  "refund_subject_group_members",
  "refund_policy_delegation_requests",
  "cohort_class_terms",
];

const p = "src/lib/db/mock/store.ts";
let t = readFileSync(p, "utf8");

for (const name of NEW) {
  if (!t.includes(`  "${name}",`)) {
    t = t.replace('  "institution_refund_policy",', `  "${name}",\n  "institution_refund_policy",`);
    console.log(`TABLES  + ${name}`);
  }
  if (!t.includes(`  ${name}: [],`)) {
    t = t.replace("  institution_refund_policy: [],", `  ${name}: [],\n  institution_refund_policy: [],`);
    console.log(`seed    + ${name}`);
  }
}

writeFileSync(p, t);
