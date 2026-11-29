#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  SEQUENTIAL SCHEMA SIMULATION
 * ═══════════════════════════════════════════════════════════════════════
 *  `verify:migrations` checks each file in isolation. Its own comment names
 *  what it cannot reach:
 *
 *      "well-formed SQL that is simply illegal against a real schema,
 *       which is exactly the class only a live run reveals"
 *
 *  That class has cost this project once already: V16's
 *  `drop index if exists volume_tiers_min_learners_key` aborted 031 and
 *  blocked 032–106.
 *
 *  This replays the migrations IN ORDER against a model of the schema as it
 *  evolves, and reports statements that would abort the run.
 *
 * ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  WHAT THIS DELIBERATELY DOES NOT CHECK, AND WHY
 * ═══════════════════════════════════════════════════════════════════════
 *  The first version of this script also checked function arity and
 *  CREATE-OR-REPLACE signature drift. It reported ~40 errors and almost
 *  every one was wrong, for one root reason:
 *
 *      POSTGRES KEYS A FUNCTION BY (NAME, ARGUMENT TYPES), NOT BY NAME.
 *
 *  Overloads are legal and this codebase uses them — `112_has_scope_arity_fix`
 *  exists precisely because `has_scope(text)` and `has_scope(uuid, text)`
 *  are two different functions. A name-keyed model reports every overload
 *  as a conflict. `returns table (...)` compounded it: the column list
 *  parses as a parameter list unless you handle the clause properly.
 *
 *  Doing that soundly needs type-aware signature parsing — a real parser,
 *  or a real database. Regex is the wrong tool and a checker that cries
 *  wolf gets switched off and then catches nothing at all. So those checks
 *  are gone rather than left noisy.
 *
 *  WHAT REMAINS is only what an ordered replay can know for certain:
 *    · alter / index / policy / trigger / insert against a table no
 *      earlier migration has created
 *    · a second `create table` for a name already taken
 *    · two policies, or two triggers, sharing a name on one table
 *
 *  Each aborts a migration run. None of them needs to know a type.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { readFileSync, readdirSync } from "fs";
import { join } from "path";

const DIR = join(process.cwd(), "supabase", "migrations");
const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();

let errors = 0;
const fail = (f, m) => { errors++; console.log(`  ✗ [${f}] ${m}`); };

/** Comments and dollar-quoted bodies removed — DDL lives outside them. */
const ddlOnly = (sql) => sql
  .replace(/--[^\n]*/g, "")
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/\$\$[\s\S]*?\$\$/g, " $BODY$ ");

const bare = (n) => n.replace(/^public\./i, "").toLowerCase();

/**
 * Provided by Postgres or Supabase, never created by our files.
 *
 * `storage.buckets` earned its place here the honest way: the first run of
 * this script flagged 074's insert into it, which is a real table in every
 * Supabase project and simply absent from this list.
 */
const EXTERNAL = new Set([
  "auth.users", "auth.sessions", "auth.identities",
  "storage.buckets", "storage.objects",
  "cron.job", "net.http_request_queue",
]);

const tables = new Set();
const policies = new Set();
const triggers = new Set();

console.log(`\nReplaying ${files.length} migrations against a simulated schema\n`);

for (const file of files) {
  const ddl = ddlOnly(readFileSync(join(DIR, file), "utf8"));

  // A TEMP table lives for its own migration's session only — 230 builds one
  // to carry function bodies across its steps and drops it at the end. It
  // may be written to within the file, and it is not part of the schema, so
  // it is neither counted nor visible to later files. (This rule was missing
  // and failed the replay on 230, which applies cleanly on real Postgres.)
  const temps = new Set(
    [...ddl.matchAll(/create\s+(?:temp|temporary)\s+table\s+(?:if\s+not\s+exists\s+)?([\w.]+)/gi)].map((m) => bare(m[1])),
  );

  // CREATE TABLE first, so a table created and used in the same file is fine.
  for (const m of ddl.matchAll(/create\s+table\s+(if\s+not\s+exists\s+)?([\w.]+)/gi)) {
    const name = bare(m[2]);
    if (tables.has(name) && !m[1]) {
      fail(file, `create table "${name}" — already created earlier. Postgres aborts without IF NOT EXISTS.`);
    }
    tables.add(name);
  }

  for (const [re, label] of [
    [/alter\s+table\s+(?:if\s+exists\s+)?([\w.]+)/gi, "alter table"],
    [/create\s+(?:unique\s+)?index\s+(?:concurrently\s+)?(?:if\s+not\s+exists\s+)?[\w.]+\s+on\s+([\w.]+)/gi, "create index on"],
    [/create\s+policy\s+[\w]+\s+on\s+([\w.]+)/gi, "create policy on"],
    [/insert\s+into\s+([\w.]+)/gi, "insert into"],
  ]) {
    for (const m of ddl.matchAll(re)) {
      const raw = m[1].toLowerCase();
      const name = bare(m[1]);
      if (EXTERNAL.has(raw) || EXTERNAL.has(name) || name.includes("(")) continue;
      if (!tables.has(name) && !temps.has(name)) {
        fail(file, `${label} "${name}" — no earlier migration creates that table. This aborts the run.`);
      }
    }
  }

  for (const m of ddl.matchAll(/create\s+policy\s+([\w]+)\s+on\s+([\w.]+)/gi)) {
    const key = `${bare(m[2])}:${m[1].toLowerCase()}`;
    const dropped = new RegExp(`drop\\s+policy\\s+if\\s+exists\\s+${m[1]}\\s+on`, "i").test(ddl);
    if (policies.has(key) && !dropped) {
      fail(file, `policy "${m[1]}" already exists on "${bare(m[2])}" — add a drop policy if exists first.`);
    }
    policies.add(key);
  }

  for (const m of ddl.matchAll(/create\s+trigger\s+([\w]+)[\s\S]{0,160}?\s+on\s+([\w.]+)/gi)) {
    const key = `${bare(m[2])}:${m[1].toLowerCase()}`;
    const dropped = new RegExp(`drop\\s+trigger\\s+if\\s+exists\\s+${m[1]}\\s+on`, "i").test(ddl);
    if (triggers.has(key) && !dropped) {
      fail(file, `trigger "${m[1]}" already exists on "${bare(m[2])}" — add a drop trigger if exists first.`);
    }
    triggers.add(key);
  }
}

console.log(`Simulated ${tables.size} tables, ${policies.size} policies, ${triggers.size} triggers`);
console.log(`\n${errors === 0 ? "✓" : "✗"} ${errors} error(s)\n`);

if (errors === 0) {
  console.log("No statement aborts the run on the checks an ordered replay can make.");
  console.log("⚠️  NOT a substitute for applying these to real Postgres. RLS behaviour,");
  console.log("    trigger logic, check constraints and function bodies are all");
  console.log("    unreachable from here — and none of them has ever been executed.\n");
}
process.exit(errors > 0 ? 1 : 0);
