#!/usr/bin/env node
/**
 * ===========================================================================
 *  A LINK TO A SWITCHED-OFF FEATURE
 * ===========================================================================
 *  Finds `<Link href="/x">` where `/x` is a page guarded by a feature flag,
 *  and the file doing the linking never mentions that flag.
 *
 *  !!  WHY THIS EXISTS. The partner dashboard told every verified partner to
 *      "Choose your refund terms" and ticked "Set up how you get paid" while
 *      `enableRefundPolicies` and `enablePayoutOnboarding` were both
 *      `rollout=none`. One was a dead prompt; the other was a green tick
 *      asserting a capability the product could not deliver. Neither the
 *      checklist nor the chip row read a flag.
 *
 *      The guarded PAGE fails closed correctly — that was never the bug. The
 *      bug is upstream: the product offers a door it knows is locked, and the
 *      person only finds out after clicking.
 *
 *  !!  THIS IS A LIST OF CANDIDATES, NOT DEFECTS, AND IT EXITS 0.
 *
 *      The heuristic is "does this file mention the flag". It cannot see:
 *        · a parent component that already gated this subtree;
 *        · gating in a layout;
 *        · a flag read through a variable or a prop;
 *        · a link that is CORRECT to show when off (a marketing page that
 *          explains a feature, or a route that degrades to an explanation
 *          rather than a 404).
 *
 *      Treat every hit as "go and look", which is why this reports rather
 *      than fails. A gate that cries wolf gets muted, and then the real one
 *      is missed too.
 *
 *  Usage:  node scripts/verify-flag-links.mjs [--strict]
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const STRICT = process.argv.includes("--strict");
const SRC = join(process.cwd(), "src");
const APP = join(SRC, "app");

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry)) out.push(p);
  }
  return out;
}

/** `src/app/mentor/payouts/page.tsx` -> `/mentor/payouts` */
function routeOf(file) {
  const rel = relative(APP, file).replace(/\\/g, "/");
  if (!rel.endsWith("/page.tsx") && rel !== "page.tsx") return null;
  const seg = rel.replace(/\/?page\.tsx$/, "");
  if (seg === "") return "/";
  // Route groups `(x)` contribute nothing to the URL.
  const path = seg.split("/").filter((s) => !/^\(.*\)$/.test(s)).join("/");
  return `/${path}`;
}

