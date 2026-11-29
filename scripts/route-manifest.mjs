#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WHAT ROUTES EXIST, AND WHAT CHANGED SINCE THE LAST RELEASE
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  THIS EXISTS BECAUSE I USED A BUILD NUMBER AS ROUTE EVIDENCE AND IT
 *      WAS NOT ONE.
 *
 *      I reported "99/99 pages" from the Next build as though it proved no
 *      routes had been lost. It proves nothing of the sort: 99 is the
 *      static-generation count, and this tree has 121 `page.tsx` files —
 *      most are `force-dynamic` and never appear in that number. The two
 *      figures were never comparable.
 *
 *      Raised by the owner's reviewer, who was right to refuse the number
 *      rather than accept a plausible-looking one. A manifest removes the
 *      ambiguity instead of arguing about it.
 *
 *  Usage:
 *    node scripts/route-manifest.mjs            report the diff
 *    node scripts/route-manifest.mjs --write    accept the current tree
 *    node scripts/route-manifest.mjs --check    exit 1 if anything was REMOVED
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();
const BASELINE = join(ROOT, "docs/route-manifest.json");
const WRITE = process.argv.includes("--write");
const CHECK = process.argv.includes("--check");

/**
 * Route groups `(marketing)` do not appear in the URL, and `[id]` does.
 * Normalising here means a refactor that only moves a page between groups
 * reports as no change, which is exactly right.
 */
function routeOf(fileRel) {
  const url = "/" + fileRel
    .replace(/\\/g, "/")
    .replace(/\/(page|route)\.tsx?$/, "")
    .replace(/\(.*?\)\//g, "")
    .replace(/^\/+/, "");
  return url === "/" ? "/" : url.replace(/\/$/, "");
}

function collect() {
  const pages = new Set();
  const apis = new Set();

  (function walk(dir) {
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) {
      if (["node_modules", ".next", ".git"].includes(name)) continue;
      const full = join(dir, name);
      if (statSync(full).isDirectory()) { walk(full); continue; }

      const rel = relative(join(ROOT, "src/app"), full);
      if (/(^|[\\/])page\.tsx?$/.test(name)) pages.add(routeOf(rel));
      if (/(^|[\\/])route\.tsx?$/.test(name)) apis.add(routeOf(rel));
    }
  })(join(ROOT, "src/app"));

  return {
    generatedAt: new Date().toISOString(),
    pages: [...pages].sort(),
    apiRoutes: [...apis].sort(),
  };
}

const current = collect();

if (WRITE || !existsSync(BASELINE)) {
  writeFileSync(BASELINE, JSON.stringify(current, null, 2) + "\n", "utf8");
  console.log(`\n  wrote docs/route-manifest.json`);
  console.log(`  ${current.pages.length} pages · ${current.apiRoutes.length} API routes\n`);
  process.exit(0);
}

const previous = JSON.parse(readFileSync(BASELINE, "utf8"));
const diff = (before = [], after = []) => ({
  added: after.filter((r) => !before.includes(r)),
  removed: before.filter((r) => !after.includes(r)),
});

const pages = diff(previous.pages, current.pages);
const apis = diff(previous.apiRoutes, current.apiRoutes);

console.log(`\n  baseline  ${previous.generatedAt}`);
console.log(`  now       ${current.generatedAt}`);
console.log(`  pages     ${previous.pages.length} → ${current.pages.length}`);
console.log(`  api       ${previous.apiRoutes.length} → ${current.apiRoutes.length}\n`);

const show = (label, list) => {
  if (list.length === 0) return;
  console.log(`  ${label}`);
  for (const r of list) console.log(`    ${r}`);
  console.log("");
};

show("pages ADDED", pages.added);
show("pages REMOVED", pages.removed);
show("api ADDED", apis.added);
show("api REMOVED", apis.removed);

if (pages.added.length + pages.removed.length + apis.added.length + apis.removed.length === 0) {
  console.log("  no route changes\n");
}

/**
 * ⚠️  ONLY A REMOVAL FAILS. Adding routes is ordinary work; losing one is
 *     how a refactor silently deletes a screen somebody depends on — and
 *     it is the question the build number could not answer.
 */
if (CHECK && (pages.removed.length > 0 || apis.removed.length > 0)) {
  console.error(
    `  ✗ ${pages.removed.length + apis.removed.length} route(s) REMOVED since the baseline.\n` +
    `    If deliberate, accept it explicitly: npm run routes:accept\n`
  );
  process.exit(1);
}
