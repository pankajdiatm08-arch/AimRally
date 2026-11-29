#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  IS `is_connected` TELLING THE TRUTH?
 * ═══════════════════════════════════════════════════════════════════════
 *  The admin console greys out four controls for a flag marked
 *  `is_connected = false` and badges it "no workflow behind it yet". That
 *  badge is a claim about the codebase, and nothing verifies it.
 *
 *  ⚠️  MENTIONING A FLAG IS NOT READING IT, AND THE FIRST VERSION OF THIS
 *      SCRIPT CONFLATED THE TWO. It reported all 20 as mislabelled, because
 *      every flag appears in the migrations that INSERT the flag rows
 *      (003, 034, 039, 044, 088, 133 and friends). Declaring a switch is not
 *      wiring a switch, and a checker that cannot tell them apart says
 *      everything is wired — which is the least useful possible answer.
 *
 *      So each occurrence is classified by its own line: a line that reads
 *      the flag (`isEnabled`, `feature_flag_for_user`, `flags.x`) counts as
 *      wiring; a line that writes the registry (`insert`, `update`,
 *      `values`, `on conflict`) does not.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

function parseCsv(text) {
  const rows = [];
  let row = [], field = "", inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false; }
      else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else if (c !== "\r") field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const rows = parseCsv(readFileSync("mock-data/feature_flags.csv", "utf8")).filter((r) => r.length > 1);
const head = rows[0];
const col = (n) => head.indexOf(n);
const flags = rows.slice(1).map((r) => ({
  key: r[col("key")],
  connected: String(r[col("is_connected")]).toLowerCase() !== "false",
  lifecycle: r[col("lifecycle")] ?? "",
  guardrail: String(r[col("is_guardrail")]).toLowerCase() === "true",
  enabled: String(r[col("enabled")]).toLowerCase() === "true",
}));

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

const isTest = (f) => /\.test\.[tj]sx?$/.test(f);
const isSeed = (f) => f.includes(join("src", "lib", "db", "mock", "store.ts"));

const appFiles = walk("src", (f) => /\.[tj]sx?$/.test(f) && !isTest(f) && !isSeed(f));
const sqlFiles = walk(join("supabase", "migrations"), (f) => f.endsWith(".sql"));

const corpus = [
  ...appFiles.map((f) => ({ f, kind: "app", lines: stripComments(readFileSync(f, "utf8")).split("\n") })),
  ...sqlFiles.map((f) => ({ f, kind: "sql", lines: readFileSync(f, "utf8").split("\n") })),
];

/**
 * ⚠️  DO NOT ENUMERATE THE READER FUNCTIONS. The first attempt listed
 *     `isEnabled`, `feature_flag_for_user` and friends, and reported nine
 *     flags as dead that are read perfectly well through
 *     `flagOnForMe(...)`, `credentialFlagEnabled(...)`,
 *     `data.config.flagForUser(...)`, a direct `rows("feature_flags").find`,
 *     and — worst for a pattern list — a key computed and returned as a
 *     string before being passed to a reader. Any list of helper names will
 *     be incomplete the next time somebody adds one.
 *
 *     The rule that cannot miss: in APPLICATION code, a flag key appearing
 *     anywhere outside a comment is a use. Nobody types a flag key into a
 *     component for decoration.
 *
 *     Migrations are different — they legitimately DECLARE flags — so those
 *     keep the line-level classification.
 */
// A declaration, not a `const` arrow: this is used above, and `const` has no
// hoisting — the same temporal-dead-zone trap that a Zod schema in this repo
// hit last week.
function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, " ")          // block and JSX comments
    .split("\n")
    .map((l) => l.replace(/\/\/.*$/, ""))        // line comments
    .filter((l) => !l.trim().startsWith("*"))    // jsdoc continuation
    .join("\n");
}

