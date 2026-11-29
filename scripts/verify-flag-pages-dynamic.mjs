#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A PAGE THAT READS A FLAG MUST NOT BE STATICALLY RENDERED
 * ═══════════════════════════════════════════════════════════════════════
 *  Flags are rows in Postgres and toggle at runtime with no deploy. That
 *  promise holds only if every page that reads one is rendered per request.
 *  A statically rendered page bakes its flag values in at BUILD time and then
 *  never changes — so the admin console would report a flag as off, the
 *  database would agree, and one page would keep behaving as though it were
 *  on until the next deploy. Nothing in the logs would explain it.
 *
 *  ⚠️  IT WORKS TODAY BY ACCIDENT, WHICH IS WHY THIS EXISTS.
 *
 *      `isEnabled` → `getConfig` → `getIdentity` → `await cookies()`, and a
 *      transitive cookie read is enough for Next to opt the route out of
 *      static rendering. So 14 flag-reading pages had no `force-dynamic`
 *      export and were nonetheless dynamic.
 *
 *      That is a correctness guarantee resting on an implementation detail
 *      three calls away. Cache `getConfig` globally — an obvious future
 *      optimisation, since the payload is identical for most callers — and
 *      those 14 pages silently become static with frozen flags. The failure
 *      would appear long after the change that caused it.
 *
 *  So: declare it. `export const dynamic = "force-dynamic"` costs nothing on
 *  a route that is already dynamic, and it states the requirement where the
 *  next person will see it.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = "src/app";

function pages(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) pages(full, out);
    else if (entry === "page.tsx") out.push(full);
  }
  return out;
}

const READS_FLAG = /\bisEnabled\s*\(|\bgetConfig\s*\(|\bisVerticalEnabled\s*\(/;
const DECLARES = /export\s+const\s+dynamic\s*=\s*["']force-dynamic["']/;

const offenders = [];
let checked = 0;

for (const file of pages(ROOT)) {
  const src = readFileSync(file, "utf8");
  if (!READS_FLAG.test(src)) continue;
  checked++;
  if (!DECLARES.test(src)) offenders.push(relative(process.cwd(), file));
}

console.log(`\n${checked} page(s) read a feature flag`);

if (offenders.length === 0) {
  console.log("✓ every one of them declares force-dynamic\n");
  process.exit(0);
}

console.log(`\n✗ ${offenders.length} do NOT declare force-dynamic:\n`);
for (const f of offenders) console.log(`  ${f}`);
console.log(
  "\nAdd `export const dynamic = \"force-dynamic\";`. These are dynamic today"
  + "\nonly because getConfig reads cookies three calls down — a guarantee that"
  + "\nvanishes the day anybody caches it.\n"
);
process.exit(1);
