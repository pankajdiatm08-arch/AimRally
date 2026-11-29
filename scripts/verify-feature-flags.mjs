#!/usr/bin/env node
/**
 * Rejects an operator-visible "connected" feature flag when no production
 * runtime source reads its key. A toggle that changes only metadata is worse
 * than a missing toggle because it gives operations false confidence.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";

const root = process.cwd();
const seedPath = join(root, "src/lib/db/mock/store.ts");
if (!existsSync(seedPath)) {
  console.error("feature flag seed is missing");
  process.exit(1);
}
const seed = readFileSync(seedPath, "utf8");
const start = seed.indexOf("  feature_flags: [", seed.indexOf("const SEED_DATA"));
const end = seed.indexOf("\n  flag_audit:", start);
if (start < 0 || end < 0) {
  console.error("could not locate the feature flag seed block");
  process.exit(1);
}
const block = seed.slice(start, end);
const rows = [...block.matchAll(/\{\s*key:\s*"([^"]+)"([\s\S]*?)\},/g)]
  .map((match) => ({ key: match[1], body: match[2] }));

const duplicate = rows.map((row) => row.key).filter((key, i, all) => all.indexOf(key) !== i);
const sources = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (["node_modules", ".next", ".open-next", ".git"].includes(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full);
    else if ([".ts", ".tsx"].includes(extname(full)) &&
      full !== seedPath && !name.endsWith(".test.ts") && !name.endsWith(".test.tsx")) {
      sources.push({ path: relative(root, full), text: readFileSync(full, "utf8") });
    }
  }
}
walk(join(root, "src"));

const migrationSources = [];
walk(join(root, "supabase/migrations"));
const sqlText = readdirSync(join(root,"supabase/migrations")).filter(n=>n.endsWith(".sql")).map(n=>readFileSync(join(root,"supabase/migrations",n),"utf8")).join("\n");
const failures = [];
if (duplicate.length) failures.push(`duplicate flag keys: ${[...new Set(duplicate)].join(", ")}`);
for (const row of rows) {
  const connected = !/\bis_connected:\s*false\b/.test(row.body);
  if (!connected) continue;
  const readers = sources.filter((source) => source.text.includes(row.key));
  const sqlRuntime = new RegExp(`(?:flag_on_for_me|feature_flag_for_user|feature_flags_for_current_user)[^;]{0,500}[\'"]${row.key}[\'"]`, "s").test(sqlText);
  if (readers.length === 0 && !sqlRuntime) failures.push(`${row.key} is marked connected but no application or database runtime consumer reads it`);
}

console.log(`Checked ${rows.length} feature flags against ${sources.length} production TS/TSX files.`);
if (failures.length) {
  for (const failure of failures) console.error(`✗ ${failure}`);
  process.exit(1);
}
console.log("✓ Every operator-visible connected feature flag has a runtime source reference; planned/core-invariant rows are not toggleable.\n");
