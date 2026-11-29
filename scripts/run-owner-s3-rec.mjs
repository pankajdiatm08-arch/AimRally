#!/usr/bin/env node
/**
 * OWNER SUITE S3 — the recommendation-side cases (55, 56, 57, 66, 67, 68).
 * Reads the S1 evaluation's last run (scripts/run-owner-s1.mjs writes
 * reports/recommendation-eval-owner/results.json; pass --run to re-run it
 * first) and writes reports/owner-suites/S3-campaign-acquisition-138.rec.json.
 *
 *   node scripts/run-owner-s3-rec.mjs [baseUrl] [--run]
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const SUITE = "S3-campaign-acquisition-138";
const EVAL = "reports/recommendation-eval-owner/results.json";
if (process.argv.includes("--run") || !existsSync(EVAL)) {
  const r = spawnSync(process.execPath, ["scripts/run-owner-s1.mjs"], { stdio: "inherit" });
  if (!existsSync(EVAL)) process.exit(r.status ?? 2);
}
const cat = JSON.parse(readFileSync("tests/owner-cases/cases.json", "utf8")).filter((c) => c.suite === SUITE);
const ev = JSON.parse(readFileSync(EVAL, "utf8"));
const v = (id) => ev.cases.find((c) => c.id === id)?.modes?.hyper?.verdict ?? "not run";
const why = (id) => ev.cases.find((c) => c.id === id)?.modes?.hyper?.rationale ?? "not run";
const t = (id) => cat.find((c) => c.id === id)?.title ?? id;
const ok56 = v(7) === "PASS" && v(64) === "PASS";
// 245 built 55, 57 and 66; the S1 evaluation executes them as its cases
// 66–69 (scripts/run-owner-s1.mjs leaves those out of the S1 rows).
const all = (...ids) => (ids.every((id) => v(id) === "PASS") ? "pass" : "fail");
const r55 = all(66), r57 = all(67), r66 = all(68, 69);
const rows = [
  { id: "55", check: "eval:recommendation#66 — dismiss \"SQL Basics\" as 'I already know this' (the product's wording for 'too basic'), re-search \"sql\"",
    statusOff: "n/a", statusOn: r55, result: r55,
    note: `Executed by the S1 evaluation (${ev.generatedAt}): #66 ${v(66)} — ${why(66)}. 245: classes at the level the learner already knows leave the results (unless a level is typed); the next level up rises with "next step after <class>, which you already know"; the subject stays.` },
  { id: "56", check: "eval:recommendation#7 (dismiss the ₹2,499 class as 'Too expensive', re-search \"python interview\") and #64 (an off-focus 'too expensive' dismissal does not push the field down)",
    statusOff: "n/a", statusOn: ok56 ? "pass" : "fail", result: ok56 ? "pass" : "fail",
    note: `Executed by the S1 evaluation (${ev.generatedAt}): #7 ${v(7)}, #64 ${v(64)}. Cheaper same-subject classes rise ("cheaper than a class you marked too expensive"); the subject is not dropped; nothing at or above the dismissed price stays in the top 5.` },
  { id: "57", check: "eval:recommendation#67 — dismiss a class as 'Wrong time', re-search \"python interview\"; the slot it ran in is learned and steps down",
    statusOff: "n/a", statusOn: r57, result: r57,
    note: `Executed by the S1 evaluation (${ev.generatedAt}): #67 ${v(67)} — ${why(67)}. 245: a 'wrong_time' dismissal records the class's day kind and part of day in the learner's own zone (learner_schedule_preferences); classes in that slot step down unless a time is typed, with the reason on the top two only. A typed schedule still wins (eval #11: ${v(11)}).` },
  { id: "66", check: "eval:recommendation#68 (a Hindi-teaching partner, a Hindi pool: +10 and the reason) and #69 (the control: a partner who does not teach in Hindi gets neither)",
    statusOff: "n/a", statusOn: r66, result: r66,
    note: `Executed by the S1 evaluation (${ev.generatedAt}): #68 ${v(68)} — ${why(68)}; #69 ${v(69)} — ${why(69)}. 245: hyper_partner_language_fit reads the pool's language from 235's vocabulary (exactly one language named in its own words) and the partner's own classes; mentor_opportunity_feed_hyper adds the points and says why.` },
  { id: "67", check: "Weekend partner vs weekday-only partner for a weekend pool", statusOff: "n/a", statusOn: "n/a", result: "not-applicable",
    note: "Not applicable today: the product stores no partner availability (days or hours) and pools have no schedule, so there is nothing to fit. Adding it means a partner availability model and a pool's intended time (docs/STATUS.md 'next')." },
  { id: "68", check: "An online pool must not exclude a partner because of location", statusOff: "n/a", statusOn: "n/a", result: "not-applicable",
    note: `Not applicable: every class and pool is online (sessions.mode allows only video/audio/text; eval #13 executes that CHECK: ${v(13)}) and the partner opportunity feed has no location input, so a remote partner cannot be excluded by location.` },
].map((r) => ({ suite: SUITE, title: t(r.id), ...r }));
mkdirSync("reports/owner-suites", { recursive: true });
writeFileSync(`reports/owner-suites/${SUITE}.rec.json`, `${JSON.stringify(rows, null, 2)}\n`);
console.log(`  ${SUITE} (recommendation side): ${rows.map((r) => `${r.id}:${r.result}`).join(" ")}`);
process.exit(rows.some((r) => r.result === "fail") ? 1 : 0);
