#!/usr/bin/env node
/** Wire the Durgapur rows into the store's seed. A file, because PowerShell eats escaped quotes in `node -e`. */
import { readFileSync, writeFileSync } from "node:fs";

const p = "src/lib/db/mock/store.ts";
let t = readFileSync(p, "utf8");

const pairs = [
  ['add("profiles", DEMO.DEMO_PROFILES);',
   'add("profiles", [...DEMO.DEMO_PROFILES, ...DEMO.DEMO_DURGAPUR_PROFILES]);'],
  ['add("role_memberships", DEMO.DEMO_MEMBERSHIPS);',
   'add("role_memberships", [...DEMO.DEMO_MEMBERSHIPS, ...DEMO.DEMO_DURGAPUR_MEMBERSHIPS]);'],
  ['add("mentor_profiles", DEMO.DEMO_MENTOR_PROFILES);',
   'add("mentor_profiles", [...DEMO.DEMO_MENTOR_PROFILES, ...DEMO.DEMO_DURGAPUR_MENTOR_PROFILES]);'],
  ['add("mentor_credentials", DEMO.DEMO_CREDENTIALS);',
   'add("mentor_credentials", [...DEMO.DEMO_CREDENTIALS, ...DEMO.DEMO_DURGAPUR_CREDENTIALS]);'],
];

for (const [from, to] of pairs) {
  if (!t.includes(from)) { console.log(`NOT FOUND: ${from}`); continue; }
  if (t.includes(to)) { console.log(`already: ${from}`); continue; }
  t = t.replace(from, to);
  console.log(`ok: ${from}`);
}

writeFileSync(p, t);
