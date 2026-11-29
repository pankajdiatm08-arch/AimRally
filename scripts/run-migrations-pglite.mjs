#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  RUN EVERY MIGRATION AGAINST REAL POSTGRES — NO DOCKER, NO SERVER, NO CLOUD
 * ═══════════════════════════════════════════════════════════════════════
 *  PGlite is Postgres itself compiled to WebAssembly. Not a reimplementation,
 *  not a parser, not a mock: the actual server code, running in this Node
 *  process. It executes plpgsql bodies, fires triggers, enforces CHECK
 *  constraints and applies RLS.
 *
 *  This is the gate the whole project has been stuck behind. Every previous
 *  offline tool — `verify:migrations` (structure), `verify:sql` (statement
 *  syntax), the RLS simulation (a model of the policies) — was an
 *  approximation built because a real engine was assumed to be unavailable.
 *  It was not.
 *
 *  ⚠️  WHAT THIS IS NOT. PGlite is single-connection and single-user, so it
 *      cannot prove anything about concurrency, connection pooling, or how
 *      Supabase's own auth schema behaves. And Supabase-specific objects have
 *      to be SHIMMED below, which means the shim's fidelity is now part of
 *      the result: if `auth.uid()` here behaves differently from the real
 *      one, every policy that depends on it is being tested against my
 *      assumption rather than against Supabase.
 *
 *      So a clean run means: the SQL is valid, the objects resolve, the
 *      plpgsql compiles, and the constraints hold. It does not mean deployed.
 *
 *  Usage:
 *    node scripts/run-migrations-pglite.mjs            # all, stop at first error
 *    node scripts/run-migrations-pglite.mjs --keep     # continue after errors
 *    node scripts/run-migrations-pglite.mjs --to 100   # up to migration 100
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
/**
 * ⚠️  THE EXTENSIONS ARE NOT OPTIONAL AND ARE NOT COSMETIC.
 *
 *     `pgcrypto` supplies `digest()`, which this codebase uses for the sha256
 *     question and query fingerprints in migrations 065, 077 and 082 — those
 *     are dedupe keys, so without it those functions do not compile. `pg_trgm`
 *     backs the fuzzy-search indexes.
 *
 *     PGlite bundles both but does NOT load them by default, so the first run
 *     failed on `extension "pgcrypto" is not available` — which reads like a
 *     missing dependency and is actually a missing import.
 */
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
// One copy of the shim, shared with the bisect tool and the Cucumber harness.
// It used to live inline here and be lifted out by regex, which is a shim that
// can silently differ between the tool reporting success and the tool
// explaining failure.
import { PGLITE_SHIM } from "./pglite-shim.mjs";

const DIR = "supabase/migrations";
const keepGoing = process.argv.includes("--keep");
const upTo = (() => {
  const i = process.argv.indexOf("--to");
  return i >= 0 ? Number(process.argv[i + 1]) : Infinity;
})();

/*
 * ⚠️  THE SHARED SHIM, NOT A LOCAL COPY (found 9 Oct 2026). This file used to
 *     import PGLITE_SHIM and then execute its OWN older inline copy, whose
 *     auth.users had no raw_user_meta_data — so every migration proof that
 *     inserts a user (223's, 254's fixture probe) failed at setup, downgraded
 *     itself to a NOTICE this runner never printed, and the file still read
 *     "ok". Notices are now printed, and SKIPPED ones are counted below.
 */

const db = await PGlite.create({ extensions: { pgcrypto, pg_trgm } });

console.log("\nReal Postgres, in-process:");
console.log(`  ${(await db.query("select version()")).rows[0].version.split(",")[0]}\n`);

try {
  await db.exec(PGLITE_SHIM);
  console.log("  shim applied: auth.uid(), auth.jwt(), roles, auth.users\n");
} catch (e) {
  console.error(`  SHIM FAILED — nothing below is meaningful:\n  ${e.message}`);
  process.exit(1);
}

const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort()
  .filter((f) => Number(f.slice(0, 3)) <= upTo);

const failures = [];
const skipped = [];
let applied = 0;

