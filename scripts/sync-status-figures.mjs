#!/usr/bin/env node
/**
 * Rewrite the measured figures in STATUS.md from the current tree.
 *
 * Hand-editing eight numbers after every slice is how `docs:verify` ends up
 * ignored, and the whole point of that check is that STATUS.md is the
 * canonical status rather than a summary somebody last touched in July.
 *
 * Reads the same counts `docs-verify.mjs` reports, then patches the table.
 * Run it, then run `docs:verify` — the checker stays the authority.
 */
import { readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();

function walk(dir, keep, out = []) {
  let entries;
  try { entries = readdirSync(dir); } catch { return out; }
  for (const e of entries) {
    const full = join(dir, e);
    let st; try { st = statSync(full); } catch { continue; }
    if (st.isDirectory()) { if (e !== "node_modules" && !e.startsWith(".")) walk(full, keep, out); }
    else if (keep(full)) out.push(full);
  }
  return out;
}

const migrations = walk(join(ROOT, "supabase", "migrations"), (f) => f.endsWith(".sql"));
const sql = migrations.map((f) => readFileSync(f, "utf8")).join("\n");
const count = (re) => (sql.match(re) ?? []).length;

/**
 * ⚠️  COUNT EXACTLY AS `docs-verify.mjs` DOES, INCLUDING THE PARTS THAT LOOK
 *     WRONG. Its own walk skips nothing under `src` — no dot-directory
 *     exclusion, no node_modules guard. Mine skipped both, reported two
 *     files fewer, and the checker immediately failed on the number this
 *     script had just written. A sync tool that disagrees with the verifier
 *     is worse than no sync tool: it makes the verifier look broken.
 *
 *     If that walk should exclude something, change it THERE and let this
 *     follow — the verifier is the authority, not this.
 */
function walkAll(dir, filter, acc = []) {
  let entries;
  try { entries = readdirSync(dir); } catch { return acc; }
  for (const e of entries) {
    const full = join(dir, e);
    let st; try { st = statSync(full); } catch { continue; }
    if (st.isDirectory()) walkAll(full, filter, acc);
    else if (filter(full)) acc.push(full);
  }
  return acc;
}

const tsFiles = walkAll(join(ROOT, "src"), (f) => /\.tsx?$/.test(f));
const tsLines = tsFiles.reduce((n, f) => n + readFileSync(f, "utf8").split("\n").length, 0);

const store = readFileSync(join(ROOT, "src", "lib", "db", "mock", "store.ts"), "utf8");
const tablesBlock = store.match(/const TABLES = \[([\s\S]*?)\] as const;/);

const measured = {
  migrations: migrations.length,
  tables: count(/create table (?:if not exists )?public\./g),
  functions: count(/create (?:or replace )?function public\./g),
  policies: count(/create policy /g),
  triggers: count(/create trigger /g),
  apiRoutes: walk(join(ROOT, "src", "app", "api"), (f) => f.endsWith("route.ts")).length,
  pages: walk(join(ROOT, "src", "app"), (f) => f.endsWith("page.tsx")).length,
  mockTables: tablesBlock ? (tablesBlock[1].match(/^\s*"[a-z_]+",/gm) ?? []).length : 0,
  tsFiles: tsFiles.length,
  tsLines,
};

const p = join(ROOT, "docs", "STATUS.md");
let text = readFileSync(p, "utf8");
const group = (n) => n.toLocaleString("en-US");

/** Replace the bold number in a named row, leaving its prose intact. */
function patchRow(label, value, extra) {
  const re = new RegExp(`(\\| ${label} \\| )\\*\\*[^*]+\\*\\*`);
  if (!re.test(text)) { console.log(`row not found: ${label}`); return; }
  text = text.replace(re, `$1**${extra ?? group(value)}**`);
  console.log(`  ${label.padEnd(26)} → ${extra ?? group(value)}`);
}

patchRow("Migrations", measured.migrations);
patchRow("Tables", measured.tables);
patchRow("DB functions", measured.functions);
patchRow("RLS policies", measured.policies);
patchRow("Triggers", measured.triggers);
patchRow("API route files", measured.apiRoutes);
patchRow("Pages", measured.pages);
patchRow("Mock CSV tables seeded", measured.mockTables);
patchRow("TypeScript files / lines", 0, `${group(measured.tsFiles)} / ${group(measured.tsLines)}`);

// The migration row carries a range in its third cell; keep it honest too.
text = text.replace(/\+\d+ \(020–\d+\)/, `+${measured.migrations - 19} (020–${measured.migrations})`);
// So does the "RLS enabled on all N" aside in the Tables row.
text = text.replace(/RLS enabled on all \d+/, `RLS enabled on all ${measured.tables}`);

writeFileSync(p, text);
console.log("\nSTATUS.md patched — now run `npm run docs:verify`, which stays the authority.");
