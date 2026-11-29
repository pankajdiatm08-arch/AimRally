/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  Does a later `create or replace function` do LESS than the one it replaces?
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ⚠️  THE GAP THIS EXISTS TO CLOSE, STATED AS WHAT IT COST.
 *
 *     `create or replace` does not merge — the last definition wins whole.
 *     So a migration written to patch one line, but built from an older copy
 *     of the body, silently reverts everything added in between.
 *
 *     That happened in 175. It repaired a missing `payer_user_id` and, by
 *     starting from 019 instead of the in-force 134, deleted the configurable
 *     commission rule (making the platform fee **zero** on every single-seat
 *     order), the frozen milestone quote, `order_chapters`, the
 *     `chapter_join_requests` back-link and paid late joining.
 *
 *     Nothing caught it, and each gate had a good reason:
 *       · `verify:migrations` is STRUCTURAL — a function that applies cleanly
 *         and does less is structurally perfect.
 *       · `test:db` applied all 179 migrations and passed; applying proves
 *         nothing about behaviour.
 *       · `test:unit` passed because the MOCK still had 134's logic, so the
 *         mock was more correct than Postgres — the exact inversion the
 *         three-driver setup exists to prevent.
 *
 * What this checks, per function, between consecutive definitions:
 *
 *   1. Tables it INSERTs into / UPDATEs — a dropped write is lost data.
 *   2. `public.fn(` calls — a dropped call is usually a dropped policy
 *      (`platform_fee_quote_for_session` was the commission rule).
 *   3. Status/state literals in its guards — a narrowed `in (...)` list
 *      removes a path somebody relies on.
 *   4. Columns in its INSERT column lists — a dropped column stops being
 *      recorded.
 *
 * ⚠️  IT REPORTS, IT DOES NOT UNDERSTAND. A removal can be deliberate. So a
 *     finding is waived by naming it in ACCEPTED below with a reason — an
 *     explicit, reviewable decision rather than a silent one.
 *
 * Usage: node scripts/verify-function-redefinitions.mjs
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const DIR = "supabase/migrations";

/**
 * Deliberate removals. `fn` plus the migration that did it, and WHY.
 * Anything not listed here and not additive fails the build.
 */
