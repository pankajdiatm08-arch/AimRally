#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  docs:verify — count from the tree, fail on drift
 * ═══════════════════════════════════════════════════════════════════════
 *  docs/STATUS.md is the last hand-maintained list in the project, and it
 *  has drifted every single round.
 *
 *  ⚠️  THE WORST CASE ALREADY HAPPENED. The coverage headline read "31
 *      built, 13 partial, 9 not started" while the table beneath it said
 *      20 / 4 / 21 / 8. A hand-maintained summary of a hand-maintained
 *      list is two chances to be wrong and no mechanism to catch either,
 *      and the numbers are what somebody plans a sprint from.
 *
 *  Four unit tests already scan the source for exactly this reason —
 *  unmapped error codes, mock seed drift, missing query-builder methods,
 *  hardcoded tax values. This is the same idea pointed at the document.
 *
 *  Every figure below is COUNTED. Nothing is asserted from a list kept in
 *  this file, because that list would drift too.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "fs";
import { join, extname } from "path";

const ROOT = process.cwd();
const STATUS = join(ROOT, "docs", "STATUS.md");

let failures = 0;
let checked = 0;

const red = (s) => `\x1b[31m${s}\x1b[0m`;
const green = (s) => `\x1b[32m${s}\x1b[0m`;
const dim = (s) => `\x1b[2m${s}\x1b[0m`;

function walk(dir, filter, acc = []) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return acc;
  }
  for (const entry of entries) {
    if (entry === "node_modules" || entry === ".next" || entry === ".git") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, filter, acc);
    else if (filter(full)) acc.push(full);
  }
  return acc;
}

// ── Measure ───────────────────────────────────────────────────────────
const srcFiles = walk(join(ROOT, "src"), (f) => [".ts", ".tsx"].includes(extname(f)));
const srcLines = srcFiles.reduce(
  (n, f) => n + readFileSync(f, "utf8").split("\n").length,
  0
);

const migrationDir = join(ROOT, "supabase", "migrations");
const migrations = readdirSync(migrationDir).filter((f) => f.endsWith(".sql"));
const sql = migrations.map((f) => readFileSync(join(migrationDir, f), "utf8")).join("\n");

const count = (re) => (sql.match(re) ?? []).length;

const measured = {
  migrations: migrations.length,
  /**
   * ⚠️  `if not exists` MUST BE COUNTED. This read `create table public\.`,
   *     so a table created defensively was invisible here while
   *     `verify:migrations` — which does see it — counted one more. This
   *     check then reported "ok" against a stale figure that happened to
   *     match. A drift detector silenced by a spelling variant is worse than
   *     no detector, because it is believed.
   */
  tables: count(/create table (?:if not exists )?public\./g),
  functions: count(/create (?:or replace )?function public\./g),
  policies: count(/create policy /g),
  triggers: count(/create trigger /g),
  apiRoutes: walk(join(ROOT, "src", "app", "api"), (f) => f.endsWith("route.ts")).length,
  pages: walk(join(ROOT, "src", "app"), (f) => f.endsWith("page.tsx")).length,
  tsFiles: srcFiles.length,
  tsLines: srcLines,
  mockCsvTables: (() => {
    const store = readFileSync(join(ROOT, "src", "lib", "db", "mock", "store.ts"), "utf8");
    const block = store.match(/const TABLES = \[([\s\S]*?)\] as const;/);
    return block ? (block[1].match(/^\s*"[a-z_]+",/gm) ?? []).length : 0;
  })(),
};

const status = readFileSync(STATUS, "utf8");

/**
 * Pull a bolded number out of a Scale-table row.
 *
 * Tolerant of thousands separators and of trailing text in the cell, so a
 * row may carry a note without breaking the check.
 */
function claimed(label) {
  const row = new RegExp(`^\\|\\s*${label}\\s*\\|([^|]*)\\|`, "m");
  const m = status.match(row);
  if (!m) return null;
  const num = m[1].match(/\*\*([\d,]+)\*\*/);
  return num ? Number(num[1].replace(/,/g, "")) : null;
}

function check(label, actual, claimedValue) {
  checked++;
  if (claimedValue === null) {
    console.log(`${red("MISSING")} ${label} — no row found in the Scale table (actual ${actual})`);
    failures++;
    return;
  }
  if (claimedValue !== actual) {
    console.log(
      `${red("DRIFT")}   ${label} — STATUS.md says ${claimedValue}, the tree says ${actual}`
    );
    failures++;
    return;
  }
  console.log(`${green("ok")}      ${label} ${dim(String(actual))}`);
}

console.log("\nCounted from the tree, compared to docs/STATUS.md:\n");

check("Migrations", measured.migrations, claimed("Migrations"));
check("Tables", measured.tables, claimed("Tables"));
check("DB functions", measured.functions, claimed("DB functions"));
check("RLS policies", measured.policies, claimed("RLS policies"));
check("Triggers", measured.triggers, claimed("Triggers"));
check("API route files", measured.apiRoutes, claimed("API route files"));
check("Pages", measured.pages, claimed("Pages"));
check("Mock CSV tables seeded", measured.mockCsvTables, claimed("Mock CSV tables seeded"));

