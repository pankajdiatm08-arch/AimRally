/**
 * ═══════════════════════════════════════════════════════════════════════
 *  IS THE RUNNING SERVER SERVING THE CODE ON DISK?
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  WHY THIS EXISTS. After editing `RoleSwitcher`, `/mentor/demand`
 *      reported the NEW label and `/mentor/verify` the OLD one — same code,
 *      same user, same request batch. I chased three wrong hypotheses (a
 *      nested layout, a missing `force-dynamic`, a second component) before
 *      instrumenting the element with temporary `data-debug-*` attributes
 *      and finding that `/mentor/verify`'s button carried **none of them**:
 *      Turbopack was serving a client chunk compiled before the edit, for
 *      that route only. `rm -rf .next` fixed both.
 *
 *      The cost was not the bug — there was no bug. It was forty minutes of
 *      reasoning about product code that was already correct.
 *
 *  ⚠️  WHAT IT CHECKS, AND WHY THAT IS THE HONEST CHECK. There is no way to
 *      ask a dev server "are you current?", so this compares timestamps:
 *      the newest source file under `src/` against the client chunks the
 *      running server is actually linking from a page. A chunk older than
 *      the newest source edit MIGHT be stale — Turbopack rebuilds per
 *      route, so a chunk for an untouched route is legitimately older.
 *
 *      So it reports rather than fails by default, and names what to do.
 *      `--strict` makes it an error for CI, where the build is fresh by
 *      construction and any staleness is real.
 *
 *  ⚠️  IT IS NOT A SUBSTITUTE FOR THE INSTRUMENTATION TRICK. If a negative
 *      result surprises you, render a temporary attribute and look for it:
 *      present-or-absent distinguishes "wrong logic" from "old code" in one
 *      request, and no amount of reading the source can.
 *
 *  Usage:
 *    node scripts/verify-fresh-chunks.mjs [--strict] [url]
 */
import { readdirSync, statSync, existsSync } from "node:fs";
import { join, extname } from "node:path";

const args = process.argv.slice(2);
const STRICT = args.includes("--strict");
const BASE = (args.find((a) => a.startsWith("http")) ?? process.env.BASE_URL ?? "http://127.0.0.1:3000")
  .replace(/\/$/, "");

/** The newest mtime under a directory, and which file it was. */
function newest(dir, exts, skip = new Set(["node_modules", ".next", ".git"]), reject = () => false) {
  let best = { at: 0, file: "" };
  const walk = (d) => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      if (skip.has(entry.name)) continue;
      const full = join(d, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (exts.length && !exts.includes(extname(entry.name))) continue;
      if (reject(entry.name)) continue;
      const at = statSync(full).mtimeMs;
      if (at > best.at) best = { at, file: full };
    }
  };
  walk(dir);
  return best;
}

/*
 * ⚠️  ONLY THE SOURCE THAT BECOMES A CLIENT CHUNK, AND NEVER A TEST FILE.
 *
 *     The first version compared against the newest file anywhere under
 *     `src/` — which was a `.test.ts` I had just written. Editing a test
 *     cannot stale a browser chunk, so every run would have reported
 *     staleness that meant nothing. A check that cries wolf gets switched
 *     off, which is the outcome this repo has already paid for once with
 *     the `.sr-only` clipping detector.
 */
const isTest = (f) => /\.test\.[tj]sx?$/.test(f);
const src = newest("src", [".ts", ".tsx", ".css"], new Set(["node_modules", ".next", ".git"]), isTest);
if (!src.file) {
  console.log("\n  ABORT — no source files found under src/.\n");
  process.exit(1);
}

console.log("\n═══ Is the server serving the code on disk? ═══\n");
console.log(`  newest source  ${new Date(src.at).toISOString()}  ${src.file.replace(/\\/g, "/")}`);

if (!existsSync(".next")) {
  console.log("\n  no .next/ — nothing built yet, so nothing can be stale.\n");
  process.exit(0);
}

/* Which chunks is the server actually linking? Ask a page. */
let html = "";
try {
  const res = await fetch(`${BASE}/`, { cache: "no-store" });
  html = await res.text();
} catch {
  console.log(`\n  ABORT — no server at ${BASE}. Start it, or pass a url.\n`);
  process.exit(1);
}

const linked = [...new Set(
  [...html.matchAll(/["'](\/_next\/static\/[^"']+\.(?:js|css))["']/g)].map((m) => m[1])
)];
console.log(`  chunks linked by /   ${linked.length}`);
if (linked.length === 0) {
  console.log("\n  ABORT — the page linked no static chunks; is this the right server?\n");
  process.exit(1);
}

/*
 * `/_next/static/chunks/x.js` maps to `.next/static/chunks/x.js` in a
 * production build; a dev server serves from `.next` too but the layout
 * differs by version, so a miss is reported rather than treated as stale.
 */
const suspect = [];
let checked = 0;
for (const url of linked) {
  /*
   * ⚠️  VENDOR CHUNKS ARE SUPPOSED TO BE OLD. `node_modules_*`,
   *     `turbopack-*` and the framework bundles do not rebuild when app
   *     source changes, so including them reported 21 "stale" chunks of
   *     which 20 were irrelevant — noise that would have buried the one
   *     that mattered.
   */
  if (/node_modules|turbopack-|next_dist/.test(url)) continue;
  const onDisk = join(".next", url.replace(/^\/_next\//, ""));
  if (!existsSync(onDisk)) continue;
  checked++;
  const at = statSync(onDisk).mtimeMs;
  if (at < src.at) {
    suspect.push({ url, at, behindMs: src.at - at });
  }
}

console.log(`  chunks found on disk ${checked}`);

if (checked === 0) {
  console.log(
    "\n  INCONCLUSIVE — none of the linked chunks resolved to a file under" +
    "\n  .next/. That is normal on some dev-server versions; this check can" +
    "\n  only speak about chunks it can stat.\n"
  );
  process.exit(0);
}

if (suspect.length === 0) {
  console.log("\n  ✓ every chunk this check can see is newer than the newest source edit.\n");
  process.exit(0);
}

console.log(`\n  ${suspect.length} chunk(s) predate the newest source edit:\n`);
for (const s of suspect.slice(0, 10)) {
  const mins = (s.behindMs / 60_000).toFixed(1);
  console.log(`    ${mins.padStart(7)} min behind   ${s.url}`);
}
console.log(
  "\n  This MAY be fine: Turbopack rebuilds per route, so a chunk for a" +
  "\n  route you have not opened since the edit is legitimately older." +
  "\n" +
  "\n  It is NOT fine if you are about to trust a negative result about a" +
  "\n  client component you just changed. In that case:" +
  "\n" +
  "\n      rm -rf .next   (and restart)" +
  "\n" +
  "\n  or render a temporary data-* attribute and check it arrives — an" +
  "\n  attribute that is present or absent separates wrong logic from old" +
  "\n  code in one request.\n"
);
process.exit(STRICT ? 1 : 0);
