#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WHERE DOES A LEARNER SEE THE WORD "REFUND"?
 * ═══════════════════════════════════════════════════════════════════════
 *  The instruction: do not advertise refunds. Keep them findable by somebody
 *  who wants one, not visible to somebody who did not.
 *
 *  ⚠️  ONE PLACE MUST KEEP IT, AND THAT IS NOT NEGOTIABLE. The Consumer
 *      Protection (E-Commerce) Rules 2020 require return and refund terms to
 *      be disclosed BEFORE purchase, and this codebase is already built
 *      around that: `order_refund_policy.acknowledged_at` exists precisely
 *      so the disclosure is evidenced, commented "Shown and ticked at
 *      checkout. Recorded because 'they were told' is a claim, and a
 *      timestamp is evidence."
 *
 *      Hiding terms pre-purchase also costs more than it saves: a buyer who
 *      only discovers them when they want out raises a CHARGEBACK, which is
 *      the gateway fee plus a dispute fee plus the refund.
 *
 *  So this classifies each mention by surface rather than counting them:
 *
 *    shopfront   — landing, discover, search, a class page. Should be SILENT.
 *    checkout    — the disclosure. MUST stay.
 *    aftercare   — orders, withdraw, invoice. Plain wording, no encouragement.
 *    partner     — the mentor's own terms screens. Their business; fine.
 *    staff       — admin consoles. Fine.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const SURFACES = [
  { name: "shopfront", verdict: "should be SILENT", paths: [
    "src/app/page.tsx", "src/app/discover", "src/app/search", "src/app/topics",
    "src/app/sessions/[id]/page.tsx", "src/app/campaigns/[id]/page.tsx",
    "src/app/mentors", "src/components/landing", "src/components/discovery",
    "src/components/sessions/SessionCard.tsx", "src/components/sessions/CampaignCard.tsx",
  ]},
  { name: "checkout", verdict: "MUST keep — pre-purchase disclosure", paths: [
    "src/components/payments", "src/app/sessions/[id]/checkout",
  ]},
  { name: "aftercare", verdict: "plain wording, no encouragement", paths: [
    "src/app/orders",
  ]},
  { name: "partner", verdict: "their own business", paths: [
    "src/app/mentor",
  ]},
  { name: "staff", verdict: "internal", paths: [
    "src/app/admin", "src/components/admin",
  ]},
  /**
   * ⚠️  A MIXED SURFACE, AND THE ONLY ONE. Every member of a batch loads the
   *     cohort page — learner, mentor and coordinator see the same route. The
   *     institution's refund controls (157/162) live there behind
   *     `cohort.isAdmin`, which this scanner cannot see, so a mention here is
   *     neither automatically fine (like `admin/`) nor automatically wrong
   *     (like the shopfront).
   *
   *     Listed anyway rather than left unclassified: the point of the audit is
   *     that somebody reads the mentions, and copy on a page a learner loads
   *     is exactly what would otherwise get added without anybody looking.
   */
  { name: "cohort", verdict: "MIXED — learners load this page too; check the gate", paths: [
    "src/app/cohorts", "src/components/money/RefundLearner.tsx",
  ]},
];

function walk(dir, out = []) {
  let entries;
  try { entries = readdirSync(dir); } catch { return out; }
  for (const e of entries) {
    const full = join(dir, e);
    let st; try { st = statSync(full); } catch { continue; }
    if (st.isDirectory()) walk(full, out);
    else if (/\.tsx$/.test(full) && !/\.test\./.test(full)) out.push(full);
  }
  return out;
}

