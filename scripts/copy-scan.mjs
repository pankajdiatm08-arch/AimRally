#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  copy:scan — never tell a user what we are withholding from them
 * ═══════════════════════════════════════════════════════════════════════
 *  Two rules, both learned the hard way from copy that shipped:
 *
 *  1. A DORMANT FEATURE IS ABSENT, NOT ANNOUNCED. Roughly thirty pages
 *     used to render "X is switched off". That tells a visitor the
 *     capability exists AND that somebody decided they may not have it —
 *     which invites a support ticket about a thing that may never ship,
 *     and reads as a broken product rather than a small one. CLAUDE.md
 *     already says dormant verticals are absent from the payload rather
 *     than hidden; this is the same rule for pages and controls.
 *
 *  2. OUR RELEASE MACHINERY IS NOT USER-FACING VOCABULARY. The worst
 *     offender told a mentor the feature "can be enabled globally, for
 *     learning partners, or just for selected user IDs from the feature
 *     console" — an admin console's data model, printed on a mentor's
 *     screen.
 *
 *  ⚠️  ADMIN SURFACES ARE EXEMPT AND MUST STAY THAT WAY. An operator's
 *      whole job is seeing which switch is where; hiding flag state from
 *      /admin/flags would make the console useless.
 *
 *  ⚠️  SO ARE A SMALL NUMBER OF PLACES WHERE SILENCE IS WORSE — a checkout
 *      that must say "nothing was charged", a sign-in page for somebody
 *      locked out, a learner arriving at a live class. Each is listed
 *      individually below WITH ITS REASON, so the exemption is a decision
 *      on the record rather than a hole.
 */
import { readdirSync, readFileSync, statSync } from "fs";
import { join, relative } from "path";

const ROOT = process.cwd();
const red = (s) => `\x1b[31m${s}\x1b[0m`;
const green = (s) => `\x1b[32m${s}\x1b[0m`;
const dim = (s) => `\x1b[2m${s}\x1b[0m`;

/** Copy that announces a feature is off. */
const ANNOUNCES_OFF = [
  /\bis switched off\b/i,
  /\bare switched off\b/i,
  /\bis currently off\b/i,
  /\bare currently off\b/i,
  /\bswitched off (at the moment|right now|for now|platform-wide)\b/i,
  /\b(is|are) not enabled\b/i,
];

/** Copy that exposes how we gate things. */
const LEAKS_MECHANISM = [
  /feature console/i,
  /feature flags? console/i,
  /release console/i,
  /selected user IDs/i,
  /(for|during|in) (a |this |your )?(current )?(controlled )?rollout\b/i,
  /enabled globally/i,
  /from feature flags\b/i,
  /an administrator can (stage|enable)/i,
  // "product gate", "the gate is on/off" — the vocational-page leak this
  // scanner missed: it names the mechanism ("gate") rather than the effect.
  /\b(product |feature )?gate is (on|off)\b/i,
  /\benabled by (operations|an admin|staff)\b/i,
  /\bnot (yet )?enabled by (operations|an admin|staff)\b/i,

  // ── 25 Aug: every pattern below is here because THIS SCANNER PASSED
  //    CLEAN while the copy it should have caught was live in the product.
  //    Each one is a real string that shipped, not a hypothetical.
  //
  // "…until the cost-planner feature is enabled by an administrator."
  // The rule above could not catch it: `\ban admin\b` cannot match
  // "administrator", because there is no word boundary after "admin".
  //
  // Scoped to the GATING verbs on purpose. A bare `/by an administrator/`
  // also flagged `"removed by an administrator"` — a cohort audit reason,
  // which is a factual account of what happened to that person and exactly
  // the kind of thing they are entitled to read.
  /\b(enabled|activated|turned on|switched on|unlocked) by an administrator\b/i,
  // "Create a … schedule when the feature is enabled." — a caveat about our
  // switchboard inside a card selling what the product does.
  /\bthe feature is enabled\b/i,
  /\bafter the feature\b/i,
  // "Payout onboarding is currently paused by the release team." — our org
  // chart, shown to a partner waiting to be paid.
  /\brelease team\b/i,
  /\bcurrently paused by\b/i,
  // "A finance operator creates or verifies your linked account in
  // Razorpay… stores only the opaque acc_… reference and KYC verdict."
  // Internal role, vendor name, and internal identifier format, all at once.
  /\bfinance operator\b/i,
  /\bKYC verdict\b/i,
  // "The payment gateway is not configured yet." — reports our setup state
  // to a customer mid-checkout, and reads as though they did something
  // wrong. Deliberately narrow: `/not configured/` alone would flag the
  // developer setup banner and the demo launcher, which are operator
  // surfaces where saying so is the whole point.
  /\b(payment )?gateway is not configured\b/i,
];

/**
 * Copy that DEFENDS the product against a comparison nobody made.
 *
 * "This is an in-house, rule-based guide—not an opaque AI score. Each
 * suggestion states the fact that triggered it." — every clause describes
 * our technique: that we use rules, that we do not use a model, that each
 * row carries its trigger. A learner reading their own progress does not
 * need any of it, and denying an accusation invites the doubt it answers.
 *
 * The honest version is to show the reason on each row, which that screen
 * already did. Demonstrate it; do not describe it.
 */
const DEFENDS_ITSELF = [
  /\brule-based\b/i,
  /\bopaque AI\b/i,
  /\bAI score\b/i,
  /\bnot an? (opaque|black.box)\b/i,
  /\bblack box\b/i,
];

/**
 * Files where the message is load-bearing. Each entry is a REASON, not a
 * convenience — if you add one, say why silence would be worse.
 */