for (const file of files) {
  const sql = readFileSync(join(DIR, file), "utf8");
  try {
    /**
     * ⚠️  ONE `exec` PER FILE, NOT PER STATEMENT. PGlite runs a multi-statement
     *     exec in a single implicit transaction, which is how a migration is
     *     meant to apply — all of it or none. Splitting into statements would
     *     let a file half-apply and every later file would then fail for the
     *     wrong reason, burying the real error.
     */
    // A proof block that cannot arrange its fixture says so with a NOTICE
    // and does not fail the file — so a skip must be SHOWN, or "ok" lies.
    const fileNotices = [];
    await db.exec(sql, { onNotice: (n) => fileNotices.push(String(n.message ?? n)) });
    applied++;
    process.stdout.write(`  ok   ${file}\n`);
    for (const m of fileNotices.filter((x) => /skipped/i.test(x))) {
      skipped.push({ file, message: m });
      process.stdout.write(`       SKIPPED proof: ${m.slice(0, 160)}\n`);
    }
  } catch (e) {
    const msg = String(e.message ?? e).split("\n")[0];
    /**
     * ⚠️  CAPTURE `position` AND QUOTE THE SOURCE AROUND IT.
     *
     *     A bare message like "cannot change return type of existing function"
     *     names neither the function nor the line, and a migration here can
     *     define forty of them. Postgres reports a byte offset into the
     *     statement it was given; turning that into a line and a snippet is
     *     the difference between a fixable report and a guessing game. Three
     *     failures were investigated by hand before this was added.
     */
    const pos = Number(e.position ?? 0);
    const line = pos > 0 ? sql.slice(0, pos).split("\n").length : null;
    const snippet = pos > 0
      ? sql.split("\n").slice(Math.max(0, (line ?? 1) - 2), (line ?? 1) + 1).join("\n").trim()
      : "";

    failures.push({
      file, msg,
      detail: String(e.detail ?? ""),
      hint: String(e.hint ?? ""),
      where: String(e.where ?? ""),
      line, snippet: snippet.slice(0, 300),
    });
    process.stdout.write(`  FAIL ${file}${line ? ` (line ${line})` : ""}\n         ${msg}\n`);
    if (!keepGoing) break;
  }
}

// ── What actually exists now ────────────────────────────────────────────
const counts = {};
for (const [label, q] of Object.entries({
  tables: "select count(*)::int n from pg_tables where schemaname='public'",
  functions: "select count(*)::int n from pg_proc p join pg_namespace ns on ns.oid=p.pronamespace where ns.nspname='public'",
  policies: "select count(*)::int n from pg_policies where schemaname='public'",
  triggers: "select count(*)::int n from pg_trigger where not tgisinternal",
  rlsTables: "select count(*)::int n from pg_class c join pg_namespace ns on ns.oid=c.relnamespace where ns.nspname='public' and c.relrowsecurity",
  indexes: "select count(*)::int n from pg_indexes where schemaname='public'",
})) {
  try { counts[label] = (await db.query(q)).rows[0].n; } catch { counts[label] = "?"; }
}

console.log(`\n${"=".repeat(74)}`);
console.log(`${applied} of ${files.length} migration(s) applied · ${failures.length} failed · ${skipped.length} proof(s) skipped`);
console.log(line());
for (const [k, v] of Object.entries(counts)) console.log(`  ${k.padEnd(12)} ${v}`);

if (failures.length) {
  console.log(`\n${line()}`);
  console.log("FAILURES");
  console.log(line());
  for (const f of failures) {
    console.log(`\n  ${f.file}`);
    console.log(`    ${f.msg}`);
    if (f.detail) console.log(`    ${f.detail}`);
  }
}

console.log(`\n${"=".repeat(74)}`);
console.log(
  failures.length === 0
    ? "every migration applied to real Postgres — plpgsql compiled, triggers created,\nconstraints in force. This is the first time that has been true."
    : `${failures.length} migration(s) would fail on deploy. Each one above is a real defect.`
);
console.log(`${"=".repeat(74)}\n`);

writeFileSync(".pglite-migration-report.json", JSON.stringify({ applied, total: files.length, counts, failures }, null, 2));
await db.close();
process.exit(failures.length === 0 ? 0 : 1);

function line(n = 74) { return "-".repeat(n); }