function filesFor(paths) {
  const out = [];
  for (const p of paths) {
    let st; try { st = statSync(p); } catch { continue; }
    if (st.isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

/**
 * ⚠️  THIS CHECKS FOR AN INVITATION TO LEAVE, NOT FOR THE WORD "REFUND".
 *
 *     A word ban would be theatre: rewording "get a refund" to "your money
 *     comes back" changes nothing about how salient the exit is, and passing
 *     a scanner by paraphrase is worse than failing it honestly.
 *
 *     The real rule is about direction. Copy that INVITES a learner to leave
 *     belongs nowhere near a shopfront. Copy that states they are PROTECTED
 *     if a partner fails to deliver is a reason to buy, and it cannot
 *     increase refunds at all — a learner cannot trigger a non-delivery
 *     refund. Deleting that would remove a reason to pay a stranger up
 *     front, which is the entire product.
 */
const INVITES_EXIT = [
  /\bcancel\b/i, /\bwithdraw/i, /change your mind/i, /money.back guarantee/i,
  /easy refunds?/i, /refund polic/i, /request a refund/i, /get a refund/i,
  /claim a refund/i, /no.questions.asked/i,
];

const IS_PROTECTION = [
  /non.delivery/i, /never happens/i, /does ?n[o']t happen/i, /did not happen/i,
  /if it is cancelled/i, /protected/i, /protection/i, /comes back/i,
];

/** Prose only: quoted strings and JSX text of three words or more. */
function proseFrom(line) {
  const out = [];
  for (const m of line.matchAll(/"([^"]{10,})"|'([^']{10,})'|`([^`${}]{10,})`/g)) {
    out.push(m[1] ?? m[2] ?? m[3] ?? "");
  }
  for (const m of line.matchAll(/>([^<>{}]{10,})</g)) out.push(m[1]);
  return out.filter((s) => !/[/\\{}=]/.test(s) && s.trim().split(/\s+/).length >= 3);
}

const stripComments = (text) =>
  text.replace(/\/\*[\s\S]*?\*\//g, " ")
      .split("\n").map((l) => l.replace(/\/\/.*$/, ""))
      .filter((l) => !l.trim().startsWith("*")).join("\n");

let shopfrontHits = 0;

for (const surface of SURFACES) {
  const files = [...new Set(filesFor(surface.paths))];
  const hits = [];

  for (const f of files) {
    const lines = stripComments(readFileSync(f, "utf8")).split("\n");
    lines.forEach((line, i) => {
      for (const prose of proseFrom(line)) {
        if (!/refund|money back|comes back/i.test(prose)) continue;
        const invites = INVITES_EXIT.some((re) => re.test(prose));
        const protects = IS_PROTECTION.some((re) => re.test(prose));
        hits.push({
          where: `${relative(process.cwd(), f)}:${i + 1}`,
          prose: prose.trim(),
          kind: invites && !protects ? "invites an exit" : protects ? "states protection" : "unclassified",
        });
      }
    });
  }

  const problems = surface.name === "shopfront"
    ? hits.filter((h) => h.kind !== "states protection")
    : [];

  console.log(`\n${"─".repeat(72)}`);
  console.log(`${surface.name.toUpperCase().padEnd(12)} ${surface.verdict}   —   ${hits.length} mention(s)`);
  console.log("─".repeat(72));
  for (const h of hits) {
    const mark = surface.name === "shopfront" && h.kind !== "states protection" ? "  ✗" : "  ·";
    console.log(`${mark} ${h.where}   [${h.kind}]`);
    console.log(`     "${h.prose.slice(0, 140)}"`);
  }
  shopfrontHits += problems.length;
}

console.log(`\n${"═".repeat(72)}`);
console.log(shopfrontHits === 0
  ? "no shopfront copy invites a learner to leave — protection statements are kept on purpose"
  : `${shopfrontHits} shopfront mention(s) invite an exit — each needs a decision`);

/**
 * ⚠️  THIS CANNOT VERIFY THE CHECKOUT DISCLOSURE, AND MUST NOT BE READ AS
 *     HAVING DONE SO.
 *
 *     The pre-purchase terms are DATA — tier labels and descriptions come
 *     from `refund_policies`, so nothing about them appears in a `.tsx`
 *     file and a source scan sees zero. It IS rendered:
 *     `sessions/[id]/checkout/page.tsx` loads the tiers and shows the
 *     non-delivery promise unconditionally, with a comment recording that
 *     nesting it inside `policy &&` once meant a session with no tier showed
 *     no promise at all.
 *
 *     Verifying it renders needs a live page load, not a grep.
 */
console.log("\nnote: the checkout disclosure is data-driven and invisible to a source scan.");
console.log("      it is rendered unconditionally in sessions/[id]/checkout — verify with a page load.");
process.exit(shopfrontHits === 0 ? 0 : 1);