// TypeScript files / lines share one cell: "**234 / 29,463**".
checked++;
{
  const m = status.match(/^\|\s*TypeScript files \/ lines\s*\|\s*\*\*([\d,]+)\s*\/\s*([\d,]+)\*\*/m);
  if (!m) {
    console.log(`${red("MISSING")} TypeScript files / lines`);
    failures++;
  } else {
    const files = Number(m[1].replace(/,/g, ""));
    const lines = Number(m[2].replace(/,/g, ""));
    // Lines drift by a comment edit, so allow a small tolerance there and
    // none on the file count. A new file is a real structural change.
    const linesOff = Math.abs(lines - measured.tsLines);
    if (files !== measured.tsFiles || linesOff > 200) {
      console.log(
        `${red("DRIFT")}   TypeScript files / lines — STATUS.md says ${files} / ${lines}, ` +
        `the tree says ${measured.tsFiles} / ${measured.tsLines}`
      );
      failures++;
    } else {
      console.log(`${green("ok")}      TypeScript files / lines ${dim(`${measured.tsFiles} / ${measured.tsLines}`)}`);
    }
  }
}

/**
 * The coverage tally must equal the rows it summarises.
 *
 * This is the check that would have caught "31 / 13 / 9" against a table
 * that actually said 20 / 4 / 21 / 8.
 */
checked++;
{
  // ⚠️  THE CHARACTER CLASSES MUST EXCLUDE `\n`. `[^|]` matches a newline in
  //     JS, so with `[^|]*` this pattern ran past the end of a two-column row
  //     and swallowed the line break to reach the next row's leading pipe —
  //     matching rows in the "Blocked on" table, which has no status column.
  //     The phantom row's status captured as "" so the tally still balanced,
  //     and only the printed feature count was wrong. A guard that exists
  //     because counts get trusted does not get to print a count that is off
  //     by one.
  const rows = [...status.matchAll(/^\| (F\d+) \|[^|\n]*\|\s*([^|\n]+?)\s*\|/gm)];
  const tally = new Map();
  for (const [, , rawStatus] of rows) {
    const key = rawStatus.replace(/\*\*/g, "").trim();
    tally.set(key, (tally.get(key) ?? 0) + 1);
  }

  const summary = [...status.matchAll(/^\|\s*(built|built, no UI|partial|not started)\s*\|\s*\*\*(\d+)\*\*/gm)];

  const KEY = { "built": "built", "built, no UI": "built (no UI)", "partial": "partial", "not started": "not started" };

  let coverageOk = summary.length === 4;
  if (!coverageOk) {
    console.log(`${red("MISSING")} coverage summary table (expected 4 status rows, found ${summary.length})`);
    failures++;
  } else {
    for (const [, label, claimedCount] of summary) {
      const actual = tally.get(KEY[label]) ?? 0;
      if (Number(claimedCount) !== actual) {
        console.log(
          `${red("DRIFT")}   coverage "${label}" — summary says ${claimedCount}, ` +
          `the F-rows say ${actual}`
        );
        coverageOk = false;
      }
    }
    if (coverageOk) {
      console.log(`${green("ok")}      coverage summary matches the F-rows ${dim(`${rows.length} features`)}`);
    } else {
      failures++;
    }
  }
}

/** A duplicated paragraph is how the §12 duplication survived a revision. */
checked++;
{
  const paragraphs = status
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p.length > 180 && !p.startsWith("|") && !p.startsWith("```"));

  const seen = new Map();
  const dupes = [];
  for (const p of paragraphs) {
    const key = p.replace(/\s+/g, " ");
    if (seen.has(key)) dupes.push(key.slice(0, 70));
    else seen.set(key, true);
  }

  if (dupes.length > 0) {
    for (const d of dupes) console.log(`${red("DUPE")}    repeated paragraph — "${d}…"`);
    failures++;
  } else {
    console.log(`${green("ok")}      no duplicated paragraphs`);
  }
}

