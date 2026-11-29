#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  DOES POSTGRES ACCEPT THIS SQL?
 * ═══════════════════════════════════════════════════════════════════════
 *  `verify:migrations` checks STRUCTURE — numbering, RLS coverage, that a
 *  table has a policy. It has never checked that a single statement would
 *  parse. With 165 migrations that have never run, a syntax error sits there
 *  indefinitely and surfaces as a failed deploy, halfway through, against a
 *  database that is then in an unknown state.
 *
 *  This runs the REAL Postgres parser — `libpg_query`, the server's own
 *  grammar compiled to WebAssembly — over every migration. No database, no
 *  container, no connection.
 *
 *  ⚠️  WHAT IT CANNOT TELL YOU, so that a green run is not over-read:
 *
 *        · nothing about whether a column or function EXISTS. That is name
 *          resolution and it needs a catalogue.
 *        · nothing about RLS, triggers or constraints at runtime.
 *        · nothing inside a plpgsql body. The parser sees `$$ ... $$` as an
 *          opaque string literal, exactly as the server does at CREATE time
 *          — the body is parsed on first execution. So a typo inside a
 *          function is still invisible here, and that is most of this
 *          codebase's SQL.
 *
 *      It catches the outer statement layer: unbalanced parentheses, a
 *      misplaced keyword, a malformed `on conflict` target, a `create policy`
 *      with the clauses in the wrong order. That is a narrow win, and it is a
 *      real one — it is strictly more than zero, which is what was being
 *      checked before.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import initParser from "pg-query-emscripten";

const DIR = "supabase/migrations";
const only = process.argv[2] ?? null;

/*
 * ⚠️  A FRESH PARSER BEFORE ITS HEAP FILLS. The WebAssembly build keeps every
 *     parse result in a fixed heap and never frees it. Once 264–267 put more
 *     than ~60 KB of statements through one instance, it corrupted itself:
 *     standalone it threw from inside the module, and in the full run it
 *     simply never returned (10 Oct 2026 — erify:sql hung for 30 minutes).
 *     So the instance is replaced every PARSER_BUDGET bytes, and a statement
 *     that throws is retried once on a fresh instance before it is reported.
 */
const PARSER_BUDGET = 24_000;
let parser = await initParser();
let spent = 0;
async function parseFresh(text) {
  if (spent + text.length > PARSER_BUDGET) { parser = await initParser(); spent = 0; }
  spent += text.length;
  try { return parser.parse(text); }
  catch { parser = await initParser(); spent = text.length; return parser.parse(text); }
}
if (typeof parser.parse !== "function") {
  console.error("pg-query-emscripten did not expose parse() — aborting rather than reporting a false pass");
  process.exit(1);
}

/**
 * Split on semicolons OUTSIDE dollar-quoted bodies.
 *
 * ⚠️  A NAIVE SPLIT ON ";" DESTROYS EVERY FUNCTION IN THIS REPO. Bodies are
 *     full of statements, and cutting one in half produces a syntax error
 *     that is the splitter's fault, not the migration's — a false positive in
 *     a checker is worse than no checker, because it trains you to ignore it.
 *
 *     Handles arbitrary dollar tags ($$, $fn$) and single-quoted strings.
 */
function statements(sql) {
  const out = [];
  let buf = "";
  let i = 0;
  let tag = null;      // active dollar-quote tag
  let inSingle = false;
  let inLineComment = false;
  let inBlockComment = 0;

  // Prefix tests at an index, never `sql.slice(i)`: slicing the remainder on
  // every character is quadratic, and on 267 (172 KB) it never finished.
  const at = (s) => sql.startsWith(s, i);
  const DOLLAR = /\$[A-Za-z_][A-Za-z0-9_]*\$|\$\$/y;

  while (i < sql.length) {

    if (inLineComment) {
      buf += sql[i];
      if (sql[i] === "\n") inLineComment = false;
      i++; continue;
    }
    if (inBlockComment > 0) {
      if (at("/*")) { inBlockComment++; buf += "/*"; i += 2; continue; }
      if (at("*/")) { inBlockComment--; buf += "*/"; i += 2; continue; }
      buf += sql[i]; i++; continue;
    }
    if (tag) {
      if (at(tag)) { buf += tag; i += tag.length; tag = null; continue; }
      buf += sql[i]; i++; continue;
    }
    if (inSingle) {
      // '' is an escaped quote inside a string, not a close.
      if (at("''")) { buf += "''"; i += 2; continue; }
      buf += sql[i];
      if (sql[i] === "'") inSingle = false;
      i++; continue;
    }

    if (at("--")) { inLineComment = true; buf += "--"; i += 2; continue; }
    if (at("/*")) { inBlockComment = 1; buf += "/*"; i += 2; continue; }
    if (sql[i] === "'") { inSingle = true; buf += "'"; i++; continue; }

    DOLLAR.lastIndex = i;
    const dollar = sql[i] === "$" ? DOLLAR.exec(sql) : null;
    if (dollar) { tag = dollar[0]; buf += tag; i += tag.length; continue; }

    if (sql[i] === ";") { out.push(buf.trim()); buf = ""; i++; continue; }
    buf += sql[i]; i++;
  }
  if (buf.trim()) out.push(buf.trim());
  return out.filter((s) => {
    // A chunk that is only comments is not a statement.
    const stripped = s
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .split("\n").map((l) => l.replace(/--.*$/, "")).join("\n")
      .trim();
    return stripped.length > 0;
  });
}

/** The line the statement starts on, for a clickable error. */
function lineOf(sql, statement) {
  const at = sql.indexOf(statement.slice(0, 60));
  return at < 0 ? 0 : sql.slice(0, at).split("\n").length;
}

const files = readdirSync(DIR)
  .filter((f) => f.endsWith(".sql"))
  .filter((f) => !only || f.startsWith(only))
  .sort();

let checked = 0;
let bad = 0;

for (const file of files) {
  const sql = readFileSync(join(DIR, file), "utf8");
  const stmts = statements(sql);
  const problems = [];

  for (const s of stmts) {
    checked++;
    let result;
    try {
      result = await parseFresh(s + ";");
    } catch (e) {
      problems.push({ line: lineOf(sql, s), message: `parser threw: ${e.message}`, snippet: s.slice(0, 90) });
      continue;
    }
    if (result?.error) {
      problems.push({
        line: lineOf(sql, s),
        message: result.error.message ?? String(result.error),
        snippet: s.replace(/\s+/g, " ").slice(0, 110),
      });
    }
  }

  if (problems.length > 0) {
    bad += problems.length;
    console.log(`\n✗ ${file}`);
    for (const p of problems) {
      console.log(`    ${DIR}/${file}:${p.line}  ${p.message}`);
      console.log(`      ${p.snippet}`);
    }
  }
}

console.log(`\n${"=".repeat(72)}`);
console.log(`${files.length} migration(s), ${checked} statement(s) parsed by libpg_query`);
console.log(
  bad === 0
    ? "no syntax errors at the statement layer"
    : `${bad} statement(s) Postgres would reject`
);
console.log(
  "\nnote: plpgsql bodies are opaque here, exactly as they are to the server at\n"
  + "      CREATE time. A typo inside a function still surfaces on first call."
);
console.log(`${"=".repeat(72)}\n`);

process.exit(bad === 0 ? 0 : 1);
