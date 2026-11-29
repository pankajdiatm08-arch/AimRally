#!/usr/bin/env node
/**
 * Pages must not ignore what they know about the person (outside review,
 * 13 Oct). A BPSC-focused learner was offered "SQL interview practice"; the
 * landing chips offered a switched-off vocational field; a hint named GATE
 * (dormant) and CTET (no track). Each was a literal written for one field.
 *
 * For a BPSC learner and for a signed-out visitor (featured field: exam), this
 * reads every input placeholder, every "For example…" hint and the landing's
 * popular-outcome chips, and FAILS on:
 *   · an off-field example (tech words for an exam learner),
 *   · a switched-off or missing track (vocational, GATE, CTET, gym, dietician),
 *   · a placeholder that does not fit its box at 320, 360 or 390px.
 *
 *   node scripts/probe-field-examples.mjs <base>   (a local mock/pglite server)
 */
import { createRequire } from "node:module";
import { join } from "node:path";

const require = createRequire(join(process.cwd(), "package.json"));
const { chromium } = require("@playwright/test");
const BASE = process.argv[2] ?? "http://localhost:4300";

const health = await (await fetch(`${BASE}/api/health`)).json().catch(() => null);
if (!["pglite", "mock"].includes(health?.data?.driver)) { console.error("refused: local drivers only (it signs in through mock-signin)"); process.exit(2); }

const OFF_FIELD_FOR_EXAM = /\b(SQL|Selenium|system design|full-stack|React|Python|Java(Script)?|test automation)\b/i;
const DORMANT_OR_MISSING = /\b(solar|technician|inverter|fitter|GATE|CTET|gym|dietician)\b/i; // "Fitter" slipped past a case-sensitive first version
const PAGES = {
  // Pages behind a flag that is off answer 404 and are skipped, said so in the output.
  learner: ["/", "/search", "/settings/profile", "/discover", "/circles", "/advisory/new", "/offline-consulting/new", "/notes/new"],
  "signed-out": ["/", "/search", "/discover"],
};

const signIn = async (as) => ((await fetch(`${BASE}/api/dev/mock-signin`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ as }) })).headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
const browser = await chromium.launch();
let bad = 0, seen = 0;
const fail = (msg) => { bad++; console.log(`  FAIL ${msg}`); };

for (const [who, paths] of Object.entries(PAGES)) {
  const cookie = who === "learner" ? await signIn("learner") : "";
  for (const width of [320, 360, 390]) {
    const ctx = await browser.newContext({ viewport: { width, height: 800 }, isMobile: true, hasTouch: true, locale: "en-IN" });
    if (cookie) await ctx.addCookies(cookie.split("; ").map((kv) => { const [n, ...v] = kv.split("="); return { name: n, value: v.join("="), url: BASE }; }));
    const page = await ctx.newPage();
    for (const path of paths) {
      const res = await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded", timeout: 300000 });
      if (!res || res.status() >= 400) { console.log(`  skip ${who} ${path} @${width}: HTTP ${res?.status()}`); continue; }
      await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
      await page.waitForTimeout(800);
      const found = await page.evaluate(() => {
        const out = [];
        const fits = (el) => { const c = document.createElement("canvas").getContext("2d"); const s = getComputedStyle(el); c.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`; return c.measureText(el.placeholder).width <= el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) + 1; };
        for (const el of document.querySelectorAll("input[placeholder], textarea[placeholder]")) {
          if (!el.placeholder || el.offsetParent === null) continue;
          out.push({ kind: "placeholder", text: el.placeholder, fits: el.tagName === "TEXTAREA" ? true : fits(el), id: el.id || el.name || "" });
        }
        for (const el of document.querySelectorAll("main p, main span, main small")) {
          const t = (el.textContent ?? "").trim();
          if (/^For example\b/i.test(t) && el.children.length === 0) out.push({ kind: "hint", text: t, fits: true, id: "" });
        }
        for (const a of document.querySelectorAll('main a[href^="/search?q="]')) out.push({ kind: "chip", text: (a.textContent ?? "").trim(), fits: true, id: a.getAttribute("href") ?? "" });
        return out;
      });
      for (const f of found) {
        seen++;
        const where = `${who} ${path} @${width} ${f.kind}${f.id ? ` #${f.id}` : ""}: "${f.text}"`;
        if (DORMANT_OR_MISSING.test(f.text)) fail(`${where} — names a switched-off or missing track`);
        else if (OFF_FIELD_FOR_EXAM.test(f.text)) fail(`${where} — another field's example for an exam ${who === "learner" ? "learner" : "visitor (featured field: exam)"}`);
        else if (!f.fits) fail(`${where} — does not fit the box`);
      }
    }
    await ctx.close();
  }
}
await browser.close();
console.log(`\n  ${seen} example(s) read · ${bad === 0 ? "every one follows the person's field, names only live tracks and fits" : `${bad} FAILURE(S)`}`);
process.exit(bad === 0 ? 0 : 1);
