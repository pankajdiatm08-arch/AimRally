#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE OWNER'S AI CASES (S3 #73–#87, #128) — FROM EXECUTED TESTS
 * ═══════════════════════════════════════════════════════════════════════
 *  Runs the free-AI layer's tests (fakes, no network; and real Postgres for
 *  the ranking cases), then writes one row per case to
 *  reports/owner-suites/S3-campaign-acquisition-138.ai.json, judged against
 *  the named tests. A case whose tests did not ALL pass is `fail`; a test
 *  that is missing from the run counts as not passed.
 *
 *  Why tests and not a browser probe: these cases are about what the layer
 *  does when a model is wrong, slow, out of quota or unsure — conditions a
 *  live page cannot be made to produce on demand, and which the engine's
 *  fakes produce exactly. The two ranking cases run on real Postgres with
 *  the real ranker (aiUnderstanding241.test.ts).
 *
 *  Usage: node scripts/owner-cases-ai.mjs [baseUrl ignored]
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const SUITE = "S3-campaign-acquisition-138";
const OUT_JSON = "reports/owner-suites/fragments/ai-vitest.json";
const FILES = [
  "src/lib/ai/engine.test.ts",
  "src/lib/ai/privacy.test.ts",
  "src/lib/ai/providers.test.ts",
  "src/lib/db/pglite/aiUnderstanding241.test.ts",
];

mkdirSync("reports/owner-suites/fragments", { recursive: true });
const run = spawnSync(
  "npx",
  ["vitest", "run", ...FILES, "--reporter=default", "--reporter=json", `--outputFile.json=${OUT_JSON}`],
  { stdio: "inherit", shell: true },
);

const report = JSON.parse(readFileSync(OUT_JSON, "utf8"));
const passed = new Set();
for (const f of report.testResults ?? []) {
  for (const a of f.assertionResults ?? []) if (a.status === "passed") passed.add(`${f.name.split(/[\\/]/).slice(-1)[0]}::${a.title}`);
}

const ENGINE = "engine.test.ts";
const PG = "aiUnderstanding241.test.ts";
const PROV = "providers.test.ts";
const NO_CONSENSUS =
  "There is no multi-model consensus by design (the owner asked to take only pr_sentinel's way of reaching free AI; a consensus doubles free-quota use).";

