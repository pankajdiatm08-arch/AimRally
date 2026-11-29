#!/usr/bin/env node
/**
 * Does any rendered or transmitted code under src/ hard-code the product name?
 *
 * The name is NOT settled and lives in `brand.name` (src/config/brand.ts).
 * Before this check nothing enforced that, so a literal survived the
 * LearnRelay -> AimRally rename inside a template literal in JSX
 * (`{`LearnRelay`}`), a user-agent sent to Reddit, an Open Badge description
 * and a support address - and reached users.
 *
 * Flags the current name (AimRally) and the retired one (LearnRelay), with or
 * without a space, in any case.
 *
 * COMMENTS ARE EXEMPT AND MUST BE: comments that record a rename are correct.
 * Only whole-line `//`, whole-line `*`, `/* ... *\/` blocks that start a line,
 * and JSX `{/* ... *\/}` are stripped. A mid-line `//` is NOT stripped (it is
 * usually the `//` of a URL), so a trailing comment naming the product is
 * reported; reword it or move it to its own line.
 *
 * The template-literal-in-JSX shape needs no special pattern: the scan is a
 * substring match, so `{`AimRally`}` is caught exactly like a bare word.
 *
 * Exempt: src/config/brand.ts (the one legitimate home), test files, and the
 * explicit ALLOW entries below, each with its reason.
 *
 * Usage: node scripts/verify-brand-literal.mjs [dir ...]   (default: src)
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const NAME = /aim\s?rally|learn\s?relay/i;

const EXEMPT_FILES = ["src/config/brand.ts"];
const EXEMPT_SUFFIX = [/\.test\.tsx?$/, /\.spec\.tsx?$/];

/** { file, contains } pairs: a hit is tolerated only if its line contains the text. */
const ALLOW = [
  {
    file: "src/lib/db/mock/store.ts",
    contains: "description:",
    why: "Seed copy of feature_flags.description, mirroring migrations 141/196 (forward-only). Admin-console text only. Fixing it needs a new migration.",
  },
  {
    file: "src/lib/db/pglite/instance.ts",
    contains: "staff@",
    why: "Local PGlite shim fixture: an email address on the product domain, never rendered. Mirrors admin_email_domains seed data.",
  },
];

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx|js|jsx|mjs)$/.test(entry)) out.push(full);
  }
  return out;
}

/** Returns [lineNumber, text] for each line that is code, comments blanked. */
export function codeLines(source) {
  const out = [];
  let inBlock = false;
  source.split(/\r?\n/).forEach((raw, i) => {
    let line = raw;
    if (inBlock) {
      const end = line.indexOf("*/");
      if (end === -1) return;
      inBlock = false;
      line = line.slice(end + 2);
    }
    // `{/* ... */}` is unambiguously a JSX comment wherever it sits on the line.
    line = line.replace(/\{\s*\/\*.*?\*\/\s*\}/g, "");
    const t = line.trim();
    if (t.startsWith("//") || t.startsWith("*")) return;
    // A block comment that opens the line, or a JSX `{/*` comment.
    const open = /^\s*\{?\s*\/\*/.exec(line);
    if (open) {
      const end = line.indexOf("*/", open[0].length);
      if (end === -1) { inBlock = true; return; }
      line = line.slice(end + 2).replace(/^\s*\}/, "");
    }
    if (line.trim()) out.push([i + 1, line]);
  });
  return out;
}

export function scan(roots) {
  const hits = [];
  for (const root of roots) {
    for (const file of walk(root)) {
      const norm = file.replace(/\\/g, "/");
      if (EXEMPT_FILES.includes(norm) || EXEMPT_SUFFIX.some((re) => re.test(norm))) continue;
      for (const [n, line] of codeLines(readFileSync(file, "utf8"))) {
        if (!NAME.test(line)) continue;
        if (ALLOW.some((a) => a.file === norm && line.includes(a.contains))) continue;
        hits.push({ file: norm, line: n, text: line.trim().slice(0, 140) });
      }
    }
  }
  return hits;
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}`) {
  const roots = process.argv.slice(2).length ? process.argv.slice(2) : ["src"];
  const hits = scan(roots);
  for (const h of hits) console.log(`FAIL ${h.file}:${h.line}  ${h.text}`);
  console.log(hits.length
    ? `\n${hits.length} hard-coded product name(s). Use brand.name from @/config/brand.`
    : "PASS no hard-coded product name in rendered or transmitted code");
  process.exit(hits.length ? 1 : 0);
}