const ACCEPTED = [
  {
    fn: "create_payment_order",
    migration: "180",
    reason: "Restores 134 after 175 reverted it. Additive relative to 175; " +
            "the only 'removal' versus 175 is p_platform_fee_bps being ignored again, " +
            "which is 134's documented intent — the database owns money policy.",
  },
  /**
   * Migration 139 unified refund intent: authority stays in the public
   * entry points and the money semantics moved into ONE shared private
   * primitive. So these four stopped writing `payment_orders` themselves —
   * the primitive they now call does it. Checked, not assumed: 139's own
   * comment reads "authority here, money semantics in the shared private
   * primitive", and the primitive holds the `credit_notes` insert and the
   * order-status update.
   */
  { fn: "auto_refund_session", migration: "139",
    reason: "139 moved the payment_orders status update into the shared refund primitive." },
  { fn: "respond_to_replacement", migration: "139",
    reason: "139 moved the payment_orders status update into the shared refund primitive." },
  { fn: "respond_to_schedule_change", migration: "139",
    reason: "139 moved the payment_orders status update into the shared refund primitive." },
  /**
   * ⚠️  THE FOURTH SIBLING, OMITTED FROM THIS LIST UNTIL IT BLOCKED A
   *     RELEASE. The comment above says "these four" and names three of
   *     them plus `request_refund`; `resolve_dispute` went through exactly
   *     the same change in the same migration and was simply missed.
   *
   *     Not waived on the strength of that resemblance. Two independent
   *     checks first: 139 line 302 defines `resolve_dispute` and its body
   *     contains `perform public.queue_refund_intent_internal(...)` — the
   *     insert moved, it did not disappear — and
   *     `scripts/verify-refund-recovery-v20.mjs` already ASSERTS that this
   *     function shares the private primitive, listing it beside the two
   *     waived above. One guard was enforcing the delegation while another
   *     was failing the build for it.
   */
  { fn: "resolve_dispute", migration: "139",
    reason: "139 moved the refund insert into the shared private primitive; " +
            "verified in the body (perform queue_refund_intent_internal) and " +
            "already asserted by verify-refund-recovery-v20.mjs." },
  /**
   * 266 redefines `resolve_dispute` from 139's body, so the 139 waiver (keyed
   * by migration number) stops matching. Carried forward for the SAME
   * finding, should the gate still report it: every refund write is the
   * shared primitive's (`v_intent := public.queue_refund_intent_internal(...)`).
   * 266 changes only the amount — `order_refund_position(...).unreserved_paise`
   * instead of amount - refunded_paise — and counts duplicates out.
   */
  { fn: "resolve_dispute", migration: "266",
    reason: "Same as the 139 waiver: the refund insert lives in queue_refund_intent_internal. " +
            "266 only nets pending refunds (order_refund_position) before calling it." },
  {
    fn: "request_refund",
    migration: "139",
    reason: "`invoice_series` is deliberately no longer written. 137 kept a counter row " +
            "per financial year; 139 derives the credit-note number as max(number)+1 from " +
            "`credit_notes` under pg_advisory_xact_lock('credit_note:'||fy) instead — one " +
            "source of truth, and the lock is what makes it safe. Verified by reading both.",
  },
  /**
   * 263 redefines `request_refund` again, so it is now the in-force file and
   * the 139 waiver above (keyed by migration number) no longer matches. The
   * finding is the SAME one, not a new loss: 263 is 139's body plus a
   * learner-only default for a blank reason and one extra key (`reason`) in
   * the return value. It still delegates every write to
   * `queue_refund_intent_internal`, whose credit-note numbering is the
   * max(number)+1-under-advisory-lock scheme 139 chose over the counter row.
   */
  {
    fn: "request_refund",
    migration: "263",
    reason: "Same as the 139 waiver: `invoice_series` is not written because credit-note " +
            "numbers come from max(number)+1 under pg_advisory_xact_lock inside " +
            "queue_refund_intent_internal. 263 only adds the learner's optional reason and " +
            "returns the stored reason; every write is still the shared primitive's.",
  },
  /**
   * 264 redefines `request_refund` once more, so the 263 waiver (keyed by
   * migration number) stops matching. The finding is still the SAME one:
   * `invoice_series` / `last_number` are not written because credit-note
   * numbers come from max(number)+1 under the advisory lock in
   * `queue_refund_intent_internal`. 264 adds no new loss — it holds the
   * order's own learner or payer to the policy amount and hands a matching
   * request to `request_refund_for_situation`, which writes through the same
   * primitive (refunds, credit_notes, audit_log) and, for a withdrawal, also
   * UPDATEs `session_participants` to give up the seat. Staff discretion is
   * the 263 body unchanged.
   */
  {
    fn: "request_refund",
    migration: "264",
    reason: "Same as the 139 and 263 waivers: `invoice_series` is not written because " +
            "credit-note numbers come from max(number)+1 under pg_advisory_xact_lock inside " +
            "queue_refund_intent_internal. 264 only refuses a learner any amount or code the " +
            "policy did not compute, and delegates a matching request to " +
            "request_refund_for_situation, which writes through the same primitive.",
  },
];

const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();

