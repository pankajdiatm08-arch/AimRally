#!/usr/bin/env node
/**
 * Prove that 150's `recommend_learning_feed` differs from 114's by exactly
 * the two predicates it claims, and nothing else.
 *
 * ⚠️  A RE-DECLARATION IS A TRANSCRIPTION, AND TRANSCRIPTIONS DRIFT. This
 *     function carries the scoring weights, the diversity ordering and a
 *     `count(*) over()` total. A stray character in any of them silently
 *     reorders every recommendation in the product, and no test in this
 *     codebase would notice — the feed has no golden output to compare
 *     against. So the copy gets diffed mechanically rather than by eye.
 *
 * Compares the function bodies line by line, ignoring pure whitespace, and
 * prints every difference. Expected: two added `and ... visibility='public'`
 * lines plus their comments.
 */
import { readFileSync } from "node:fs";

const OLD = "supabase/migrations/114_search_feed_lifecycle_and_notes.sql";
const NEW = "supabase/migrations/150_visibility_in_recommendation_feed.sql";

/** The text between `create or replace function ... recommend_learning_feed` and its `$$;`. */
function body(path) {
  const text = readFileSync(path, "utf8");
  const start = text.indexOf("create or replace function public.recommend_learning_feed");
  if (start === -1) throw new Error(`no declaration in ${path}`);
  const end = text.indexOf("\n$$;", start);
  if (end === -1) throw new Error(`no terminator in ${path}`);
  return text.slice(start, end);
}

const strip = (s) =>
  s.split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("--"));

const before = strip(body(OLD));
const after = strip(body(NEW));

// Longest-common-subsequence diff, so an inserted line does not report every
// following line as changed.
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
  else if (lcs[i + 1][j] >= lcs[i][j + 1]) { removed.push(before[i]); i++; }
  else { added.push(after[j]); j++; }
}
while (i < n) removed.push(before[i++]);
while (j < m) added.push(after[j++]);

console.log(`114: ${n} significant lines`);
console.log(`150: ${m} significant lines`);

console.log(`\nremoved (${removed.length}):`);
for (const l of removed) console.log(`  - ${l.slice(0, 120)}`);
console.log(`\nadded (${added.length}):`);
for (const l of added) console.log(`  + ${l.slice(0, 120)}`);

const expected = added.length === 2
  && added.every((l) => /visibility='public'/.test(l))
  && removed.length === 0;
console.log(`\n${expected ? "PASS — exactly the two predicates, nothing else moved" : "FAIL — the copy is not faithful; inspect every line above"}`);
process.exit(expected ? 0 : 1);