const EXEMPT = new Map([
  ["src/app/sessions/[id]/checkout/page.tsx", "must say 'nothing was charged' to somebody who came here to pay"],
  ["src/app/series/[id]/checkout/page.tsx", "same: money-adjacent silence is worse than a wordy page"],
  ["src/app/login/phone/page.tsx", "somebody locked out of their account needs a route in, not a 404"],
  ["src/app/auth/callback/route.ts", "a real sign-in link failed; the user must be told why"],
  ["src/app/support/page.tsx", "a person with a payment problem has to land somewhere"],
  ["src/app/sessions/[id]/live/page.tsx", "a learner is about to attend a class they paid for"],
  ["src/app/sessions/[id]/live/realtimekit/page.tsx", "same, mid-class — offer the room that works"],
  ["src/app/settings/notifications/page.tsx", "transactional notices are locked ON; saying so is the transparency"],
  ["src/lib/api/codes.ts", "error-code catalogue, not rendered copy"],
  // Feature-flag seed metadata. These `description` and `label` strings are
  // written FOR the admin flags console — the one audience that must see the
  // vendor, the mechanism and the risk in order to decide whether to flip a
  // switch. Naming Razorpay Route and a KYC verdict there is the job; the
  // same words in a partner-facing card were the bug (fixed 25 Aug).
  ["src/lib/db/mock/store.ts", "flag descriptions are admin-console copy by definition"],
]);

const isAdmin = (rel) => rel.includes("/admin/");

/**
 * ⚠️  API MESSAGES ARE NOT EXEMPT, AND ASSUMING THEY WERE WAS WRONG.
 *
 *     The first version of this scanner counted `/api/` findings and passed
 *     them, on the reasoning that a 403 body is only visible in devtools.
 *     That is false in this codebase: 79 client components do
 *     `setError(json.error?.message)` and render it. Sixty routes answering
 *     "Cohorts are switched off" were sixty pieces of user-facing copy
 *     stored in API code.
 *
 *     Flag-gated refusals now go through `failDisabled()` and share one
 *     string, so there is one place to review instead of sixty.
 *
 *     Thrown service errors are still excused — `failFromError` replaces the
 *     message with curated copy from `humanise()` before it reaches a
 *     client, so the throw text never renders. A plain RETURNED string is
 *     still checked: refundPolicy.ts set `basis: "refund tiers are switched
 *     off…"` and /orders/[id]/withdraw renders `{quote.basis}` verbatim.
 */

/**
 * Looks BACK a few lines, because a formatted throw puts the message on its
 * own line:
 *
 *     throw new DataError(
 *       "FEATURE_DISABLED",
 *       "Payments are switched off."     ← the line we are testing
 *     );
 */
const isThrow = (lines, i) => {
  for (let j = i; j >= Math.max(0, i - 3); j--) {
    if (/\bthrow new \w*Error\(/.test(lines[j] ?? "")) return true;
  }
  return false;
};

const walk = (dir, out = []) => {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(e) && !/\.test\.tsx?$/.test(e)) out.push(p);
  }
  return out;
};

const findings = [];
let thrownCount = 0;

for (const file of walk(join(ROOT, "src"))) {
  const rel = relative(ROOT, file).replace(/\\/g, "/");
  if (isAdmin(rel) || EXEMPT.has(rel)) continue;

  const lines = readFileSync(file, "utf8").split(/\r?\n/);

  /**
   * ⚠️  TRACKS WHETHER WE ARE INSIDE A BLOCK COMMENT, because the naive
   *     "does the line start with * or //" test flagged the scanner's own
   *     explanatory comments — a JSX `{/* … *\/}` spanning four lines has
   *     three continuation lines starting with an ordinary word.
   */
  let inBlock = false;

  lines.forEach((line, i) => {
    const t = line.trim();
    const opens = /\/\*/.test(line);
    const closes = /\*\//.test(line);
    const wasInBlock = inBlock;
    if (opens && !closes) inBlock = true;
    else if (closes) inBlock = false;

    if (wasInBlock || inBlock || t.startsWith("*") || t.startsWith("//") || (opens && closes)) return;

    const off = ANNOUNCES_OFF.find((r) => r.test(line));
    const mech = LEAKS_MECHANISM.find((r) => r.test(line));
    const defends = DEFENDS_ITSELF.find((r) => r.test(line));
    if (!off && !mech && !defends) return;

    if (isThrow(lines, i)) { thrownCount++; return; }
    findings.push({
      rel, line: i + 1,
      kind: mech ? "leaks our gating mechanism"
        : defends ? "describes our technique instead of showing the result"
        : "announces a feature is off",
      text: t.slice(0, 120),
    });
  });
}

console.log(`\nStatic copy scan over src/**/*.tsx\n`);
console.log(dim("A dormant feature should be absent — notFound() for a page,"));
console.log(dim("return null for a control. Admin surfaces are exempt.\n"));

if (findings.length === 0) {
  console.log(green(`✓ No findings.`));
} else {
  for (const f of findings) {
    console.log(`${red("FINDING")} ${f.rel}:${f.line} — ${f.kind}`);
    console.log(`        ${dim(f.text)}`);
  }
  console.log(`\n${red(`✗ ${findings.length} finding(s).`)}`);
}

// Reported, not enforced: failFromError() swaps a thrown message for curated
// copy before it reaches a client, so these never render.
console.log(dim(`\n${thrownCount} thrown service error(s) mention a disabled feature.`));
console.log(dim(`Not enforced — failFromError() replaces the message with humanise() copy.`));

process.exit(findings.length === 0 ? 0 : 1);
