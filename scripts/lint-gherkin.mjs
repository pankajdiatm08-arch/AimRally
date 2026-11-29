#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  GHERKIN LINT — S4.12
 * ═══════════════════════════════════════════════════════════════════════
 *  Exists because a real incident: one feature file contained six
 *  `Feature:` blocks. Gherkin permits one per file, so the file failed to
 *  parse and took the ENTIRE suite down with it — silently, for as long as
 *  nobody ran it. Cheap to prevent, expensive to find.
 *
 *  Five rules:
 *    1. Exactly one `Feature:` per file
 *    2. Every scenario carries at least one tag
 *    3. Every scenario has a `Then` — a scenario that asserts nothing is
 *       a scenario that passes when the product is broken
 *    4. Every `Scenario Outline` has an `Examples:` table
 *    5. No wrapped step lines. GHERKIN HAS NO LINE CONTINUATION — a step
 *       broken over two lines to keep it under 80 columns is a PARSE
 *       ERROR, and a parse error takes the whole file with it. Added after
 *       exactly that: three wrapped steps, copied from a spec document
 *       where they read perfectly well, made three feature files
 *       unparseable while rules 1-4 all reported clean.
 *
 *  No dependencies: a lint step that needs an install is a lint step that
 *  gets skipped.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { readFileSync, readdirSync } from "fs";
import { join } from "path";

const DIR = join(process.cwd(), "tests", "features");

let errors = 0;
const fail = (file, line, msg) => {
  errors++;
  console.log(`  ✗ ${file}${line ? `:${line}` : ""} — ${msg}`);
};

const files = readdirSync(DIR).filter((f) => f.endsWith(".feature")).sort();

console.log(`\nLinting ${files.length} feature files in ${DIR}\n`);

for (const file of files) {
  const lines = readFileSync(join(DIR, file), "utf8").split(/\r?\n/);

  const featureLines = [];
  const scenarios = [];

  lines.forEach((raw, i) => {
    const line = raw.trim();
    if (/^Feature:/.test(line)) featureLines.push(i + 1);
    if (/^Scenario( Outline)?:/.test(line)) {
      scenarios.push({ line: i + 1, index: i, outline: /^Scenario Outline:/.test(line) });
    }
  });

  // ── 1. one Feature per file ──
  if (featureLines.length === 0) {
    fail(file, null, "no Feature: block");
  } else if (featureLines.length > 1) {
    fail(
      file,
      featureLines[1],
      `${featureLines.length} Feature: blocks — Gherkin allows one per file, ` +
      `and a second one makes the whole file unparseable. Split it.`
    );
  }

  if (scenarios.length === 0) fail(file, null, "no scenarios");

  /**
   * Does the Feature itself carry a tag? Walk back from the `Feature:` line
   * over contiguous tag and comment lines, the same way a scenario's own tags
   * are found. Cucumber applies these to every scenario in the file, so a
   * scenario under a tagged Feature is tagged.
   */
  const featureTagged = (() => {
    const featureIndex = lines.findIndex((l) => l.trim().startsWith("Feature:"));
    if (featureIndex < 0) return false;
    for (let i = featureIndex - 1; i >= 0; i--) {
      const prev = lines[i].trim();
      if (prev === "") continue;              // blank lines above a tag are fine
      if (prev.startsWith("#")) continue;
      if (prev.startsWith("@")) return true;
      break;
    }
    return false;
  })();

  scenarios.forEach((scenario, n) => {
    // ── 2. tagged? Walk back over contiguous tag/comment lines. ──
    /**
     * ⚠️  A FEATURE-LEVEL TAG COUNTS. GHERKIN INHERITS IT, AND SO MUST THIS.
     *
     *     This walked back only from the scenario, so a file tagged once at
     *     the top failed on every scenario in it. `lint:gherkin` reported
     *     **12 errors** for `rls-against-real-postgres.feature`, which
     *     carries `@db` on line 1 — and `npm run test:db` selects and runs
     *     all 12 of those scenarios successfully, because Cucumber applies
     *     feature tags to the scenarios beneath them.
     *
     *     So the gate was failing the build over 12 false positives while the
     *     suite it was complaining about was green. That is worse than a
     *     missing check: a gate that cries wolf is a gate people learn to
     *     skip, and this one sits in `release:check`.
     */
    let tagged = featureTagged;
    for (let i = scenario.index - 1; i >= 0 && !tagged; i--) {
      const prev = lines[i].trim();
      if (prev === "" ) break;
      if (prev.startsWith("#")) continue;
      if (prev.startsWith("@")) { tagged = true; break; }
      break;
    }
    if (!tagged) {
      fail(file, scenario.line, "scenario has no tag, and the Feature has none either");
    }

    // ── 3 & 4. body checks, up to the next scenario ──
    const end = scenarios[n + 1]?.index ?? lines.length;
    const body = lines.slice(scenario.index + 1, end).map((l) => l.trim());

    if (!body.some((l) => /^Then\b/.test(l))) {
      fail(file, scenario.line, "scenario has no Then — it asserts nothing");
    }
    if (scenario.outline && !body.some((l) => /^Examples:/.test(l))) {
      fail(file, scenario.line, "Scenario Outline has no Examples: table");
    }

    // ── 5. no wrapped steps ──
    // Anything inside a scenario body that is not a keyword, a tag, a
    // comment, a table row, a docstring or blank is a continuation of the
    // line above — which Gherkin does not have.
    // `Examples:` and `Scenario Outline:` end in a colon, and `\b` does not
    // match after one at end of line — hence the two alternatives rather
    // than one list with a trailing \b.
    const KEYWORD =
      /^(?:(?:Given|When|Then|And|But|Scenario|Feature|Background|Rule)\b|\*|Examples:)/;
    let inDocString = false;
    body.forEach((line, i) => {
      if (/^("""|```)/.test(line)) { inDocString = !inDocString; return; }
      if (inDocString) return;
      if (line === "" || line.startsWith("#") || line.startsWith("@")) return;
      if (line.startsWith("|")) return;
      if (KEYWORD.test(line)) return;

      fail(
        file,
        scenario.index + 2 + i,
        `"${line.slice(0, 48)}${line.length > 48 ? "…" : ""}" continues the line above. ` +
        `Gherkin has no line continuation — this is a PARSE ERROR and it ` +
        `takes the whole file down. Put the step on one line, or split it ` +
        `into two steps.`
      );
    });
  });

  const tag = errors === 0 ? "·" : "·";
  console.log(`  ${tag} ${file} — 1 feature, ${scenarios.length} scenarios`);
}

console.log(`\n${errors === 0 ? "✓" : "✗"} ${errors} error(s)\n`);
process.exit(errors > 0 ? 1 : 0);