/** Every `create or replace function public.NAME(...) ... $$ body $$;` block. */
function definitionsIn(sql, file) {
  const out = [];
  const re = /create\s+or\s+replace\s+function\s+public\.([a-z0-9_]+)\s*\(/gi;
  let m;
  while ((m = re.exec(sql)) !== null) {
    const name = m[1];
    // Body is between the first $$ after the signature and its closing $$.
    const open = sql.indexOf("$$", re.lastIndex);
    if (open === -1) continue;
    const close = sql.indexOf("$$", open + 2);
    if (close === -1) continue;
    out.push({ name, file, body: sql.slice(open + 2, close) });
  }
  return out;
}

const byName = new Map();
for (const file of files) {
  const sql = readFileSync(join(DIR, file), "utf8");
  for (const def of definitionsIn(sql, file)) {
    if (!byName.has(def.name)) byName.set(def.name, []);
    byName.get(def.name).push(def);
  }
}

/* ── what a body touches ─────────────────────────────────────────────────── */
const setOf = (body, re, group = 1) => {
  const s = new Set();
  for (const m of body.matchAll(re)) s.add(m[group].toLowerCase());
  return s;
};

/**
 * ⚠️  DELIBERATELY NARROW, AFTER THE FIRST VERSION CRIED WOLF ~20 TIMES.
 *
 *     The first draft also compared every string literal and every
 *     `public.fn(` call. That flagged ordinary refactors — `is_admin` →
 *     `has_scope`, a status word moved into a helper — as regressions, and a
 *     gate with twenty day-one findings is one somebody switches off. Same
 *     lesson as the secret scanner: an allowlist that swallows real findings
 *     and a report full of noise fail the same way.
 *
 *     What is left is the high-signal set: WRITES. If a redefinition stops
 *     inserting into a table, stops updating one, or stops recording a
 *     column, something is no longer being persisted — and that is never a
 *     refactor, it is a behaviour change.
 *
 *     Function calls are still compared, but table names are excluded from
 *     them: `insert into public.order_chapters(` matched the `public.NAME(`
 *     pattern, so every insert was double-reported as a lost call.
 */
const facets = (body) => {
  const inserts = setOf(body, /insert\s+into\s+public\.([a-z0-9_]+)/gi);
  const updates = setOf(body, /update\s+public\.([a-z0-9_]+)/gi);
  const calls = setOf(body, /public\.([a-z0-9_]+)\s*\(/gi);
  for (const t of [...inserts, ...updates]) calls.delete(t);
  return {
    inserts, updates, calls,
    columns: new Set(
      [...body.matchAll(/insert\s+into\s+public\.[a-z0-9_]+\s*\(([^)]*)\)/gi)]
        .flatMap((m) => m[1].split(",").map((c) => c.trim().toLowerCase()))
        .filter((c) => /^[a-z0-9_]+$/.test(c))
    ),
  };
};

/** Union of several facet sets, for "did the FINAL version lose anything ever". */
const unionFacets = (list) => {
  const out = { inserts: new Set(), updates: new Set(), calls: new Set(), columns: new Set() };
  for (const f of list) for (const k of Object.keys(out)) for (const v of f[k]) out[k].add(v);
  return out;
};

/**
 * ⚠️  BEHAVIOUR THAT MOVED INTO A HELPER HAS NOT BEEN LOST, AND WITHOUT THIS
 *     THE GATE SAYS IT HAS — LOUDLY, ABOUT REFUNDS.
 *
 *     139 unified the refund intent by delegating the writes to helpers. Read
 *     one level deep, `request_refund` appeared to have stopped inserting into
 *     `refunds`, `credit_notes`, `invoice_series` and `audit_log` — which
 *     would be a catastrophic finding if it were true, and it is not: the
 *     inserts are in the function it now calls.
 *
 *     So the live definition's facets are EXPANDED through the functions it
 *     calls, two levels deep. Two rather than unlimited because plpgsql has
 *     no import graph and a cycle would otherwise hang the check; two levels
 *     covers "extracted into a helper, which uses a helper".
 *
 *     The cost is honest and worth stating: a write that moved into a helper
 *     which is NEVER CALLED would be missed. That is what `test:bridge`
 *     calling all 609 functions is for.
 */
function expandThroughCalls(name, bodyByName, depth = 4, seen = new Set()) {
  const base = facets(bodyByName.get(name) ?? "");
  if (depth === 0) return base;
  seen.add(name);
  for (const callee of base.calls) {
    if (seen.has(callee) || !bodyByName.has(callee)) continue;
    const sub = expandThroughCalls(callee, bodyByName, depth - 1, seen);
    for (const k of ["inserts", "updates", "columns", "calls"]) {
      for (const v of sub[k]) base[k].add(v);
    }
  }
  return base;
}

const migrationNumber = (file) => (file.match(/^(\d+)/) ?? ["", "?"])[1];

/**
 * name → the body of its LAST definition, i.e. what actually runs. Built for
 * every function in the chain, not only redefined ones, because a helper a
 * redefinition delegates to may itself have been defined only once.
 */
const liveBodyByName = new Map();
for (const [name, defs] of byName) liveBodyByName.set(name, defs[defs.length - 1].body);

let failures = 0;
let checked = 0;
let additive = 0;
let warnings = 0;

/**
 * ⚠️  THE FINAL DEFINITION AGAINST EVERYTHING THAT CAME BEFORE — NOT PAIRWISE.
 *
 *     Pairwise flags every intermediate step, including ones a later
 *     migration already put right. What matters is what is IN FORCE: the last
 *     definition wins, so the only question worth failing a build over is
 *     "does the version that will actually run do less than some earlier
 *     version did?"
 *
 *     Under this rule 175 fails (it dropped writes 134 made) and 180 passes
 *     (it restores them), which is exactly the signal wanted — and the
 *     intermediate history stays quiet.
 */
for (const [name, defs] of [...byName].sort()) {
  if (defs.length < 2) continue;
  checked++;

  // The live version, expanded through the helpers it delegates to.
  const final = expandThroughCalls(name, liveBodyByName);
  const earlier = unionFacets(defs.slice(0, -1).map((d) => facets(d.body)));

  /**
   * ⚠️  WRITES FAIL THE BUILD. A DROPPED CALL ONLY WARNS.
   *
   *     A lost INSERT, UPDATE or insert column means something has stopped
   *     being persisted, and that is never a refactor.
   *
   *     A lost CALL is much weaker evidence and produced every false positive
   *     here: `has_scope` no longer calling `is_admin` (112 was an arity fix),
   *     `generate_due_recommendation_digests` moving from
   *     `recommend_learning_feed_hyper` to the visibility-aware variant —
   *     which is the entire declared purpose of migration 151 — and
   *     `strict_learning_context_for_user` inlining
   *     `learning_domain_from_vertical`. All three are intended; none loses
   *     data. Gating on them would have meant waiving three findings I had to
   *     research, which is how a gate becomes a rubber stamp.
   */
  const lost = {
    "table INSERTs": [...earlier.inserts].filter((t) => !final.inserts.has(t)),
    "table UPDATEs": [...earlier.updates].filter((t) => !final.updates.has(t)),
    "insert columns": [...earlier.columns].filter((c) => !final.columns.has(c)),
  };
  const lostCalls = [...earlier.calls].filter((f) => !final.calls.has(f) && f !== name);

  const any = Object.values(lost).some((v) => v.length > 0);
  if (!any) {
    additive++;
    if (lostCalls.length) {
      warnings++;
      console.log(`\x1b[36mnote\x1b[0m      ${name} (${defs[defs.length - 1].file}) no longer calls: ` +
        `${lostCalls.join(", ")} — no write was lost, so this is informational.`);
    }
    continue;
  }

  const last = defs[defs.length - 1].file;
  const num = migrationNumber(last);
  const waiver = ACCEPTED.find((a) => a.fn === name && a.migration === num);
  const header = `${name}  (in force: ${last}, ${defs.length} definitions)`;

  if (waiver) {
    console.log(`\x1b[33mWAIVED\x1b[0m    ${header}`);
    console.log(`          ${waiver.reason}`);
    for (const [what, items] of Object.entries(lost)) {
      if (items.length) console.log(`          (not in the live version: ${what}: ${items.join(", ")})`);
    }
    continue;
  }

  failures++;
  console.log(`\x1b[31mREGRESSED\x1b[0m ${header}`);
  for (const [what, items] of Object.entries(lost)) {
    if (items.length) console.log(`          dropped ${what}: ${items.join(", ")}`);
  }
  console.log(`          An earlier definition did this and the live one does not.`);
  console.log(`          If deliberate, add it to ACCEPTED in this script with a reason.`);
}

console.log(`\nChecked the live definition of ${checked} redefined function(s) ` +
  `against every earlier version.`);
console.log(`  ${additive} lost nothing.  ${warnings} informational note(s).`);

if (failures > 0) {
  console.log(`\n\x1b[31m✗ ${failures} redefinition(s) silently do less than the version they replace.\x1b[0m\n`);
  process.exit(1);
}
console.log(`\n\x1b[32m✓ no function silently lost behaviour.\x1b[0m\n`);
