#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  NEW-FEATURE FLAGS IN COMBINATION — PAIRWISE, EVERY PAIR IN BOTH STATES
 * ═══════════════════════════════════════════════════════════════════════
 *  The owner asked for each test under its related flags ON and OFF in
 *  combination. Exhaustively, k flags is 2^k runs; for the new-feature
 *  flags that is hundreds. A PAIRWISE covering array puts every PAIR of
 *  flags in all four of its states (on/on, on/off, off/on, off/off) in at
 *  least one row — the interactions behind almost every flag bug — in a
 *  handful of rows. Rows are generated greedily and printed, so the
 *  coverage claim can be checked.
 *
 *  Per row, with exactly that combination switched on (master + audiences,
 *  through the audited admin API):
 *    · every key page answers without a 5xx or an error page, for a learner,
 *      a partner, an admin and a stranger;
 *    · the Search/Discover golden: IDENTICAL whenever no ranking flag is on
 *      in that row (the owner's "must not change existing behaviour" rule);
 *      when a ranking flag is on, differences are recorded, not failed —
 *      changing the ranking is what those flags are for.
 *  Every flag is restored exactly at the end, also on Ctrl-C.
 *
 *  Usage: node scripts/run-pairwise-flags.mjs [baseUrl]   (local drivers)
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { flagSwitch } from "./lib/flag-switch.mjs";
import { cookieHeader } from "./lib/session.mjs";

const BASE = (process.argv.find((a) => a.startsWith("http")) ?? "http://127.0.0.1:3200").replace(/\/$/, "");
const RANKING = ["enableHyperPersonalRecommendations", "enableStrictDomainRecommendations", "enableRecommendationBehaviorSignals", "enableRecommendationIntentTone"];
const OTHERS = ["enableInAppCalls", "enablePromoteChannels", "enableMobileBottomNav", "enablePromoteChannelConnections", "enableCampaignDemandSignals"];
const OUT = join("reports", "pairwise-flags");
mkdirSync(OUT, { recursive: true });

// Only flags that exist on this server (the agents' flags may not have landed).
const admin = await cookieHeader(BASE, "admin");
const listed = await fetch(`${BASE}/api/admin/flags`, { headers: { cookie: admin } }).then((r) => r.json()).catch(() => ({}));
const known = new Set((listed?.data?.flags ?? []).map((f) => f.key));
const FLAGS = [...RANKING, ...OTHERS].filter((k) => known.has(k));
const missing = [...RANKING, ...OTHERS].filter((k) => !known.has(k));

/** Greedy pairwise covering array over binary factors. */
function pairwise(n) {
  const uncovered = new Set();
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) for (const a of [0, 1]) for (const b of [0, 1]) uncovered.add(`${i}:${a}|${j}:${b}`);
  const rows = [Array(n).fill(0), Array(n).fill(1)]; // all off and all on, always
  const cover = (row) => { for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) uncovered.delete(`${i}:${row[i]}|${j}:${row[j]}`); };
  rows.forEach(cover);
  while (uncovered.size) {
    let best = null, bestGain = -1;
    for (let t = 0; t < 200; t++) {
      const cand = Array.from({ length: n }, () => (Math.random() < 0.5 ? 0 : 1));
      // seed one uncovered pair so every candidate makes progress
      const [pair] = uncovered; const [[i, a], [j, b]] = pair.split("|").map((x) => x.split(":").map(Number));
      cand[i] = a; cand[j] = b;
      let gain = 0;
      for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) if (uncovered.has(`${p}:${cand[p]}|${q}:${cand[q]}`)) gain++;
      if (gain > bestGain) { best = cand; bestGain = gain; }
    }
    rows.push(best); cover(best);
  }
  return rows;
}

const rows = pairwise(FLAGS.length);
console.log(`\n  pairwise over ${FLAGS.length} flags: ${rows.length} rows (exhaustive would be ${2 ** FLAGS.length})`);
if (missing.length) console.log(`  not on this server (skipped): ${missing.join(", ")}`);

const PAGES = [["learner", "/"], ["learner", "/discover"], ["learner", "/search?q=bpsc"], ["learner", "/sessions/11111111-1111-4111-8111-000000000009"],
  ["learner", "/campaigns/22222222-2222-4222-8222-000000000002"], ["dual", "/mentor/demand"], ["dual", "/campaigns/22222222-2222-4222-8222-000000000002"],
  ["admin", "/admin"], [null, "/"], [null, "/discover"], [null, "/sessions/11111111-1111-4111-8111-000000000009"]];

const sw = flagSwitch(BASE, async () => admin, "pairwise flags");
const results = [];
process.on("SIGINT", async () => { await sw.restore().catch(() => {}); process.exit(130); });
try {
  for (const [r, row] of rows.entries()) {
    for (const [i, key] of FLAGS.entries()) await sw.set(key, row[i] === 1);
    await new Promise((res) => setTimeout(res, 6_000)); // the 5s config cache
    const on = FLAGS.filter((_, i) => row[i] === 1);
    const pageFailures = [];
    for (const [persona, path] of PAGES) {
      const cookie = persona ? await cookieHeader(BASE, persona) : "";
      const res = await fetch(BASE + path, { headers: cookie ? { cookie } : {} }).catch(() => null);
      const body = res ? await res.text() : "";
      if (!res || res.status >= 500 || /Application error|Internal Server Error/.test(body)) pageFailures.push(`${persona ?? "anon"} ${path} → ${res?.status ?? "no response"}`);
    }
    const rankingOn = on.some((k) => RANKING.includes(k));
    const golden = spawnSync(process.execPath, ["scripts/probe-search-discover-golden.mjs", BASE, "--golden", "tests/golden/search-discover.json"],
      { encoding: "utf8", env: { ...process.env, GOLDEN_SWITCHED_ON: FLAGS.join(",") } });
    const summary = (golden.stdout.match(/(\d+) identical, (\d+) time-window flip\(s\), (\d+) different/) ?? []);
    const different = Number(summary[3] ?? NaN);
    const goldenOk = rankingOn ? true : different === 0;
    const pass = pageFailures.length === 0 && goldenOk;
    results.push({ row: r + 1, on, pageFailures, golden: summary[0] ?? "golden did not report", rankingOn, pass });
    console.log(`  ${pass ? "PASS" : "FAIL"}  row ${String(r + 1).padStart(2)}  ON: ${on.join(", ") || "(none)"}\n        pages ${pageFailures.length ? pageFailures.join("; ") : "all render"} · golden ${summary[0] ?? "?"}${rankingOn ? " (ranking flag on — differences allowed)" : ""}`);
  }
} finally {
  const restored = await sw.restore().catch((e) => { console.log(`  !! restore failed: ${e.message}`); return []; });
  console.log(`\n  restored: ${restored.join(", ")}`);
}
writeFileSync(join(OUT, "results.json"), JSON.stringify({ base: BASE, flags: FLAGS, missing, rows: results }, null, 2));
const failed = results.filter((r) => !r.pass).length;
console.log(`\n  ${results.length - failed} / ${results.length} combinations passed → ${OUT}/results.json\n`);
process.exit(failed ? 1 : 0);