const FLAG_RE = /isEnabled\(\s*["'`](\w+)["'`]\s*\)|flags\.(\w+)\s*===\s*true|flags\[["'](\w+)["']\]/g;
function flagsIn(text) {
  const out = new Set();
  for (const m of text.matchAll(FLAG_RE)) {
    const k = m[1] ?? m[2] ?? m[3];
    if (k && k.startsWith("enable")) out.add(k);
  }
  return out;
}

/**
 * ⚠️  "READS A FLAG" IS NOT "IS GATED BY A FLAG", AND CONFLATING THEM MAKES
 *     THIS TOOL WORTHLESS.
 *
 *     The first version of this scan reported 158 candidates, almost all
 *     noise. `/login` reads five flags to decide which SIGN-IN METHODS to
 *     offer; the page itself always renders, so linking to it is correct
 *     whatever those flags say. The home page reads thirteen for optional
 *     sections. Reporting those buries the two real ones.
 *
 *     What actually matters is a page that REFUSES when the flag is off —
 *     a negated flag test followed closely by `notFound()` or an early
 *     `return`. That is the door that is locked, and linking to it without
 *     checking is how a learner clicks and lands on nothing.
 */
function gatingFlagsIn(text) {
  const out = new Set();
  const negated = [
    /if\s*\(\s*!\s*\(?\s*await\s+isEnabled\(\s*["'`](\w+)["'`]\s*\)\s*\)?\s*\)/g,
    /if\s*\(\s*!\s*flags\.(\w+)\s*\)/g,
    /if\s*\(\s*(?:config\.)?flags\.(\w+)\s*!==\s*true\s*\)/g,
    /if\s*\(\s*!\s*(?:config\.)?flags\[["'](\w+)["']\]\s*\)/g,
  ];
  for (const re of negated) {
    for (const m of text.matchAll(re)) {
      const key = m[1];
      if (!key || !key.startsWith("enable")) continue;
      // Does a refusal follow within a few lines?
      const after = text.slice(m.index, m.index + 420);
      if (/notFound\(\)|redirect\(|return\s/.test(after)) out.add(key);
    }
  }
  return out;
}

// ── 1. Which page routes are flag-guarded, and by what? ────────────────
const files = walk(SRC);
const routeFlags = new Map();
for (const file of files) {
  const route = routeOf(file);
  if (!route) continue;
  const f = gatingFlagsIn(readFileSync(file, "utf8"));
  if (f.size) routeFlags.set(route, f);
}

/**
 * Reviewed and accepted, with the reason. Keyed `from → href`.
 *
 * ⚠️  AN ALLOWLIST IS THE POINT, NOT A COMPROMISE. Without one this gate
 *     reports the same ten known-safe links forever, and a gate that is
 *     always red is one nobody reads — which is how the live 404 below
 *     survived in the first place. Every entry states why it is safe, so
 *     the next person can disagree with a specific claim instead of a
 *     blanket exemption.
 *
 *     Removing an entry is how you re-open the question.
 */
const REVIEWED = new Map(Object.entries({
  "src/app/login/LoginForm.tsx→/signup":
    "Sign-in and sign-up are the paired doors of one flow and share " +
    "`enablePhoneOtpLogin`. If it is ever turned off, BOTH forms need " +
    "rework, not just this link — revisit here at that point.",
  "src/app/login/phone/PhoneSignInForm.tsx→/signup":
    "Same pairing as LoginForm above.",
  "src/app/mentor/assessments/page.tsx→/mentor/assessments/new":
    "Inside the gated subtree: this page refuses on the same flag, so it " +
    "cannot render a link that outlives the gate.",
  "src/app/mentor/assessments/runs/[runId]/page.tsx→/mentor/assessments":
    "Same gated subtree.",
  "src/app/mentor/assessments/[id]/page.tsx→/mentor/assessments":
    "Same gated subtree — verified: this page gates on enableAssessments.",
  "src/components/discovery/EmptyDiscovery.tsx→/topics":
    "`enableTopicFollows` ships on. Worth gating if that ever changes; " +
    "left as-is rather than adding a flag read to a presentational card.",
  "src/components/mentors/ActivationChecklist.tsx→/topics":
    "As above.",
  "src/app/progress/page.tsx→/referrals":
    "`enableReferrals` resolves TRUE at runtime — verified over HTTP, " +
    "/referrals answers 200. The CSV column read that suggested otherwise " +
    "was mis-parsed by embedded commas in the description field.",
  "src/app/research/manage/[id]/page.tsx→/research":
    "Reachable only by someone who already owns a study, which requires " +
    "the feature to have been on. Low severity; genuinely a candidate if " +
    "the flag is turned off with studies in flight.",
}));

// ── 2. Every literal internal link, and who writes it ──────────────────
const LINK_RE = /href=\{?["'`](\/[A-Za-z0-9\-_/]*)["'`]/g;
const findings = [];
let accepted = 0;
for (const file of files) {
  const text = readFileSync(file, "utf8");
  const mine = flagsIn(text);
  const lines = text.split("\n");

  for (const [i, line] of lines.entries()) {
    for (const m of line.matchAll(LINK_RE)) {
      const href = m[1].replace(/\/$/, "") || "/";
      const guards = routeFlags.get(href);
      if (!guards) continue;

      // Does the linking file check ANY of the flags guarding that route?
      const checked = [...guards].some((g) => mine.has(g));
      if (checked) continue;

      // Linking to itself is not a finding.
      if (routeOf(file) === href) continue;

      const from = relative(process.cwd(), file).replace(/\\/g, "/");
      if (REVIEWED.has(`${from}→${href}`)) { accepted++; continue; }

      findings.push({
        from: relative(process.cwd(), file).replace(/\\/g, "/"),
        line: i + 1,
        href,
        guards: [...guards].join(", "),
        snippet: line.trim().slice(0, 74),
      });
    }
  }
}

console.log(`\n  ${routeFlags.size} flag-guarded page route(s)`);
console.log(`  ${findings.length} unreviewed link(s); ${accepted} reviewed and accepted\n`);

if (findings.length === 0) {
  console.log("  nothing to review\n");
  process.exit(0);
}

const byHref = new Map();
for (const f of findings) {
  if (!byHref.has(f.href)) byHref.set(f.href, []);
  byHref.get(f.href).push(f);
}

for (const [href, list] of [...byHref.entries()].sort((a, b) => b[1].length - a[1].length)) {
  console.log(`  ${href}   guarded by ${list[0].guards}`);
  for (const f of list) console.log(`      ${f.from}:${f.line}  ${f.snippet}`);
  console.log("");
}

console.log("  Each of these is a CANDIDATE. A parent may already gate it, or the");
console.log("  link may be correct when the feature is off. Go and look.\n");

process.exit(STRICT ? 1 : 0);
