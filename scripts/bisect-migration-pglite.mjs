#!/usr/bin/env node
/**
 * WHICH STATEMENT IN THIS MIGRATION FAILS?
 *
 * Applies every migration before the target, then feeds the target's
 * statements in one at a time and reports the first that Postgres refuses,
 * with its line number and text.
 *
 * ⚠️  NEEDED BECAUSE POSTGRES DOES NOT ALWAYS REPORT A POSITION. A type error
 *     inside a `language sql` function body is raised when the function is
 *     CREATED — Postgres parses and type-checks SQL bodies then, unlike
 *     plpgsql bodies, which it stores opaquely and only checks on first call.
 *     Those errors arrive with no offset into the file, so a 500-line
 *     migration reports `operator does not exist: uuid = text` and nothing
 *     else. Three of these were hunted by hand before this existed.
 *
 * Usage: node scripts/bisect-migration-pglite.mjs 070
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";

const DIR = "supabase/migrations";
const target = process.argv[2];
if (!target) { console.error("usage: bisect-migration-pglite.mjs <migration-number>"); process.exit(1); }

/** Same dollar-quote-aware splitter the other scripts use. */
function statements(sql) {
  const out = [];
  let buf = "", i = 0, tag = null, single = false, line = false, block = 0;
  while (i < sql.length) {
    const rest = sql.slice(i);
    if (line) { buf += sql[i]; if (sql[i] === "\n") line = false; i++; continue; }
    if (block > 0) {
      if (rest.startsWith("/*")) { block++; buf += "/*"; i += 2; continue; }
      if (rest.startsWith("*/")) { block--; buf += "*/"; i += 2; continue; }
      buf += sql[i]; i++; continue;
    }
    if (tag) { if (rest.startsWith(tag)) { buf += tag; i += tag.length; tag = null; continue; } buf += sql[i]; i++; continue; }
    if (single) { if (rest.startsWith("''")) { buf += "''"; i += 2; continue; } buf += sql[i]; if (sql[i] === "'") single = false; i++; continue; }
    if (rest.startsWith("--")) { line = true; buf += "--"; i += 2; continue; }
    if (rest.startsWith("/*")) { block = 1; buf += "/*"; i += 2; continue; }
    if (sql[i] === "'") { single = true; buf += "'"; i++; continue; }
    const d = rest.match(/^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/);
    if (d) { tag = d[0]; buf += tag; i += d[0].length; continue; }
    if (sql[i] === ";") { out.push(buf); buf = ""; i++; continue; }
    buf += sql[i]; i++;
  }
  if (buf.trim()) out.push(buf);
  return out;
}

const SHIM = readFileSync("scripts/run-migrations-pglite.mjs", "utf8")
  .match(/const SHIM = `([\s\S]*?)`;\n/)?.[1]
  ?.replace(/\\`/g, "`");
if (!SHIM) { console.error("could not lift the SHIM out of run-migrations-pglite.mjs"); process.exit(1); }

const db = await PGlite.create({ extensions: { pgcrypto, pg_trgm } });
await db.exec(SHIM);

const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();
const targetFile = files.find((f) => f.startsWith(target));
if (!targetFile) { console.error(`no migration starting ${target}`); process.exit(1); }

for (const f of files) {
  if (f === targetFile) break;
  try { await db.exec(readFileSync(join(DIR, f), "utf8")); } catch { /* earlier failures are not this run's business */ }
}

const sql = readFileSync(join(DIR, targetFile), "utf8");
const stmts = statements(sql);
console.log(`\n${targetFile}: ${stmts.length} statements\n`);

let offset = 0;
for (const [n, s] of stmts.entries()) {
  const line = sql.slice(0, offset).split("\n").length;
  offset += s.length + 1;
  if (!s.trim()) continue;
  try {
    await db.exec(`${s};`);
  } catch (e) {
    console.log(`FIRST FAILURE — statement ${n + 1}, around line ${line}`);
    console.log(`  ${String(e.message).split("\n")[0]}`);
    if (e.detail) console.log(`  detail: ${e.detail}`);
    if (e.hint) console.log(`  hint:   ${e.hint}`);
    console.log(`\n${s.trim().slice(0, 1400)}\n`);
    await db.close();
    process.exit(1);
  }
}

console.log("every statement applied individually — the failure needs the whole-file transaction to reproduce");
await db.close();