/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  EVERY `npm run X` IN THE DOCS MUST EXIST IN package.json.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ⚠️  THIS GATE PASSED 11/11 WHILE 17 DOCUMENTED COMMANDS DID NOT EXIST.
 *
 *     It counted migrations, tables, functions and lines — all genuinely
 *     useful — and never once asked whether a command it told an operator to
 *     run was real. So these survived every CI run:
 *
 *       budget:verify  budget:build  budget:deploy  budget:preview
 *       budget:backup  budget:restore-check  release:qa  release:prod
 *       verify:production  secrets:generate  demo:build  demo:deploy
 *       review:sit  review:data  test:v15-relevance  verify:ts-static
 *       rank-unmodelled-rls-risk
 *
 *     The one that matters most: `V12_MEDIA_ARCHITECTURE.md` instructs the
 *     operator to rerun `npm run budget:verify` after changing a price — and
 *     that is the only documented procedure standing between this project and
 *     a video-cost overrun. It cannot be run. `scripts/budget-env.mjs` is a
 *     library: it exports functions, has no `main()` and reads no argv.
 *
 *     A runbook step that does not exist is worse than a missing runbook,
 *     because somebody under pressure will believe it.
 */
{
  checked++;
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  const defined = new Set(Object.keys(pkg.scripts ?? {}));

  const mdFiles = [
    ...readdirSync(ROOT).filter((f) => f.endsWith(".md")).map((f) => join(ROOT, f)),
    ...readdirSync(join(ROOT, "docs")).filter((f) => f.endsWith(".md")).map((f) => join(ROOT, "docs", f)),
  ];

  /** name -> the docs that cite it, so a failure names its own source. */
  const cited = new Map();
  for (const file of mdFiles) {
    for (const m of readFileSync(file, "utf8").matchAll(/npm run ([a-z0-9:_-]+)/gi)) {
      const name = m[1];
      if (!cited.has(name)) cited.set(name, new Set());
      cited.get(name).add(file.split(/[\\/]/).pop());
    }
  }

  const phantom = [...cited.entries()].filter(([n]) => !defined.has(n)).sort();

  if (phantom.length > 0) {
    for (const [name, where] of phantom) {
      console.log(
        `${red("PHANTOM")} npm run ${name} — cited in ${[...where].slice(0, 3).join(", ")}` +
        `${where.size > 3 ? ` +${where.size - 3} more` : ""}, not in package.json`
      );
    }
    console.log(
      dim(`        Fix the doc or add the script. A documented command that does not exist`) + "\n" +
      dim(`        will be run by somebody under pressure who believes it works.`)
    );
    failures++;
  } else {
    console.log(
      `${green("ok")}      every documented ${dim("npm run")} command exists ` +
      dim(`${cited.size} referenced, ${defined.size} defined`)
    );
  }
}

/**
 * ── 13. Every `docs/…` file a doc points at actually exists ───────────
 *
 * Same failure mode as the phantom-command check above, and found the same
 * way — by hand, late. `docs/PRODUCTION_DEPLOYMENT.md` was cited by
 * `AI_HANDOVER.md`, `FINAL_RELEASE_REVIEW.md` and `V12_FINAL_REVIEW.md` as
 * the place to find the production activation order. **It has never
 * existed.** All three were handover documents, so the reader following the
 * pointer is by definition the person with the least context to notice.
 *
 * Covers `docs/<name>.md` and `scripts/<name>.{mjs,js,ts}` — both are ours and
 * unambiguous. **The scripts half was added because generalising the check
 * immediately found more:** `AI_HANDOVER.md` §11 told the reader to "read and
 * run" five things for the budget deployment, and THREE did not exist
 * (`docs/BUDGET_PRODUCTION.md`, `scripts/verify-budget-deployment.mjs`,
 * `scripts/deploy-cloudflare-budget.mjs`).
 *
 * Bare filenames, anchors and external URLs are not checked — a check that
 * has to guess produces noise, and noise gets switched off.
 */
{
  checked++;
  const mdFiles = [
    ...readdirSync(ROOT).filter((f) => f.endsWith(".md")).map((f) => join(ROOT, f)),
    ...readdirSync(join(ROOT, "docs")).filter((f) => f.endsWith(".md")).map((f) => join(ROOT, "docs", f)),
  ];

  const pointers = new Map();
  for (const file of mdFiles) {
    const text = readFileSync(file, "utf8");
    const source = file.split(/[\\/]/).pop();
    const note = (target) => {
      if (!pointers.has(target)) pointers.set(target, new Set());
      pointers.get(target).add(source);
    };
    for (const m of text.matchAll(/\bdocs\/([A-Za-z0-9._-]+\.md)/g)) note(`docs/${m[1]}`);
    for (const m of text.matchAll(/\bscripts\/([A-Za-z0-9._-]+\.(?:mjs|js|ts))/g)) note(`scripts/${m[1]}`);
  }

  const dead = [...pointers.entries()]
    .filter(([target]) => !existsSync(join(ROOT, target)))
    .sort();

  if (dead.length > 0) {
    for (const [target, where] of dead) {
      console.log(
        `${red("DEAD")}    ${target} — cited in ${[...where].slice(0, 3).join(", ")}` +
        `${where.size > 3 ? ` +${where.size - 3} more` : ""}, not on disk`
      );
    }
    console.log(
      dim(`        Fix the pointer or write the file. Whoever follows a dead link in a`) + "\n" +
      dim(`        handover doc is the person least able to tell it is wrong.`)
    );
    failures++;
  } else {
    console.log(
      `${green("ok")}      every ${dim("docs/ and scripts/")} pointer resolves ` +
      dim(`${pointers.size} referenced`)
    );
  }
}

// ── Report ────────────────────────────────────────────────────────────
console.log();
if (failures > 0) {
  console.log(
    red(`✗ ${failures} of ${checked} checks failed.`) +
    " Update docs/STATUS.md from the measured figures above.\n"
  );
  process.exit(1);
}
console.log(green(`✓ ${checked} checks passed — STATUS.md matches the tree.\n`));
