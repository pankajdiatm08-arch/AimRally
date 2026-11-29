/**
 * Secret scan of the WORKING TREE. No git, no gitleaks, no network.
 *
 * ⚠️  WHY THIS EXISTS ALONGSIDE THE CI GITLEAKS JOB.
 *
 *     Three reasons, all specific to how this project is actually worked on:
 *
 *     1. **There is no git repository here.** Checked, not assumed: no `.git`
 *        in the project or its parent. So the CI job — which needs history to
 *        be useful at all — protects nothing today. It is still correct to
 *        have, for the day this is pushed.
 *
 *     2. **The release is a ZIP, not a deploy.** The project gets zipped and
 *        handed to people. A credential in that archive is exposed the moment
 *        it is shared, and no amount of history scanning sees it. This runs
 *        inside `package-release`, before the archive is written.
 *
 *     3. `gitleaks` is not installed locally and installing a Go binary to
 *        check a handful of patterns is not worth it for a solo weekend
 *        project. The patterns are shared with `.gitleaks.toml` and the two
 *        are kept in step by `scan-secrets.test.ts`.
 *
 * Usage:  node scripts/scan-secrets.mjs [--quiet] [--skip-env-local]
 * Exit:   0 clean, 1 findings.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

const ROOT = process.cwd();
const QUIET = process.argv.includes("--quiet");
// Normal direct scans always inspect `.env.local`. The owner-archive
// packager opts into this narrow exception because that one file is either
// excluded from a shareable ZIP or intentionally retained in a private one.
const SKIP_ENV_LOCAL = process.argv.includes("--skip-env-local");

const SKIP_DIRS = new Set([
  "node_modules", ".next", ".git", "dist", "build", "coverage", ".turbo", ".vercel",
]);

// Output folders, skipped only at the top of the tree: at any depth this also
// skipped real source such as `scripts/screenshots/` (7 Oct 2026, the same
// defect `package-release` had with `src/app/api/safety/reports/`).
const ROOT_ONLY_SKIP_DIRS = new Set(["test-results", "playwright-report", "screenshots"]);

/**
 * ⚠️  `.env.local` IS SCANNED, NOT SKIPPED.
 *
 *     It is *supposed* to hold real secrets, so "it is allowed to be there"
 *     is true and beside the point. The question this script answers is
 *     whether a secret is about to travel — into a zip, into a Docker build
 *     context, into a commit. Skipping the one file guaranteed to contain one
 *     would make a clean report meaningless.
 *
 *     `.dockerignore` and `package-release`'s SKIP list are what keep it out
 *     of artefacts; this reports where the secrets are so those exclusions
 *     can be checked against reality rather than trusted.
 */
const SCAN_EXT = new Set([
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json", ".sql", ".md",
  ".yml", ".yaml", ".toml", ".sh", ".ps1", ".txt", ".env", ".local",
  ".example", ".csv", ".feature", ".html", ".css",
]);

/**
 * Same intent, and the same charsets, as the rules in `.gitleaks.toml`.
 *
 * ⚠️  THE SEPARATOR IS `[ \t]*`, NEVER `\s*`. THIS COST FOUR FALSE POSITIVES.
 *
 *     `\s` MATCHES NEWLINES. With `\s*[:=]\s*`, an EMPTY assignment —
 *     `CRON_SECRET=` on its own line, which is what an example file
 *     correctly contains — let the pattern step over the line break and
 *     capture text from the following lines. It reported "CRON_SECRET, value
 *     LIVE…16 chars" against a line whose value is the empty string.
 *
 *     Every one of the four was in a `.env.*.example` file, so the scanner's
 *     first run flagged the very files that exist to hold no secrets. A
 *     scanner that cries wolf on its own example files gets switched off,
 *     which is worse than not having one.
 */
