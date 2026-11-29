#!/usr/bin/env node
/** Register the 156 tables in the mock store's TABLES list and seed map. */
import { readFileSync, writeFileSync } from "node:fs";

const p = "src/lib/db/mock/store.ts";
let t = readFileSync(p, "utf8");

const pairs = [
  ['  "cohort_admins",',
   '  "cohort_admins",\n  "cohort_join_policies",\n  "cohort_join_events",'],
  ['  cohort_admins: [],',
   '  cohort_admins: [],\n  cohort_join_policies: [],\n  cohort_join_events: [],'],
];

for (const [from, to] of pairs) {
  if (t.includes(to)) { console.log(`already: ${from.trim()}`); continue; }
  if (!t.includes(from)) { console.log(`NOT FOUND: ${from.trim()}`); continue; }
  t = t.replace(from, to);
  console.log(`ok: ${from.trim()}`);
}

writeFileSync(p, t);
