#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE @spec BACKLOG, AS A TABLE — `npm run test:spec:list`
 * ═══════════════════════════════════════════════════════════════════════
 *  Writes `reports/spec-scenarios.tsv`: one row per @spec TEST CASE (a
 *  Scenario Outline contributes one row per Examples row, exactly as
 *  cucumber counts them), with its file, line, priority and — the column
 *  that matters — whether every one of its steps already has a definition.
 *
 *  `npm run test:spec` reports the SIZE of the specification. This reports
 *  what it would take to automate each piece of it.
 *
 *  ⚠️  STEP DEFINITIONS ARE READ, NOT LOADED. Loading `tests/support/`
 *      demands app credentials and loading two worlds in one process is
 *      impossible (each calls setWorldConstructor). So the patterns are
 *      extracted from the source of every file each profile requires —
 *      `Given("…")`, `When('…')`, `Then(/…/)` — and matched with cucumber's
 *      own expression engine. A definition built at run time from a
 *      variable would be missed; none exists today, and `npm run test:db` /
 *      the e2e profiles stay the authority on what actually runs.
 *
 *  Columns:
 *    file, line          where the scenario (or its Examples row) is
 *    feature, scenario   names; an outline's row is interpolated
 *    priority            @p1 | @p2 | @p3 | none (the highest, if several)
 *    tags                every tag the test case carries, inherited ones too
 *    steps               steps including Background
 *    steps_defined       how many of them match at least one definition
 *    defined             all | partial | none
 *    world               which world defines ALL its steps:
 *                        db (tests/db-support — runs on PGlite AND QA),
 *                        browser (tests/steps + tests/support), both, or
 *                        mixed (every step defined, but no single world has
 *                        them all — cannot run as written); blank otherwise
 *    first_undefined     the first step with no definition, to start from
 *
 *  Never fails a build: it is a report.
 */
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { AstBuilder, GherkinClassicTokenMatcher, Parser, compile } from "@cucumber/gherkin";
import { IdGenerator } from "@cucumber/messages";
import { CucumberExpression, ParameterTypeRegistry, RegularExpression } from "@cucumber/cucumber-expressions";

const ROOT = process.cwd();
const FEATURES = join(ROOT, "tests", "features");
const argv = process.argv.slice(2);
/**
 * `--all` lists every test case, not only @spec — the cross-check that the
 * matcher is right: the @db scenarios that `npm run test:db` runs must come
 * out `defined=all`, `world=db`. `--out <file>` writes somewhere else.
 */
const ALL = argv.includes("--all");
const outArg = argv.indexOf("--out");
const OUT = outArg >= 0 && argv[outArg + 1]
  ? resolve(ROOT, argv[outArg + 1])
  : join(ROOT, "reports", ALL ? "all-scenarios.tsv" : "spec-scenarios.tsv");

/** Which source folders each world's profile `require`s (see cucumber.cjs). */
const WORLDS = {
  browser: [join(ROOT, "tests", "steps"), join(ROOT, "tests", "support")],
  db: [join(ROOT, "tests", "db-support")],
};

function walk(dir, ext) {
  let out = [];
  let entries;
  try { entries = readdirSync(dir); } catch { return out; }
  for (const name of entries) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out = out.concat(walk(p, ext));
    else if (p.endsWith(ext)) out.push(p);
  }
  return out.sort();
}

const posix = (p) => relative(ROOT, p).split(sep).join("/");

// ── Step definitions, extracted from source ──────────────────────────────