/** [id, title, result-if-all-pass, tests, note] */
const CASES = [
  ["73", "AI re-ranking cannot add an ineligible candidate (mandatory)", "pass",
    [`${PG}::the expansion reaches the ranker, and nothing finished, expired, private or dormant comes back`],
    "An AI-suggested concept (stored by remember_query_expansion) reaches the real ranker on Postgres, and no finished, expired, roster, unlisted or dormant-track item comes back; the positive control is present."],
  ["74", "AI likes a sold-out/private class → still excluded", "pass",
    [`${PG}::no sold-out class comes back through the expansion (244 · S3 #74)`,
     `${PG}::the expansion reaches the ranker, and nothing finished, expired, private or dormant comes back`],
    "Fixed by migration 244 (bug ledger row 35): a suggestion never brings in a sold-out class; private ones were already excluded. What the learner TYPES still finds a full class by its own words."],
  ["77", "Model disagreement → first-party facts decide", "pass",
    [`${ENGINE}::poisoned extra keys are stripped by the schema — from the answer AND from what is cached`,
     `${PG}::the expansion reaches the ranker, and nothing finished, expired, private or dormant comes back`,
     `${PG}::no sold-out class comes back through the expansion (244 · S3 #74)`],
    `Whatever a model says, it can only add concepts or nudge a score; eligibility (seats, privacy, expiry, roster, track) is decided by first-party data in Postgres. ${NO_CONSENSUS}`],
  ["78", "Shared model error not accepted", "pass",
    [`${PG}::no sold-out class comes back through the expansion (244 · S3 #74)`,
     `${PG}::the expansion reaches the ranker, and nothing finished, expired, private or dormant comes back`,
     `${ENGINE}::poisoned extra keys are stripped by the schema — from the answer AND from what is cached`],
    `A wrong suggestion — even one every model made — cannot surface an item the first-party rules exclude. ${NO_CONSENSUS}`],
  ["79", "AI timeout → base ranking without blocking", "pass",
    [`${ENGINE}::a provider that never answers times out at deps.deadlines and the caller gets null`,
     `${ENGINE}::no backoff is slept past the task's deadline`],
    "Search waits at most 4 s for the AI; at the deadline structured() returns null and the caller uses the database-vocabulary path."],
  ["81", "Low AI confidence → fallback or clarification", "pass",
    [`${ENGINE}::confidence below 0.5 is null — and still cached, so the unclear question is not asked again`,
     `${ENGINE}::confidence of exactly 0.5 is an answer`],
    "An answer below confidence 0.5 is treated as no answer (null) and the deterministic path is used."],
  ["128", "AI provider quota exhausted → fallback", "pass",
    [`${ENGINE}::Gemini's per-day free-tier 429 opens the quota circuit for at least an hour, then it closes`,
     `${ENGINE}::a per-minute quota error with a long hint opens for the hint, never less than a minute`,
     `${PROV}::the per-day free-tier body is a hard quota`,
     `${ENGINE}::a spent budget is null, recorded, and sends nothing`],
    "A hard-quota answer opens that provider's breaker (pr_sentinel's classifier, ported); the chain moves on, and with every provider out the caller gets null and the database vocabulary decides."],
  ["83", "Current syllabus from an authoritative source", "updated",
    [`${ENGINE}::flag off: null with ZERO store calls and zero requests`],
    "UPDATED (owner allowed): no external facts are ingested and the AI's output is never displayed as a fact — it only adds search concepts or nudges a demand score. A syllabus, date or price shown on a class is the partner's own first-party data. Checked: the layer's only callers (src/lib/recommendations/expandQuery.ts, src/lib/demandSignals/aiAssist.ts) render no AI text; demand-signal reasons from AI are labelled 'AI:'."],
  ["85", "Conflicting sources → authoritative/fresher preferred", "updated",
    [`${ENGINE}::flag off: null with ZERO store calls and zero requests`],
    "UPDATED: there is one source of truth for every displayed fact — the first-party record — so sources cannot conflict on screen. AI output never overrides a stored fact (see #77/#78)."],
  ["86", "Stale source outranked by fresh authoritative one", "updated",
    [`${PG}::a stale hit is taken back, low-confidence answers are kept, and fallbacks are counted by reason`],
    "UPDATED: no external facts are ingested. The only stored AI material — cached answers — expires (max age) and a stale cache hit is taken back and asked again (tested on Postgres)."],
  ["87", "No trustworthy source → uncertainty labelled", "updated",
    [`${ENGINE}::confidence below 0.5 is null — and still cached, so the unclear question is not asked again`],
    "UPDATED: an unsure AI answer is discarded rather than shown; the demand board labels an undetected language 'Language uncertain' and AI-derived reasons 'AI:'. No fact is ever asserted from an untrustworthy source."],
];

const rows = CASES.map(([id, title, ifPass, tests, note]) => {
  const missing = tests.filter((t) => !passed.has(t));
  const ok = missing.length === 0;
  const verdict = ok ? "PASS" : "FAIL";
  return {
    suite: SUITE,
    id,
    title,
    check: tests.map((t) => `vitest:${t}`).join(" ; "),
    // Unit and PGlite tests read no server flag: OFF and ON are the same run.
    statusOff: verdict,
    statusOn: verdict,
    result: ok ? ifPass : "fail",
    note: ok ? note : `Not passed in this run: ${missing.join(" | ")}. ${note}`,
  };
});

writeFileSync(`reports/owner-suites/${SUITE}.ai.json`, JSON.stringify(rows, null, 2));
const n = (r) => rows.filter((x) => x.result === r).length;
console.log(`\n  ${rows.length} AI case rows → reports/owner-suites/${SUITE}.ai.json · pass ${n("pass")} · updated ${n("updated")} · fail ${n("fail")}`);
process.exit(run.status === 0 && n("fail") === 0 ? 0 : 1);
