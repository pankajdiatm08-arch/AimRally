#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  PERSONALIZED SEARCH AND DISCOVER — THE REAL SCREENS, OFF AND ON
 * ═══════════════════════════════════════════════════════════════════════
 *  The recommendation eval scores ranking against gold labels and renders an
 *  internal report. This photographs the PRODUCT: /discover and /search as
 *  five demo personas, first exactly as shipped (personalization OFF), then
 *  with the cohort the owner chose switched on — personal ranking, strict
 *  field and behaviour signals ON, intent tone OFF — and each persona's own
 *  choice ON. Same queries, same widths, side by side by file name.
 *
 *  It also records the top results of each screen, and whether an EXACT
 *  class title is found in each state (the owner's case D18).
 *
 *  Flags go through the audited admin API and are restored exactly (rollout
 *  and audiences); every persona's own choice is put back as it was.
 *  Local drivers only.
 *
 *  Output: screenshots/new-features/personalization-real-ui/
 *          NN-<persona>-<screen>-<off|on>-w<width>.png + summary.json
 *  Usage:  node scripts/shoot-personalization-real-ui.mjs [baseUrl]
 */
import { chromium } from "playwright";
import { mkdirSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { flagSwitch } from "./lib/flag-switch.mjs";

const BASE = (process.argv.find((a) => a.startsWith("http")) ?? "http://127.0.0.1:3200").replace(/\/$/, "");
const OUT = join("screenshots", "new-features", "personalization-real-ui");
const PERSONAS = ["rahul", "raj", "gita", "learner", "learner2"];
const EXACT = "BPSC Mains answer structure — free walkthrough";
const SCREENS = [
  { slug: "discover", path: "/discover", widths: [390, 1280] },
  { slug: "search-sql", path: "/search?q=sql", widths: [1280] },
  { slug: "search-bpsc", path: "/search?q=bpsc", widths: [1280] },
  { slug: "search-interview-practice", path: "/search?q=interview%20practice", widths: [1280] },
  { slug: "search-exact-title", path: `/search?q=${encodeURIComponent(EXACT)}`, widths: [1280] },
];
const COHORT_ON = ["enableHyperPersonalRecommendations", "enableStrictDomainRecommendations", "enableRecommendationBehaviorSignals"];

mkdirSync(OUT, { recursive: true });
for (const f of readdirSync(OUT)) if (f.endsWith(".png")) unlinkSync(join(OUT, f));

async function cookieFor(as) {
  const r = await fetch(`${BASE}/api/dev/mock-signin`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ as }) });
  if (!r.ok) throw new Error(`mock-signin ${as}: ${r.status}`);
  return (r.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
}
const api = async (method, path, cookie, body) => {
  const r = await fetch(BASE + path, { method, headers: { "content-type": "application/json", cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  return r.json().catch(() => ({}));
};
const choiceOf = async (cookie) => (await api("GET", "/api/recommendations/personalization", cookie))?.data?.personalized ?? null;
const setChoice = async (cookie, value) => {
  const j = await api("POST", "/api/recommendations/personalization", cookie, { personalized: value });
  if (j.ok !== true) throw new Error(`could not set the learner choice: ${JSON.stringify(j.error ?? j).slice(0, 160)}`);
};

const browser = await chromium.launch();
const summary = [];
let n = 0;

async function shootAll(state, cookies) {
  for (const persona of PERSONAS) {
    for (const screen of SCREENS) {
      for (const width of screen.widths) {
        const ctx = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 } });
        await ctx.addCookies(cookies[persona].split("; ").filter(Boolean).map((kv) => {
          const i = kv.indexOf("=");
          return { name: kv.slice(0, i), value: kv.slice(i + 1), url: BASE };
        }));
        const page = await ctx.newPage();
        const errors = [];
        page.on("pageerror", (e) => errors.push(String(e.message ?? e).split("\n")[0].slice(0, 140)));
        const res = await page.goto(BASE + screen.path, { waitUntil: "domcontentloaded", timeout: 180_000 });
        await page.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => {});
        await page.locator("main").first().waitFor({ timeout: 30_000 }).catch(() => {});
        await page.waitForTimeout(800);
        const top = await page.$$eval("main a[href^='/sessions/'], main a[href^='/campaigns/'], main a[href^='/mentors/']",
          (as) => [...new Set(as.map((a) => a.getAttribute("href")))].slice(0, 8));
        const exactFound = screen.slug === "search-exact-title"
          ? top.includes("/sessions/11111111-1111-4111-8111-000000000001") : undefined;
        n++;
        const file = `${String(n).padStart(3, "0")}-${persona}-${screen.slug}-${state}-w${width}.png`;
        await page.screenshot({ path: join(OUT, file), fullPage: true }).catch(() => {});
        summary.push({ persona, screen: screen.slug, state, width, status: res?.status() ?? 0, top, exactFound, errors, file });
        console.log(`  ${state.padEnd(3)} ${persona.padEnd(9)} ${screen.slug.padEnd(26)} w${String(width).padEnd(5)} HTTP ${res?.status()}  ${top.length} results${exactFound === undefined ? "" : `  exact title ${exactFound ? "FOUND" : "missing"}`}${errors.length ? `  page error: ${errors[0]}` : ""}`);
        await ctx.close();
      }
    }
  }
}

const cookies = {};
for (const p of PERSONAS) cookies[p] = await cookieFor(p);
const original = {};
for (const p of PERSONAS) original[p] = await choiceOf(cookies[p]);

const sw = flagSwitch(BASE, cookieFor, "personalization real-UI shots");
try {
  console.log(`\n  OFF — as shipped\n`);
  await shootAll("off", cookies);

  for (const key of COHORT_ON) await sw.set(key, true);
  for (const p of PERSONAS) await setChoice(cookies[p], true);
  await new Promise((r) => setTimeout(r, 6_000)); // the 5s config cache
  console.log(`\n  ON — ${COHORT_ON.join(", ")} + each learner's own choice ON (intent tone stays OFF)\n`);
  await shootAll("on", cookies);
} finally {
  for (const p of PERSONAS) await setChoice(cookies[p], original[p]).catch((e) => console.log(`  !! ${p}: ${e.message}`));
  const restored = await sw.restore().catch((e) => { console.log(`  !! flag restore failed: ${e.message}`); return []; });
  console.log(`\n  restored: ${restored.join(", ")}; each persona's own choice put back`);
  await browser.close();
}

// Pair OFF and ON per screen: what moved.
const pairs = [];
for (const s of summary.filter((x) => x.state === "off")) {
  const on = summary.find((x) => x.state === "on" && x.persona === s.persona && x.screen === s.screen && x.width === s.width);
  if (on) pairs.push({ persona: s.persona, screen: s.screen, width: s.width, off: s.top, on: on.top, same: JSON.stringify(s.top) === JSON.stringify(on.top), exactOff: s.exactFound, exactOn: on.exactFound });
}
writeFileSync(join(OUT, "summary.json"), JSON.stringify({ base: BASE, cohortOn: COHORT_ON, shots: summary, pairs }, null, 2));
const errorShots = summary.filter((s) => s.errors.length || s.status >= 500).length;
console.log(`\n  ${summary.length} screenshots · ${pairs.filter((p) => !p.same).length} of ${pairs.length} screens changed with personalization ON · ${errorShots} with a page error or 5xx`);
const exact = pairs.filter((p) => p.screen === "search-exact-title");
console.log(`  exact title found — OFF: ${exact.filter((p) => p.exactOff).length}/${exact.length} · ON: ${exact.filter((p) => p.exactOn).length}/${exact.length}`);
console.log(`  → ${OUT}\n`);