const STEP_CALL =
  /\b(?:Given|When|Then|defineStep)\s*\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|`((?:[^`\\$]|\\.)*)`|\/((?:[^/\\\n]|\\.)+)\/([a-z]*))/g;

function unescapeJs(s) {
  return s.replace(/\\(.)/g, (_, c) => ({ n: "\n", t: "\t", r: "\r" }[c] ?? c));
}

function definitionsOf(dirs) {
  const registry = new ParameterTypeRegistry();
  const defs = [];
  for (const file of dirs.flatMap((d) => walk(d, ".ts"))) {
    const src = readFileSync(file, "utf8");
    for (const m of src.matchAll(STEP_CALL)) {
      const [, dq, sq, tq, re, flags] = m;
      try {
        const expression = re !== undefined
          ? new RegularExpression(new RegExp(re, flags), registry)
          : new CucumberExpression(unescapeJs(dq ?? sq ?? tq ?? ""), registry);
        defs.push({ file: posix(file), source: expression.source, expression });
      } catch (e) {
        console.warn(`  ! could not compile a step pattern in ${posix(file)}: ${e.message.split("\n")[0]}`);
      }
    }
  }
  return defs;
}

const worldDefs = Object.fromEntries(Object.entries(WORLDS).map(([w, dirs]) => [w, definitionsOf(dirs)]));
const definedIn = (world, text) => worldDefs[world].some((d) => d.expression.match(text) !== null);

// ── Features → pickles ───────────────────────────────────────────────────

/** id → line, for every scenario, background step and examples row. */
function lines(doc) {
  const at = new Map();
  const visitScenario = (s) => {
    at.set(s.id, s.location.line);
    for (const ex of s.examples ?? []) for (const row of ex.tableBody ?? []) at.set(row.id, row.location.line);
  };
  const visitChildren = (children) => {
    for (const c of children ?? []) {
      if (c.scenario) visitScenario(c.scenario);
      if (c.rule) visitChildren(c.rule.children);
    }
  };
  visitChildren(doc.feature?.children);
  return at;
}

const PRIORITY = ["@p1", "@p2", "@p3"];
const clean = (s) => String(s ?? "").replace(/[\t\r\n]+/g, " ").trim();

const rows = [];
const parseErrors = [];
for (const file of walk(FEATURES, ".feature")) {
  const uri = posix(file);
  const newId = IdGenerator.incrementing();
  let doc;
  try {
    doc = new Parser(new AstBuilder(newId), new GherkinClassicTokenMatcher()).parse(readFileSync(file, "utf8"));
  } catch (e) {
    parseErrors.push(`${uri}: ${e.message.split("\n")[0]}`);
    continue;
  }
  if (!doc.feature) continue;
  const at = lines(doc);
  for (const pickle of compile(doc, uri, newId)) {
    const tags = pickle.tags.map((t) => t.name);
    if (!ALL && !tags.includes("@spec")) continue;
    const scenarioLine = at.get(pickle.astNodeIds[0]);
    const rowLine = pickle.astNodeIds.length > 1 ? at.get(pickle.astNodeIds[1]) : undefined;
    const coverage = pickle.steps.map((s) => ({
      text: s.text,
      browser: definedIn("browser", s.text),
      db: definedIn("db", s.text),
    }));
    const defined = coverage.filter((c) => c.browser || c.db).length;
    const allBrowser = coverage.every((c) => c.browser);
    const allDb = coverage.every((c) => c.db);
    const world = defined < coverage.length ? ""
      : allBrowser && allDb ? "both"
      : allDb ? "db"
      : allBrowser ? "browser"
      : "mixed";
    rows.push({
      file: uri,
      line: rowLine ?? scenarioLine ?? "",
      feature: clean(doc.feature.name),
      scenario: clean(pickle.name),
      priority: PRIORITY.find((p) => tags.includes(p)) ?? "none",
      tags: tags.join(" "),
      steps: coverage.length,
      steps_defined: defined,
      defined: defined === coverage.length ? "all" : defined === 0 ? "none" : "partial",
      world,
      first_undefined: clean(coverage.find((c) => !c.browser && !c.db)?.text ?? ""),
      outline: rowLine !== undefined,
      scenarioKey: `${uri}:${scenarioLine}`,
    });
  }
}

// ── Write ────────────────────────────────────────────────────────────────

const COLUMNS = ["file", "line", "feature", "scenario", "priority", "tags", "steps", "steps_defined", "defined", "world", "first_undefined"];
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(
  OUT,
  [COLUMNS.join("\t"), ...rows.map((r) => COLUMNS.map((c) => clean(r[c])).join("\t"))].join("\n") + "\n",
  "utf8",
);

// ── Summary ──────────────────────────────────────────────────────────────

const count = (pred) => rows.filter(pred).length;
const distinct = new Set(rows.map((r) => r.scenarioKey)).size;
console.log(`\n${ALL ? "all" : "@spec"} test cases: ${rows.length} (${distinct} scenario(s) as written; outlines expanded per Examples row)`);
console.log(`step definitions read: ${worldDefs.browser.length} browser-world, ${worldDefs.db.length} db-world`);
console.log("\nby priority      total  all-defined  partial  none");
for (const p of [...PRIORITY, "none"]) {
  const of = rows.filter((r) => r.priority === p);
  const n = (d) => of.filter((r) => r.defined === d).length;
  console.log(`  ${p.padEnd(14)} ${String(of.length).padStart(5)}  ${String(n("all")).padStart(11)}  ${String(n("partial")).padStart(7)}  ${String(n("none")).padStart(4)}`);
}
console.log(`\nfully defined, by world: db ${count((r) => r.world === "db")}, browser ${count((r) => r.world === "browser")}, `
  + `both ${count((r) => r.world === "both")}, mixed ${count((r) => r.world === "mixed")}`);
if (parseErrors.length) {
  console.log(`\n${parseErrors.length} feature file(s) did not parse and are NOT in the table:`);
  for (const e of parseErrors) console.log(`  ${e}`);
}
console.log(`\nwrote ${posix(OUT)}\n`);
