#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WHERE IS EACH FLAG ACTUALLY READ?
 * ═══════════════════════════════════════════════════════════════════════
 *  `verify:flags` already answers a narrower question — "does any file
 *  mention this key" — and it passes today. That is not the same as "this
 *  switch does something", because a mention can be a seed row, a type, a
 *  console label or a test.
 *
 *  This classifies every flag by the KIND of surface that reads it:
 *
 *    rpc    a mock RPC gate (`v22Flag` / `v11FlagEnabled`) — the DB tier
 *    api    a route handler (`isEnabled` / `config.flags.X`)
 *    page   a server component that hides or 404s a screen
 *    ui     a client component branching on a prop derived from it
 *    sql    a migration's own kill switch
 *    —      nothing: the switch moves and no code notices
 *
 *  ⚠️  A FLAG READ ONLY BY `ui` IS WEAKER THAN IT LOOKS. Hiding a button
 *      is not a gate: the endpoint behind it still answers. Those are
 *      reported separately rather than counted as covered, because "the
 *      control disappeared" and "the action is refused" are different
 *      promises and only the second one survives a crafted request.
 *
 *  Read-only. Prints a table and exits non-zero only if a flag the seed
 *  marks `is_connected` has NO runtime reader at all.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";

const ROOT = process.cwd();
const SEED = join(ROOT, "src/lib/db/mock/store.ts");

// ── Every flag key the seed declares ──────────────────────────────────
const seed = readFileSync(SEED, "utf8");
/**
 * ⚠️  BOTH SEARCHES MUST START AFTER `const SEED_DATA`.
 *
 *     `feature_flags: [` and `flag_audit:` each appear TWICE in this file —
 *     once in the CSV table-schema block near the top, once in the seed
 *     rows much further down. Omitting the offset on the second search
 *     found the schema's `flag_audit` at ~10k while the seed's
 *     `feature_flags` is at ~59k, so the slice ran backwards and produced
 *     an empty string. The audit then reported "0 flags" and passed —
 *     a green result from parsing nothing.
 */
const seedStart = seed.indexOf("const SEED_DATA");
const start = seed.indexOf("  feature_flags: [", seedStart);
const end = seed.indexOf("\n  flag_audit:", start);
if (seedStart < 0 || start < 0 || end < 0 || end <= start) {
  console.error("Could not locate the feature-flag seed block — refusing to report on nothing.");
  process.exit(1);
}
const block = seed.slice(start, end);
const flags = [...block.matchAll(/\{\s*key:\s*"([^"]+)"([\s\S]*?)\},/g)].map((m) => ({
  key: m[1],
  connected: !/\bis_connected:\s*false\b/.test(m[2]),
  enabled: /\benabled:\s*true\b/.test(m[2]),
}));

// ── Collect sources, tagged by tier ───────────────────────────────────
const sources = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (["node_modules", ".next", ".git"].includes(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) { walk(full); continue; }
    const ext = extname(full);
    if (![".ts", ".tsx", ".sql"].includes(ext)) continue;
    if (/\.test\.tsx?$/.test(name)) continue;          // tests are not gates
    if (full === SEED) continue;                        // the seed is the flag itself
    const rel = relative(ROOT, full).replace(/\\/g, "/");
    sources.push({ rel, text: readFileSync(full, "utf8"), tier: tierOf(rel) });
  }
}
function tierOf(rel) {
  if (rel.startsWith("supabase/migrations/")) return "sql";
  if (rel.includes("/mock/rpc.ts")) return "rpc";
  if (rel.startsWith("src/app/api/")) return "api";
  if (/^src\/app\/.*page\.tsx$/.test(rel) || /^src\/app\/.*route\.ts$/.test(rel)) return "page";
  if (rel.startsWith("src/components/") || rel.startsWith("src/app/")) return "ui";
  return "lib";
}
walk(join(ROOT, "src"));
walk(join(ROOT, "supabase", "migrations"));

const ORDER = ["rpc", "api", "sql", "page", "lib", "ui"];

