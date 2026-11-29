#!/usr/bin/env node
/**
 * WHAT DOES ENFORCING THE PARENT CHAIN ACTUALLY SWITCH OFF?
 *
 * 164 makes a child flag read `false` when an ancestor is off. That is the
 * requested behaviour, but it changes flag semantics for every parent/child
 * pair in the table at once — so the blast radius has to be a measured list,
 * not an assurance.
 *
 * Suppression only: a flag can go true → false, never false → true. So the
 * whole risk is exactly the set printed below.
 *
 * Reads the seeded flags straight out of the mock store rather than the API,
 * so it needs no server and reports the shipped defaults — which is what a
 * fresh environment gets.
 */
import { readFileSync } from "node:fs";

const src = readFileSync("src/lib/db/mock/store.ts", "utf8");

// The seed block is a list of object literals. Pull key / enabled / parent_key
// per line rather than parsing TypeScript.
const flags = new Map();
for (const m of src.matchAll(/\{\s*key:\s*"([A-Za-z0-9_]+)"\s*,([^\n]*)/g)) {
  const [, key, rest] = m;
  if (!/enabled:/.test(rest)) continue;
  const enabled = /enabled:\s*true/.test(rest);
  const parent = rest.match(/parent_key:\s*"([A-Za-z0-9_]+)"/)?.[1] ?? null;
  // Later lines win, matching the seed's own upsert ordering.
  flags.set(key, { enabled, parent: parent ?? flags.get(key)?.parent ?? null });
}

const parentOf = (k) => flags.get(k)?.parent ?? null;

const suppressed = [];
for (const [key, f] of flags) {
  if (!f.enabled) continue;
  let p = parentOf(key);
  const chain = [];
  for (let d = 0; p && d < 10; d++) {
    chain.push(p);
    if (flags.get(p)?.enabled !== true) {
      suppressed.push({ key, blockedBy: p, chain: [...chain] });
      break;
    }
    p = parentOf(p);
  }
}

console.log(`\n${flags.size} seeded flags read from the mock seed\n`);

const pairs = [...flags.entries()].filter(([, f]) => f.parent);
console.log(`  ${pairs.length} have a parent_key in the seed block`);
console.log(`  ${suppressed.length} are seeded ON under an ancestor that is OFF\n`);

console.log("-".repeat(72));
console.log("CHANGES STATE under 164 — reads true today, false once the chain applies");
console.log("-".repeat(72));
for (const s of suppressed) {
  console.log(`  ${s.key.padEnd(38)} blocked by ${s.blockedBy}`);
}
if (suppressed.length === 0) console.log("  (none — the change is behaviourally neutral on the shipped defaults)");

/**
 * ⚠️  THE MOCK SEED IS NOT THE WHOLE TREE. Migration 160 also assigns parents
 *     with `update ... set parent_key = '<parent>' where key in (...)`, and
 *     those pairings only exist in Postgres. Reporting the mock's seven pairs
 *     as the blast radius would understate the real one — so read the SQL too.
 */
const sql = readFileSync("supabase/migrations/160_flag_hierarchy_and_refund_family.sql", "utf8");
const sqlPairs = [];
for (const m of sql.matchAll(
  /set\s+parent_key\s*=\s*'([A-Za-z0-9_]+)'\s*\n?\s*where\s+key\s+(?:=\s*'([A-Za-z0-9_]+)'|in\s*\(([^)]*)\))/gi
)) {
  const [, parent, single, list] = m;
  const children = single
    ? [single]
    : [...(list ?? "").matchAll(/'([A-Za-z0-9_]+)'/g)].map((x) => x[1]);
  for (const child of children) sqlPairs.push({ child, parent });
}

console.log("-".repeat(72));
console.log(`ASSIGNED BY SQL UPDATE, absent from the mock seed: ${sqlPairs.length} pair(s)`);
console.log("-".repeat(72));
let sqlOnlySuppressed = 0;
for (const { child, parent } of sqlPairs) {
  const childOn = flags.get(child)?.enabled;
  const parentOn = flags.get(parent)?.enabled;
  const inMockSeed = flags.get(child)?.parent === parent;
  const changes = childOn === true && parentOn !== true;
  if (changes) sqlOnlySuppressed++;
  console.log(
    `  ${changes ? "!" : " "} ${child.padEnd(34)} under ${parent.padEnd(28)}`
    + ` child=${childOn === undefined ? "?" : childOn} parent=${parentOn === undefined ? "?" : parentOn}`
    + `${inMockSeed ? "" : "  [mock seed lacks this pairing]"}`
  );
}
if (sqlPairs.length === 0) console.log("  (none parsed — check the regex against 160)");

console.log(`\n${"=".repeat(72)}`);
console.log(
  `suppression only: no flag can be switched ON by this change.`
  + `\n${suppressed.length + sqlOnlySuppressed} flag(s) change state in total`
  + `${sqlOnlySuppressed > 0 ? " — the SQL-only pairs are a mock/Postgres divergence" : ""}`
);
console.log(`${"=".repeat(72)}\n`);
