#!/usr/bin/env node
/**
 * Structural validator for the migration files.
 *
 * This does NOT execute SQL (no Postgres in this environment). It checks
 * the classes of error that are easy to make and painful to find:
 *   • unbalanced $$ dollar-quoted function bodies
 *   • unbalanced parentheses
 *   • statements not terminated with ;
 *   • references to tables/functions that no earlier migration defines
 *   • RLS enabled on a table with no policy (silent total lockout)
 */
import { readFileSync, readdirSync } from "fs";
import { join } from "path";

const DIR = join(process.cwd(), "supabase", "migrations");
const files = readdirSync(DIR).filter(f => f.endsWith(".sql")).sort();

let errors = 0, warnings = 0;
const fail = (f, m) => { errors++; console.log(`  ✗ [${f}] ${m}`); };
const warn = (f, m) => { warnings++; console.log(`  ⚠ [${f}] ${m}`); };

/**
 * ⚠️  THE ORDER MIGRATIONS APPLY IN, AND THE TWO WAYS IT CAN GO WRONG.
 *
 *     This file validated 220 migrations without ever checking the one
 *     property the whole forward-only scheme rests on: that the order they
 *     apply in is the order they were written in. `readdirSync().sort()` is a
 *     LEXICAL sort, and nothing asserted it matches the numeric one.
 *
 *  1. A NUMBERING HOLE. The tree currently skips 204 and 219. Today that is
 *     harmless. The day somebody creates `219_*.sql`, it sorts BEFORE an
 *     already-applied 220 — so a fresh rebuild runs it earlier than every
 *     existing database did, and the two diverge permanently. That is a
 *     forward-only violation that cannot be undone in production, and
 *     nothing would have reported it. A WARNING, not an error: the two
 *     existing holes are historical and failing the build on them would
 *     block every run while teaching nobody anything. The point is that the
 *     numbers are NAMED, so the next author does not fill one.
 *
 *  2. LEXICAL ORDER DIVERGING FROM NUMERIC ORDER. This is an ERROR, because
 *     it means the applied order is already wrong. Today every filename is
 *     zero-padded to three digits, so the two agree — but `1000_x.sql` sorts
 *     before `999_x.sql`, and the repository is at 222. This check fires
 *     before that lands rather than after, which is the whole difference
 *     between a one-line rename and an unrecoverable production divergence.
 */
{
  const numbered = files
    .map((f) => ({ f, n: /^(\d+)_/.exec(f) ? Number(/^(\d+)_/.exec(f)[1]) : null }))
    .filter((x) => x.n !== null);

  const byNumber = [...numbered].sort((a, b) => a.n - b.n);
  const lexicalOrder = numbered.map((x) => x.f).join("\n");
  const numericOrder = byNumber.map((x) => x.f).join("\n");

  if (lexicalOrder !== numericOrder) {
    const firstDiff = numbered.findIndex((x, i) => x.f !== byNumber[i].f);
    fail(
      numbered[firstDiff]?.f ?? "migrations",
      `filename order and numeric order DISAGREE from here. Migrations apply in ` +
      `filename order, so they are already applying out of authorship order. ` +
      `Pad the numbers to a common width.`,
    );
  }

  const dupes = new Map();
  for (const { f, n } of numbered) {
    if (!dupes.has(n)) dupes.set(n, []);
    dupes.get(n).push(f);
  }
  for (const [n, group] of dupes) {
    if (group.length > 1) {
      fail(group[1], `migration number ${n} is used by ${group.length} files: ${group.join(", ")}`);
    }
  }

  const present = new Set(numbered.map((x) => x.n));
  const holes = [];
  for (let i = byNumber[0].n; i <= byNumber[byNumber.length - 1].n; i++) {
    if (!present.has(i)) holes.push(i);
  }
  if (holes.length) {
    warn(
      "migrations",
      `numbering hole(s): ${holes.join(", ")}. Do NOT fill them — a new file at ` +
      `a skipped number sorts BEFORE migrations already applied in production, ` +
      `so a fresh database would apply it in a different order than an existing ` +
      `one. Take the next free number above ${byNumber[byNumber.length - 1].n}.`,
    );
  }
}

const definedTables = new Set();
const definedFuncs  = new Set();
const rlsEnabled    = new Set();
const hasPolicy     = new Set();

/**
 * V17: every index this migration set explicitly CREATEs, gathered in a first
 * pass so the DROP INDEX guard below can tell a real index from one Postgres
 * created to back a constraint.
 *
 * ⚠️  Why this guard exists. V16 shipped
 *       drop index if exists volume_tiers_min_learners_key;
 *     against an index created by an inline `unique (min_learners)`. Postgres
 *     refuses to drop a constraint-backed index directly, and IF EXISTS does
 *     NOT suppress that error — it only covers "does not exist". Inside the
 *     runner's ON_ERROR_STOP transaction this aborted migration 031 and
 *     blocked 032–106. Structural validation passed it: it is well-formed
 *     SQL that is simply illegal against a real schema, which is exactly the
 *     class only a live run reveals.
 *
 *     An earlier release shipped the sibling of this bug —
 *     `drop index if exists idx_one_open_submission` naming an index that
 *     never existed, a silent no-op. One rule catches both.
 */
