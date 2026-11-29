#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  AN IN-PLACE PATCH MUST SURVIVE A LATER FULL REWRITE
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  Found 10 Oct 2026 on Supabase QA: 248 patched `create_payment_order`'s
 *  body IN PLACE (`pg_temp.anchored_edit(fn, old, new)`) to close roster
 *  classes to outsiders; 267 later rewrote the function from its last FULL
 *  definition (190) and silently dropped the patch. `verify:redefinitions`
 *  compares full definitions only, so it said "no function silently lost
 *  behaviour". 268 restored it.
 *
 *  This check closes the blind spot: for every `anchored_edit('<fn>', $a$old$a$,
 *  $a$new$a$)` in any migration, every LATER migration that fully redefines
 *  `<fn>` (`create or replace function public.<fn>(`) must contain the lines
 *  the patch ADDED — unless a later migration re-applies the same patch (as
 *  268 does), in which case the latest of the two wins.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const DIR = join(process.cwd(), "supabase", "migrations");
const files = readdirSync(DIR).filter((f) => /^\d{3}_.*\.sql$/.test(f)).sort();
const num = (f) => Number(f.slice(0, 3));

const patches = []; // { fn, mig, added: string[] }
const fulls = [];   // { fn, mig, body }
for (const f of files) {
  const sql = readFileSync(join(DIR, f), "utf8");
  for (const m of sql.matchAll(/anchored_edit\(\s*'([a-z_0-9]+)'\s*,\s*\$a\$([\s\S]*?)\$a\$\s*,\s*\$a\$([\s\S]*?)\$a\$\s*\)/g)) {
    const [, fn, oldText, newText] = m;
    const oldLines = new Set(oldText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
    const added = newText.split(/\r?\n/).map((l) => l.trim())
      .filter((l) => l && !oldLines.has(l) && !l.startsWith("--"));
    if (added.length) patches.push({ fn, mig: num(f), file: f, added });
  }
  for (const m of sql.matchAll(/create or replace function public\.([a-z_0-9]+)\s*\(([\s\S]*?)\$\$\s*;/g)) {
    fulls.push({ fn: m[1], mig: num(f), file: f, body: m[2] });
  }
}

let problems = 0;
for (const p of patches) {
  // A later re-application of the same function's patch supersedes this one.
  const reapplied = patches.some((q) => q.fn === p.fn && q.mig > p.mig);
  for (const full of fulls.filter((x) => x.fn === p.fn && x.mig > p.mig)) {
    const missing = p.added.filter((line) => !full.body.includes(line));
    if (missing.length === 0) continue;
    const healedLater = patches.some((q) => q.fn === p.fn && q.mig > full.mig);
    if (reapplied && healedLater) {
      console.log(`  healed  ${p.fn}: ${full.file} dropped ${p.file}'s patch; a later migration re-applies it`);
      continue;
    }
    problems++;
    console.log(`  LOST    ${p.fn}: ${full.file} rewrote it without ${p.file}'s in-place patch:`);
    for (const line of missing.slice(0, 3)) console.log(`            missing: ${line.slice(0, 110)}`);
  }
}
console.log(`\n${patches.length} in-place patch(es), ${fulls.length} full definitions checked.`);
if (problems) { console.error(`✗ ${problems} in-place patch(es) lost to a later rewrite.`); process.exit(1); }
console.log("✓ every in-place patch survives the rewrites after it.");
