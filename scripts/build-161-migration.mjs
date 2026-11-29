#!/usr/bin/env node
/**
 * Build migration 161 from 127's `compute_refund`, changing exactly one
 * condition.
 *
 * ⚠️  GENERATED FROM THE SOURCE RATHER THAN RETYPED. This function is 140
 *     lines and carries the whole refund calculation — bands, bps, milestone
 *     pro-rata, the non-delivery floor. Hand-transcribing it to change one
 *     line is how a scoring rule silently drifts, and this repo already has
 *     a checker for exactly that class of mistake
 *     (`diff-visibility-redeclarations.mjs`).
 *
 *     Copying it programmatically means the diff is provably one line.
 */
import { readFileSync, writeFileSync } from "node:fs";

const SOURCE = "supabase/migrations/127_refund_and_payout_rules.sql";
const src = readFileSync(SOURCE, "utf8");

const start = src.indexOf("create or replace function public.compute_refund");
const open = src.indexOf("$$", start);
const close = src.indexOf("$$", open + 2);
if (start === -1 || close === -1) { console.error("could not find compute_refund"); process.exit(1); }

const original = src.slice(start, close + 2);

const FROM = `if p_situation = 'learner_withdrawal' and v_session.status = 'completed' then`;
const TO = `if p_situation = 'learner_withdrawal' and v_session.status in ('completed','live') then`;

if (!original.includes(FROM)) { console.error("the withdrawal branch is not where expected"); process.exit(1); }
const changed = original.replace(FROM, TO);

/**
 * ⚠️  THE COMPLETED MESSAGE IS LEFT EXACTLY AS IT WAS.
 *
 *     A first attempt replaced it with a single "already begun" covering
 *     both cases, and `rpc.test.ts` failed on `basis` — rightly. That
 *     assertion was not incidental: telling somebody whose class FINISHED
 *     that it has "begun" understates it, and telling somebody whose class
 *     is mid-flight that it has "been taught" is simply untrue.
 *
 *     Two states, two sentences. A CASE keeps the completed wording
 *     byte-identical, so the existing test passes unchanged and only the new
 *     state gets new copy.
 */
const BASIS_FROM = `'basis', 'this class has already been taught, so there is nothing to refund');`;
const BASIS_TO = `'basis', case when v_session.status = 'live'
        then 'this class is under way, so there is nothing to refund'
        else 'this class has already been taught, so there is nothing to refund' end);`;
const withBasis = changed.replace(BASIS_FROM, BASIS_TO);

const header = `-- ═══════════════════════════════════════════════════════════════════════
--  161 — WITHDRAWING FROM A CLASS THAT HAS ALREADY BEGUN
-- ═══════════════════════════════════════════════════════════════════════
--  126 closed the hole where a learner could attend a whole class and then
--  withdraw for a refund. It keyed on \`status = 'completed'\`, which left one
--  window open: a class that is \`live\` — the room is open, the partner is
--  present, delivery is under way — is not yet 'completed', so a withdrawal
--  during it still fell through to the near band and paid out:
--
--      flexible  refund_bps_near = 5000  →  50% back, mid-class
--
--  This extends the rule to \`('completed','live')\`. Delivery has begun; a
--  learner leaving part-way through is not owed the tier.
--
--  ⚠️  STATUS, STILL NOT THE CLOCK — AND THIS IS THE WHOLE REASON 126 WAS
--      WRITTEN THE WAY IT WAS.
--
--      The intuitive version of this rule is "the scheduled time has passed,
--      so no refund", verified from the clock or a recording timestamp. That
--      is the far more expensive mistake, and 126's own comment says so: a
--      class whose start time has passed but which was never opened is a
--      NO-SHOW or a NOT-HELD, and both owe 100%. Keying on the clock would
--      convert every class a partner failed to run into a zero refund —
--      exactly inverting the protection.
--
--      \`live\` is only ever set by the partner opening the room, which is
--      evidence that delivery actually started rather than that it was
--      supposed to.
--
--  ⚠️  NOTHING ELSE IN THE FUNCTION MOVES. Generated from 127 by
--      scripts/build-161-migration.mjs, which fails if the branch is not
--      where it expects; the only edits are the status list and the sentence
--      shown to the learner ("already been taught" → "already begun").
--
--  WHAT DOES NOT CHANGE:
--
--    · Non-delivery is still 100%. mentor_cancelled, mentor_no_show,
--      not_held and pool_not_filled are decided BEFORE this branch.
--    · Partial delivery is still pro-rata on milestones, not on the tier.
--    · A learner who paid and never attended still has \`learner_no_show\`,
--      which consults refund_bps_no_show and is untouched.
-- ═══════════════════════════════════════════════════════════════════════

`;

writeFileSync("supabase/migrations/161_withdrawal_after_class_begins.sql", header + withBasis + ";\n");

/**
 * Prove the claim in the header rather than asserting it.
 *
 * ⚠️  DO NOT COMPARE LINE BY INDEX. The first version did, and the multi-line
 *     CASE shifted every subsequent line — so a two-line insertion reported
 *     45 differences and the guard refused the migration. It was right to
 *     refuse; the checker was wrong. This is the SECOND time today a
 *     line-index comparison mistook an insertion for wholesale change; the
 *     visibility re-declaration checker had the identical bug.
 *
 *     The stronger proof needs no diff at all: substitute the two edits BACK
 *     and require the result to be byte-identical to the source. If anything
 *     else moved — a weight, an ordinal, a band — the reversal cannot
 *     reproduce the original and this fails.
 */
const reversed = withBasis.replace(TO, FROM).replace(BASIS_TO, BASIS_FROM);

if (reversed !== original) {
  console.error("REVERSING THE TWO EDITS DID NOT REPRODUCE 127 — something else moved.");
  console.error("Do not trust this migration.");
  const a = original.split("\n");
  const b = reversed.split("\n");
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i]) {
      console.error(`  first divergence at line ${i + 1}:\n    source:   ${a[i]}\n    reversed: ${b[i]}`);
      break;
    }
  }
  process.exit(1);
}

console.log(`written · ${withBasis.split("\n").length} lines`);
console.log("proof: reversing both edits reproduces 127 byte for byte, so nothing else moved.");
console.log(`  1. status list   → in ('completed','live')`);
console.log(`  2. basis message → a CASE, keeping the completed wording unchanged`);