const createdIndexes = new Set();
for (const f of files) {
  const sql = readFileSync(join(DIR, f), "utf8").replace(/--[^\n]*/g, "");
  for (const m of sql.matchAll(
    /create\s+(?:unique\s+)?index\s+(?:concurrently\s+)?(?:if\s+not\s+exists\s+)?([\w.]+)/gi
  )) createdIndexes.add(m[1].replace(/^public\./, ""));
}

/** Postgres auto-names constraint-backed indexes with these suffixes. */
const CONSTRAINT_INDEX_SUFFIX = /_key$|_pkey$|_excl$/;

// Postgres built-ins and Supabase-provided objects we should not flag
const KNOWN = new Set([
  "auth.users", "auth.uid", "now", "gen_random_uuid", "coalesce", "array_agg",
  "json_build_object", "exists", "lower", "trim", "length", "concat",
]);

console.log("\nValidating migrations in", DIR, "\n");

for (const f of files) {
  const sql = readFileSync(join(DIR, f), "utf8");

  // ── strip comments so they don't skew counts ──
  const code = sql
    .replace(/--[^\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "");

  // ── dollar-quote balance ──
  const dollars = (code.match(/\$\$/g) || []).length;
  if (dollars % 2 !== 0) fail(f, `unbalanced $$ blocks (found ${dollars})`);

  // ── paren balance (outside dollar-quoted bodies) ──
  const outside = code.split(/\$\$[\s\S]*?\$\$/).join(" ");
  const open = (outside.match(/\(/g) || []).length;
  const close = (outside.match(/\)/g) || []).length;
  if (open !== close) fail(f, `unbalanced parentheses: ${open} open, ${close} close`);

  // ── every statement terminated ──
  const trimmed = code.trim();
  if (trimmed && !trimmed.endsWith(";")) fail(f, "file does not end with ';'");

  // ── collect definitions ──
  for (const m of code.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?([\w.]+)/gi))
    definedTables.add(m[1].replace(/^public\./, ""));
  for (const m of code.matchAll(/create\s+(?:or\s+replace\s+)?function\s+([\w.]+)/gi))
    definedFuncs.add(m[1].replace(/^public\./, ""));
  for (const m of code.matchAll(/alter\s+table\s+([\w.]+)\s+enable\s+row\s+level\s+security/gi))
    rlsEnabled.add(m[1].replace(/^public\./, ""));
  for (const m of code.matchAll(/create\s+policy\s+[\w]+\s+on\s+([\w.]+)/gi))
    hasPolicy.add(m[1].replace(/^public\./, ""));

  // ── references to tables ──
  const refs = new Set();
  for (const m of code.matchAll(/references\s+([\w.]+)\s*\(/gi))
    refs.add(m[1].replace(/^public\./, ""));
  for (const t of refs) {
    if (t === "auth.users") continue;
    if (!definedTables.has(t)) fail(f, `references undefined table "${t}"`);
  }

  // ── trigger functions must exist ──
  for (const m of code.matchAll(/execute\s+function\s+([\w.]+)/gi)) {
    const fn = m[1].replace(/^public\./, "");
    if (!definedFuncs.has(fn)) fail(f, `trigger uses undefined function "${fn}"`);
  }

  // ── V17 FIX: this used to live nested inside the trigger-function loop
  //     above, sharing its closing brace — so a migration file with ZERO
  //     `execute function` matches (no triggers) never ran this check at
  //     all, silently. Promoted to run once per file, unconditionally,
  //     which is what "one rule catches both bugs of this family" requires. ──
  // ── DROP INDEX must target an index we actually created ──────────
  for (const m of code.matchAll(
    /drop\s+index\s+(?:concurrently\s+)?(?:if\s+exists\s+)?([\w.]+)\s*;/gi
  )) {
    const name = m[1].replace(/^public\./, "");
    if (createdIndexes.has(name)) continue;

    if (CONSTRAINT_INDEX_SUFFIX.test(name)) {
      fail(f,
        `drop index "${name}" targets a CONSTRAINT-BACKED index. Postgres ` +
        `refuses this and IF EXISTS does not suppress it, so the migration ` +
        `aborts. Use: alter table ... drop constraint if exists ${name};`);
    } else {
      warn(f,
        `drop index "${name}" has no matching CREATE INDEX in the migration ` +
        `history — this is a silent no-op unless the index is created outside ` +
        `these files.`);
    }
  }

  console.log(`  · ${f} — ${sql.split("\n").length} lines checked`);
}

// ── RLS without policy = total lockout ──
for (const t of rlsEnabled) {
  if (!hasPolicy.has(t)) {
    warn("rls", `table "${t}" has RLS enabled but no policy — everything is denied. ` +
                `Intentional only if all access goes through security-definer RPCs.`);
  }
}

console.log(`\nDefined: ${definedTables.size} tables, ${definedFuncs.size} functions`);
console.log(`RLS enabled on ${rlsEnabled.size} tables, policies on ${hasPolicy.size}`);
console.log(`\n${errors === 0 ? "✓" : "✗"} ${errors} error(s), ${warnings} warning(s)\n`);
process.exit(errors > 0 ? 1 : 0);
