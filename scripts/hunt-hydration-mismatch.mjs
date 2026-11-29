#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  PIN THE HYDRATION MISMATCH
 * ═══════════════════════════════════════════════════════════════════════
 *  Reported by an independent review: a React hydration warning fired once
 *  on the anonymous homepage and did not reproduce across four reloads.
 *  Intermittent is the important word — it points at something that differs
 *  between the server render and the client render only SOMETIMES, which is
 *  the signature of time, randomness, or a `typeof window` branch.
 *
 *  ⚠️  CAPTURE THE WHOLE MESSAGE. React's warning carries a diff naming the
 *      offending attribute and a component stack, and Playwright's
 *      `msg.text()` truncates the interesting part. Each argument has to be
 *      pulled out via `jsonValue()` or the useful half is lost — which is
 *      exactly why the first report could not name a component.
 *
 *  Loads the page many times, cold context each time, and prints every
 *  warning in full the moment one appears.
 */
import { chromium } from "playwright";

const BASE = process.argv[2] ?? "http://127.0.0.1:3100";
const RUNS = Number(process.argv[3] ?? 20);
const PATHS = ["/", "/discover", "/login"];

const browser = await chromium.launch({ channel: "chrome", headless: true });

const findings = [];
let loads = 0;

for (const path of PATHS) {
  for (let i = 0; i < RUNS; i++) {
    // A fresh context every time: a warmed client cache can hide a mismatch
    // that only happens on a genuinely first paint.
    const ctx = await browser.newContext();
    const page = await ctx.newPage();

    const messages = [];
    page.on("console", async (msg) => {
      if (!["error", "warning"].includes(msg.type())) return;
      // Full text, argument by argument — `msg.text()` alone truncates.
      const parts = [];
      for (const arg of msg.args()) {
        try { parts.push(String(await arg.jsonValue())); } catch { parts.push(msg.text()); }
      }
      const full = parts.join("\n") || msg.text();
      if (/hydrat|did not match|didn't match/i.test(full)) {
        messages.push(full);
      }
    });
    page.on("pageerror", (e) => {
      if (/hydrat/i.test(e.message)) messages.push(`pageerror: ${e.message}\n${e.stack ?? ""}`);
    });

    await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded" }).catch(() => {});
    // Hydration happens after the document is parsed; give React time to run
    // and to complain.
    await page.waitForTimeout(2500);
    loads++;

    if (messages.length) {
      findings.push({ path, run: i + 1, messages });
      console.log(`\n${"█".repeat(70)}`);
      console.log(`CAUGHT on ${path}, load ${i + 1} of ${RUNS}`);
      console.log("█".repeat(70));
      for (const m of messages) console.log(m);
    }

    await ctx.close();
  }
  process.stdout.write(`  ${path}: ${RUNS} loads done\n`);
}

await browser.close();

console.log(`\n${"─".repeat(70)}`);
console.log(`${loads} page loads · ${findings.length} with a hydration warning`);
if (findings.length === 0) {
  console.log("nothing reproduced — see the note in this file before concluding it is gone");
} else {
  const byPath = findings.reduce((a, f) => ({ ...a, [f.path]: (a[f.path] ?? 0) + 1 }), {});
  console.log(`by page: ${Object.entries(byPath).map(([p, n]) => `${p}=${n}`).join(" · ")}`);
}
