#!/usr/bin/env node
/**
 * Does any user-facing string explain our internals?
 *
 * The rule for this product is that a learner or a partner is told what is
 * true of THEIR class, their money, their session — never how the machinery
 * works. "Your class has no room here" rather than "enableLiveSessions is
 * off"; "we will sign you out in 4:59" rather than "your signed activity
 * cookie expires".
 *
 * ⚠️  COMMENTS ARE EXEMPT AND MUST BE. The reasoning in this codebase lives
 *     in comments on purpose — that is where the next person finds out why a
 *     thing is the way it is. Only text that can reach a screen is scanned.
 *
 * ⚠️  ADMIN SCREENS ARE EXEMPT. `admin` is internal staff only, enforced by
 *     three database conditions; an operator SHOULD be told about flags,
 *     rollouts and keep-alives, because those are the controls they operate.
 *     Scanning them would produce noise that trains people to ignore this.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * Words that describe machinery rather than the person's situation.
 *
 * ⚠️  THE ACRONYMS NEED WORD BOUNDARIES. Matching "rls" as a substring
 *     flagged two sentences containing the word "URLs", which is exactly the
 *     kind of false positive that gets a checker ignored. Regexes, not
 *     `includes`.
 */
const MECHANISM = [
  /cookies?\b/, /middleware/, /row[- ]level security/, /\brls\b/, /\brpcs?\b/,
  /migration/, /\bhmac\b/, /keep[- ]?alive/, /supabase/, /postgres/, /\bcsv\b/,
  /feature flag/, /flag is (?:off|on)/, /security definer/, /visibility column/,
  /\bdatabase\b/, /\bendpoints?\b/, /\bapi route/,

  /**
   * ⚠️  SCHEMA VOCABULARY THAT REACHED REAL SCREENS. ALL FOUND IN ONE PASS,
   *     AND TWO OF THEM REVERSED DECISIONS ALREADY MADE ON THIS PROJECT.
   *
   *     `campaigns` is the table behind learning pools. "Campaign" was
   *     rejected as the user-facing word at the start of the build, and it
   *     came back as an <h2> — directly beneath an eyebrow that correctly
   *     said "While the pool fills". The heading and its own label
   *     disagreed.
   *
   *     "Abandonment flag" is what the COLUMN means, not what the person
   *     did, and it was shown to a partner mid-cancellation: a penalty
   *     logged against them in words they cannot check.
   *
   *     `tranche` and `escrow` have not leaked yet. They are the next two
   *     most likely to, because they are the money vocabulary the code
   *     uses everywhere, so they are fenced before rather than after.
   *
   *     `convert`/`conversion` is growth-team framing. A BPSC qualifier
   *     does not think in conversion rates.
   */
  /\bcampaigns?\b/, /abandonment flag/, /\btranches?\b/, /\bescrow\b/,
  /converts? better/, /conversion rate/,
];

/**
 * Paths whose audience is internal staff or developers.
 *
 * `middleware.ts` and `src/lib` are not user-facing at all. `AdminNav` and
 * the stakeholder demo are staff surfaces. The institution integration
 * console is an LMS administrator configuring a webhook — a technical
 * audience who NEEDS the words "signed webhook" and "CSV export", and for
 * whom "no secret is stored" is a security assurance rather than a leak.
 */
const EXEMPT = [
  "src/app/admin", "src/components/admin", "src/app/api", "src/lib",
  "src/middleware.ts", "src/components/identity/AdminNav.tsx",
  "src/app/demo", "src/app/institutions",
];

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

/**
 * Remove every comment, then keep only what could plausibly render: quoted
 * strings and JSX text. Crude but conservative — it errs towards scanning
 * more, not less.
 */
function renderable(source) {
  const noBlock = source.replace(/\/\*[\s\S]*?\*\//g, " ");
  return noBlock
    .split("\n")
    .map((line) => line.replace(/\/\/.*$/, ""))
    .filter((line) => !line.trim().startsWith("*"))
    .join("\n");
}

const files = walk("src").filter((f) => {
  const norm = f.replace(/\\/g, "/");
  return !EXEMPT.some((e) => norm.startsWith(e));
});

/**
 * Does this line contain PROSE — words a person reads — rather than code?
 *
 * ⚠️  THE FIRST VERSION SCANNED WHOLE LINES AND WAS USELESS. It reported 53
 *     hits, almost all of them `URLSearchParams` (which contains "rls"),
 *     import statements, and the string "/api/auth/keep-alive" inside a
 *     fetch call. A checker that cries wolf 50 times teaches the reader to
 *     skip it, which is worse than not having one.
 *
 *     Prose here means: a quoted string or JSX text of at least three words,
 *     with no slashes, braces or camelCase — i.e. something that could be
 *     read aloud to somebody.
 */
function proseFrom(line) {
  const out = [];
  for (const m of line.matchAll(/"([^"]{12,})"|'([^']{12,})'|`([^`${}]{12,})`/g)) {
    out.push(m[1] ?? m[2] ?? m[3] ?? "");
  }
  // JSX text: whatever sits between tags on this line.
  for (const m of line.matchAll(/>([^<>{}]{12,})</g)) out.push(m[1]);

  return out.filter((s) => {
    if (/[/\\{}=]/.test(s)) return false;              // paths, URLs, expressions
    if (/[a-z][A-Z]/.test(s)) return false;             // camelCase identifiers
    if (/^[a-z_]+$/.test(s.trim())) return false;       // a bare key
    return s.trim().split(/\s+/).length >= 3;
  });
}

let hits = 0;
for (const file of files) {
  const lines = renderable(readFileSync(file, "utf8")).split("\n");
  for (const [i, line] of lines.entries()) {
    for (const prose of proseFrom(line)) {
      const lower = prose.toLowerCase();
      const words = MECHANISM.filter((re) => re.test(lower)).map((re) => re.source);
      if (!words.length) continue;
      hits++;
      console.log(`${file.replace(/\\/g, "/")}:${i + 1}`);
      console.log(`   [${words.join(", ")}] "${prose.trim().slice(0, 140)}"`);
    }
  }
}

console.log(`\nscanned ${files.length} non-admin files · ${hits} line(s) to review`);
console.log(hits === 0
  ? "no user-facing string mentions our machinery"
  : "review each: a hit inside a variable name or a prop is fine; a hit inside displayed text is not");
