#!/usr/bin/env node
/**
 * The FULL hydration diff for one page, not the first 200 characters.
 *
 * React's mismatch message names the offending text — "+ 02/09/2026" vs
 * "- 2/9/2026" — and that naming is the whole diagnostic value. Truncating
 * it leaves only "hydration failed", which is true of half the app and
 * points at nothing.
 *
 * Usage: node scripts/hydration-detail.mjs [url] [persona]
 */
import { chromium } from "@playwright/test";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const path = process.argv[2] ?? "/notifications";
const persona = process.argv[3] ?? "learner";

async function cookies() {
  if (persona === "anonymous") return [];
  const res = await fetch(`${BASE}/api/dev/mock-signin`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ as: persona }),
  });
  return (res.headers.getSetCookie?.() ?? []).map((line) => {
    const [pair] = line.split(";");
    const eq = pair.indexOf("=");
    return { name: pair.slice(0, eq).trim(), value: pair.slice(eq + 1).trim(), url: BASE };
  });
}

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1280, height: 900 },
  timezoneId: "Asia/Kolkata",
  locale: "en-IN",
});
await context.addCookies(await cookies());
const page = await context.newPage();

const messages = [];
page.on("console", (m) => { if (m.type() === "error") messages.push(`[console] ${m.text()}`); });
page.on("pageerror", (e) => messages.push(`[pageerror] ${e?.stack ?? e?.message ?? String(e)}`));

await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded", timeout: 45_000 });
await page.waitForTimeout(2500);
await browser.close();

console.log(`\n  ${path} as ${persona} — ${messages.length} error(s)\n`);
for (const m of messages) {
  console.log("  " + "-".repeat(70));
  console.log(m.split("\n").map((l) => "  " + l).join("\n"));
}
console.log("");