/**
 * In SQL the test is inverted: a flag must be READ by name to count.
 *
 * ⚠️  LISTING A FLAG IS NOT USING IT, AND WHOLE MIGRATIONS EXIST ONLY TO
 *     LIST THEM. `044_flag_console_backfill`, `088_feature_flag_truth_
 *     alignment`, `039_flag_audience_follows_master` and
 *     `133_..._standby` set metadata — label, category, risk, connectedness
 *     — for dozens of keys at a time. Counting those as wiring reported 17
 *     of the 20 as live, every hit landing in one of those four files,
 *     which is how the mistake showed itself.
 *
 *     Only a call that asks the flag a question counts.
 */
const SQL_READS = [
  /feature_flag_for_user\s*\(/i,
  /feature_flags_for_current_user/i,
  /flag_enabled\s*\(/i,
  // ⚠️  ADDED AFTER A FALSE POSITIVE. `enableAutomaticPayoutRelease` was
  //     reported as "marked connected but never read"; it is read in
  //     127_refund_and_payout_rules.sql via `flag_on_for_me`, which was not
  //     in this list. That is the third time an enumerated pattern list has
  //     been wrong in this one audit — if a fourth helper appears, prefer
  //     widening this to "any call whose argument is the key".
  /flag_on_for_me\s*\(/i,
  /\bselect\s+enabled\b[\s\S]*\bfeature_flags\b/i,
];

const audit = flags.map((flag) => {
  const reads = [], declares = [];
  for (const { f, kind, lines } of corpus) {
    lines.forEach((line, i) => {
      if (!line.includes(flag.key)) return;
      const where = `${relative(process.cwd(), f)}:${i + 1}`;
      // Application code: any non-comment occurrence is a use.
      // Migrations: only a line that asks the flag a question counts.
      if (kind === "app") reads.push(where);
      else if (SQL_READS.some((re) => re.test(line))) reads.push(where);
      else declares.push(where);
    });
  }
  return { ...flag, reads, declares, mentions: [] };
});

const notConnected = audit.filter((f) => !f.connected);
const wronglyDead = notConnected.filter((f) => f.reads.length > 0);
const trulyDead = notConnected.filter((f) => f.reads.length === 0);
const wronglyLive = audit.filter((f) => f.connected && f.reads.length === 0);

console.log(`${flags.length} flags · ${notConnected.length} badged "not connected — no workflow behind it yet"`);
console.log(`scanned ${corpus.length} files (application code + migrations; seed, CSV, tests and scripts excluded)\n`);

console.log("═".repeat(74));
console.log(`BADGE IS TRUE — nothing reads them: ${trulyDead.length}`);
console.log("═".repeat(74));
for (const f of trulyDead) {
  console.log(`  ${f.key.padEnd(38)} ${f.lifecycle}${f.guardrail ? " · guardrail" : ""}` +
    (f.mentions.length ? `  (${f.mentions.length} non-reading mention(s))` : ""));
}

console.log(`\n${"═".repeat(74)}`);
console.log(`BADGE IS WRONG — the code actually reads them: ${wronglyDead.length}`);
console.log("═".repeat(74));
if (!wronglyDead.length) console.log("  (none)");
for (const f of wronglyDead) {
  console.log(`\n  ${f.key}   [${f.lifecycle}${f.guardrail ? ", guardrail" : ""}, enabled=${f.enabled}]`);
  for (const r of f.reads.slice(0, 5)) console.log(`      reads: ${r}`);
  if (f.reads.length > 5) console.log(`      …and ${f.reads.length - 5} more`);
}

console.log(`\n${"═".repeat(74)}`);
console.log(`MARKED CONNECTED BUT NEVER READ: ${wronglyLive.length}`);
console.log("═".repeat(74));
if (!wronglyLive.length) console.log("  (none)");
for (const f of wronglyLive) console.log(`  ${f.key.padEnd(38)} ${f.lifecycle}, enabled=${f.enabled}`);

console.log(`\n${"═".repeat(74)}`);
console.log(`${trulyDead.length} genuinely unbuilt · ${wronglyDead.length} badged dead but live · ${wronglyLive.length} badged live but dead`);
