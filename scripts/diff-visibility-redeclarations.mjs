#!/usr/bin/env node
/**
 * Prove that every function 149/150/151 re-declares differs from the
 * original by exactly the visibility predicates it claims — and nothing else.
 *
 * ⚠️  A RE-DECLARATION IS A TRANSCRIPTION, AND TRANSCRIPTIONS DRIFT.
 *
 *     These functions carry scoring weights, ranking expressions, an
 *     `order by 13` positional ordinal and a `count(*) over()` total. A
 *     stray character silently reorders search results or a whole
 *     recommendation feed, and NO test in this codebase would notice —
 *     there is no golden output to compare against. So the copies get
 *     diffed mechanically rather than read.
 *
 *     Run this whenever one of them is touched again. It is cheap and it is
 *     the only thing standing between a one-line privacy fix and a silent
 *     change to what every learner sees first.
 */
import { readFileSync } from "node:fs";

const M = "supabase/migrations";

/** Each entry: the function, where it came from, where it now lives, expected added lines. */
const CASES = [
  { fn: "search_sessions", from: `${M}/028_phase_d.sql`, to: `${M}/149_visibility_in_projections.sql`, added: 1 },
  { fn: "suggested_next", from: `${M}/025_recovery_and_follows.sql`, to: `${M}/149_visibility_in_projections.sql`, added: 1 },
  { fn: "recommend_learning_feed", from: `${M}/114_search_feed_lifecycle_and_notes.sql`, to: `${M}/150_visibility_in_recommendation_feed.sql`, added: 2 },
  { fn: "generate_due_recommendation_digests", from: `${M}/099_runtime_terminology_and_relevance_hardening.sql`, to: `${M}/151_visibility_in_digest_and_partner_feed.sql`, added: 2 },
  { fn: "mentor_opportunity_feed", from: `${M}/109_partner_feed_privacy_and_liquidity.sql`, to: `${M}/151_visibility_in_digest_and_partner_feed.sql`, added: 1 },
  /**
   * `series_summary` is deliberately absent. 149 does not add a predicate to
   * it — it adds a five-line entitlement gate mirroring the policy, because
   * it is a read-by-id rather than a listing. A line-count assertion would
   * be meaningless there, so it is reviewed by eye and said so here rather
   * than quietly excluded.
   */
];

/**
 * The text from the declaration to the closing dollar quote.
 *
 * ⚠️  DO NOT LOOK FOR `\n$$;`. The first version did, and it worked for four
 *     of the five — `generate_due_recommendation_digests` ends `end; $$;` on
 *     a single line, so the extractor threw rather than silently comparing
 *     the wrong text, which is the good failure of the two. Find the OPENING
 *     dollar quote first, then the next one after it.
 */
function body(path, fn) {
  const text = readFileSync(path, "utf8");
  const start = text.indexOf(`create or replace function public.${fn}`);
  if (start === -1) throw new Error(`${fn} not found in ${path}`);
  const open = text.indexOf("$$", start);
  if (open === -1) throw new Error(`no opening dollar quote for ${fn} in ${path}`);
  const close = text.indexOf("$$", open + 2);
  if (close === -1) throw new Error(`no closing dollar quote for ${fn} in ${path}`);
  return text.slice(start, close);
}

const strip = (s) =>
  s.split("\n").map((l) => l.trim()).filter((l) => l.length > 0 && !l.startsWith("--"));

/** LCS diff, so one insertion does not report every later line as changed. */
function diff(before, after) {
  const n = before.length, m = after.length;
  const lcs = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i][j] = before[i] === after[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const added = [], removed = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (before[i] === after[j]) { i++; j++; }
    else if (lcs[i + 1][j] >= lcs[i][j + 1]) { removed.push(before[i++]); }
    else { added.push(after[j++]); }
  }
  while (i < n) removed.push(before[i++]);
  while (j < m) added.push(after[j++]);
  return { added, removed };
}

/**
 * ⚠️  A LINE DIFF CANNOT SEE AN INTRA-LINE INSERTION.
 *
 *     150 puts each predicate on its own line; 151 appends it to the end of
 *     an existing `where` clause. A plain line diff called the second one
 *     "1 removed, 1 added" and reported drift where there was none — the
 *     checker crying wolf, which is worse than no checker because the next
 *     real drift gets waved through.
 *
 *     So: count the predicates, then REMOVE them from the new text and
 *     require what is left to be identical to the original. That is immune
 *     to where the predicate was placed, and it still catches a single
 *     changed character anywhere else.
 */
const PREDICATE = /\s*and\s+\w+\.visibility\s*=\s*'public'/g;

let bad = 0;
for (const c of CASES) {
  const beforeText = body(c.from, c.fn);
  const afterText = body(c.to, c.fn);

  const addedCount = (afterText.match(PREDICATE) ?? []).length - (beforeText.match(PREDICATE) ?? []).length;
  const { added, removed } = diff(strip(beforeText), strip(afterText.replace(PREDICATE, "")));

  const pass = added.length === 0 && removed.length === 0 && addedCount === c.added;
  if (!pass) bad++;

  console.log(`${pass ? "PASS" : "FAIL"} ${c.fn}`);
  console.log(`      ${c.from.split("/").pop()} → ${c.to.split("/").pop()}`);
  console.log(`      ${addedCount} visibility predicate(s) added (expected ${c.added}); ` +
    `everything else: ${added.length} added, ${removed.length} removed (expected 0/0)`);
  for (const l of added) console.log(`        + ${l.slice(0, 110)}`);
  for (const l of removed) console.log(`        - ${l.slice(0, 110)}`);
}

console.log(`\n=== ${bad === 0 ? "every re-declaration is faithful" : `${bad} re-declaration(s) drifted`} ===`);
process.exit(bad === 0 ? 0 : 1);