const RULES = [
  {
    id: "service-role-key",
    what: "Supabase service_role key — bypasses RLS entirely",
    // The value charset includes `.` so a JWT matches across all three
    // segments. An alphanumeric-only run stops at the first dot and misses
    // the real key; that is the defect found in an externally proposed rule.
    re: /(?:supabase[_-]?service[_-]?role[_-]?key|service[_-]?role[_-]?key)[ \t]*[:=][ \t]*['"`]?(eyJ[A-Za-z0-9_.-]{20,}|[A-Za-z0-9_-]{40,})/gi,
  },
  {
    id: "razorpay-secret",
    what: "Razorpay key or webhook secret",
    re: /razorpay[_-]?(?:key[_-]?secret|webhook[_-]?secret|secret)[ \t]*[:=][ \t]*['"`]?([A-Za-z0-9_-]{16,})/gi,
  },
  {
    id: "postgres-url",
    what: "Postgres connection string with an inline password",
    /**
     * The PASSWORD is the capture, not the whole URL.
     *
     * With the URL captured, the placeholder check never fired: it tests the
     * START of the captured text, and every one of these starts `postgres…`.
     * So six template connection strings whose password is the literal word
     * `PASSWORD` were reported as leaked credentials. Capturing the password
     * lets the same placeholder rule that handles every other value handle
     * this one too.
     */
    re: /postgres(?:ql)?:\/\/[^:@\s/]+:([^@\s/]{6,})@[^\s/'"`]+/gi,
  },
  {
    id: "jwt",
    what: "A JWT (may be a signed service token)",
    re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  },
  {
    id: "private-key",
    what: "A PEM private key block",
    re: /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/g,
  },
  {
    id: "test-login-hash",
    what: "TEST_LOGIN_PASSWORD_SCRYPT — opens /demo/personas and the test lab",
    /**
     * The HASH BODY is the capture, so a redaction can be recognised.
     *
     * `set-lower-env-login.ts` prints `TEST_LOGIN_PASSWORD_SCRYPT=scrypt$…`
     * to confirm what it wrote WITHOUT echoing the hash — exactly the right
     * thing for that script to do, and the scanner reported it as a leak.
     * Matching the whole assignment made the value un-inspectable; capturing
     * what follows `scrypt$` lets the placeholder rule see `…`.
     */
    re: /TEST_LOGIN_PASSWORD_SCRYPT[ \t]*[:=][ \t]*['"`]?\\?\$?scrypt\$([^\s'"`]+)/gi,
  },
  {
    id: "cron-secret",
    what: "CRON_SECRET — authorises the campaign sweep",
    re: /CRON_SECRET[ \t]*[:=][ \t]*['"`]?([A-Za-z0-9_-]{12,})/gi,
  },
];

/**
 * A value that is definitionally not a secret. Kept deliberately short: every
 * entry is a way for a real finding to be dismissed, so each has to be a
 * placeholder no real credential could be.
 */
/**
 * `…`, `...` and `***` are REDACTIONS — a value that has already been hidden.
 * Reporting one as a leak trains the reader to ignore the report, and the
 * code that produced it was doing the right thing.
 */
const PLACEHOLDER_WORD = /^(?:your[_-]|changeme|placeholder|xxx+|<|\.\.\.|…|\*{2,}|sk_test_|rzp_test_|example|dummy|redacted|removed)/i;

/**
 * A SCREAMING_SNAKE token standing in for a value — `PASSWORD`, `PROJECT_REF`,
 * `QA_POOLER`, `LIVE_CRON_SECRET`. No real credential is upper-case and
 * underscores only, and every example file here uses that convention.
 *
 * ⚠️  CASE-SENSITIVE, AND SEPARATE FROM THE WORD LIST FOR THAT REASON.
 *
 *     Folded into the case-insensitive list it became `/^[A-Z][A-Z0-9_]{3,}$/i`,
 *     where `[A-Z]` also matches lower case — so it would have exempted
 *     `abcd_efgh_ijkl`, i.e. a large family of REAL secrets, from every rule
 *     in this file. An allowlist entry that silently widens is worse than no
 *     allowlist: the report stays green and the reason is invisible.
 */
const PLACEHOLDER_TOKEN = /^[A-Z][A-Z0-9_]{3,}$/;

const isPlaceholder = (value) => PLACEHOLDER_WORD.test(value) || PLACEHOLDER_TOKEN.test(value);

/**
 * Paths where a key-shaped string cannot be a real key.
 *
 * ⚠️  `supabase/migrations/` IS NOT HERE, ON PURPOSE.
 *
 *     An external review proposed exempting the whole directory. Migrations
 *     are hand-written SQL and are exactly where a connection string gets
 *     pasted "just to test something". The exemption is not even needed: the
 *     95 `service_role` occurrences there are all `grant execute … to
 *     service_role`, which no rule above matches, because none of them fires
 *     on a bare identifier — only on an assignment with a value.
 */
const ALLOW_PATHS = [
  /^\.env\.example$/,
  /^package-lock\.json$/,
  /^\.gitleaks\.toml$/,
  // The scanner and its test necessarily contain secret-SHAPED strings: the
  // patterns themselves, and the fixtures that prove each pattern fires.
  // Exempted by exact path, not by a `scripts/` wildcard — every other script
  // in that directory is scanned.
  /^scripts[/\\]scan-secrets\.mjs$/,
  /^scripts[/\\]scan-secrets\.test\.mjs$/,
];

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      if (dir === ROOT && ROOT_ONLY_SKIP_DIRS.has(entry.name)) continue;
      yield* walk(join(dir, entry.name));
    } else if (entry.isFile()) {
      yield join(dir, entry.name);
    }
  }
}

const findings = [];
let scanned = 0;

for (const absolute of walk(ROOT)) {
  const rel = relative(ROOT, absolute).split(sep).join("/");
  if (ALLOW_PATHS.some((re) => re.test(rel))) continue;
  if (SKIP_ENV_LOCAL && rel === ".env.local") continue;

  const dot = rel.lastIndexOf(".");
  const ext = dot === -1 ? "" : rel.slice(dot);
  // Extensionless dotfiles like `.env.local` end in `.local`; a bare `.env`
  // ends in `.env`. Both are covered by SCAN_EXT.
  const isEnv = /(^|\/)\.env(\.|$)/.test(rel);
  if (!isEnv && !SCAN_EXT.has(ext)) continue;

  let size = 0;
  try { size = statSync(absolute).size; } catch { continue; }
  if (size > 2_000_000) continue;

  let text = "";
  try { text = readFileSync(absolute, "utf8"); } catch { continue; }
  scanned++;

  for (const rule of RULES) {
    rule.re.lastIndex = 0;
    let match;
    while ((match = rule.re.exec(text)) !== null) {
      const captured = match[1] ?? match[0];
      if (isPlaceholder(captured)) continue;
      const line = text.slice(0, match.index).split("\n").length;
      findings.push({
        file: rel, line, rule: rule.id, what: rule.what,
        // Never print the secret. A scanner that echoes the credential into a
        // CI log has moved it somewhere new.
        preview: `${captured.slice(0, 4)}…${captured.length} chars`,
      });
    }
  }
}

if (!QUIET) console.log(`scanned ${scanned} files`);

if (findings.length === 0) {
  console.log("✓ no secrets found in the working tree");
  process.exit(0);
}

console.log(`\n✗ ${findings.length} possible secret(s):\n`);
for (const f of findings) {
  console.log(`  ${f.file}:${f.line}`);
  console.log(`    ${f.rule} — ${f.what}`);
  console.log(`    value: ${f.preview}\n`);
}
console.log("If any is real: ROTATE IT. Deleting the line is not enough once it has travelled.\n");
process.exit(1);