/**
 * ⚠️  A FLAG IS READ TWO WAYS AND THE FIRST VERSION OF THIS ONLY SAW ONE.
 *
 *     Quoted:          isEnabled("enableAssessments")
 *     Property access: config.flags.enableAssessments !== true
 *
 *     Matching only the quoted form reported `enableLearningNetworkBanner`
 *     and `enableLearningShares` as having NO reader anywhere — while the
 *     home page has literally `flags.enableLearningNetworkBanner === true`.
 *     Two false accusations, and the kind that get acted on: the obvious
 *     "fix" is to delete a flag that is load-bearing.
 */
const reads = (text, key) =>
  text.includes(`"${key}"`) ||
  text.includes(`'${key}'`) ||
  new RegExp(`\\bflags\\.${key}\\b`).test(text) ||
  new RegExp(`\\b${key}\\s*[:=]`).test(text);

const rows = flags.map((f) => {
  const tiers = new Set();
  for (const s of sources) if (reads(s.text, f.key)) tiers.add(s.tier);
  /**
   * ⚠️  A MIGRATION THAT MERELY SEEDS THE ROW IS NOT A GATE, AND THE FIRST
   *     VERSION OF THIS CHECK COULD NOT TELL THE DIFFERENCE.
   *
   *     It asked "does this file mention the key AND contain the words
   *     'raise exception' anywhere?" — which is true of almost every
   *     migration, since they all raise something. So
   *     `enableAutomaticPayoutRelease` and `enableMentorStandby` counted as
   *     SQL-enforced purely because the migrations that INSERT them also
   *     happen to raise elsewhere. Both are in fact unwired.
   *
   *     Now the key has to appear within 400 characters of the refusal, so
   *     proximity stands in for "this raise is about this flag".
   */
  if (tiers.has("sql")) {
    const near = new RegExp(
      `'${f.key}'[\\s\\S]{0,400}?(FEATURE_DISABLED|kill switch)` +
      `|(FEATURE_DISABLED|kill switch)[\\s\\S]{0,400}?'${f.key}'`, "i");
    if (!sources.some((s) => s.tier === "sql" && near.test(s.text))) tiers.delete("sql");
  }
  return { ...f, tiers: ORDER.filter((t) => tiers.has(t)) };
});

/**
 * `lib` counts as enforcing. A check inside `src/lib/**` is a SERVICE
 * check — server-side, reached by every caller — which is exactly the
 * seam this codebase routes everything through. Only `ui` is weak, because
 * hiding a control leaves the endpoint behind it answering.
 */
const enforcing = (r) => r.tiers.some((t) => ["rpc", "api", "sql", "page", "lib"].includes(t));

const dead = rows.filter((r) => r.tiers.length === 0);
const uiOnly = rows.filter((r) => r.tiers.length > 0 && !enforcing(r));
const enforced = rows.filter(enforcing);

// Guard against the failure this script already had once: parsing nothing
// and reporting success. A tree with no flags is a broken parse, not a pass.
if (rows.length < 50) {
  console.error(`Parsed only ${rows.length} flags — the seed has ~160. Refusing to report.`);
  process.exit(1);
}

console.log(`\nFlag audit over ${sources.length} source files — ${rows.length} flags\n`);
console.log(`  enforced server-side (rpc/api/sql/page) : ${enforced.length}`);
console.log(`  read only by UI or shared lib code      : ${uiOnly.length}`);
console.log(`  read by nothing at all                  : ${dead.length}\n`);

if (uiOnly.length) {
  console.log("Read only outside a server gate — hiding a control, not refusing the action:");
  for (const r of uiOnly) console.log(`  ${r.key.padEnd(40)} [${r.tiers.join(",")}]`);
  console.log("");
}
if (dead.length) {
  console.log("No reader anywhere. The switch moves and nothing happens:");
  for (const r of dead) {
    console.log(`  ${r.key.padEnd(40)} ${r.connected ? "MARKED CONNECTED" : "(honestly marked disconnected)"}`);
  }
  console.log("");
}

// Fail only on the dishonest case: claims to be connected, reads nowhere.
const lying = dead.filter((r) => r.connected);
if (lying.length) {
  console.error(`✗ ${lying.length} flag(s) marked connected with no reader at all.`);
  process.exit(1);
}
console.log("✓ Every flag claiming to be connected is read somewhere.\n");
