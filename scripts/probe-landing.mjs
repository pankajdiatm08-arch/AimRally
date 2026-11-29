#!/usr/bin/env node
/**
 * Name the resource that 404s on the landing page.
 *
 * The exploratory drive reported "1 console error: Failed to load resource
 * 404" and printed only the browser's generic message, which does not say
 * WHICH resource. A missing icon and a missing script are very different
 * problems, so this logs every non-2xx response with its URL.
 */
import { chromium } from "playwright";

const BASE = process.argv[2] ?? process.env.PROBE_BASE ?? process.env.BASE_URL ?? "http://127.0.0.1:3100";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage();

const bad = [];
page.on("response", (res) => {
  if (res.status() >= 400) bad.push(`${res.status()} ${res.request().resourceType()} ${res.url()}`);
});
page.on("requestfailed", (r) => bad.push(`FAILED ${r.resourceType()} ${r.url()} — ${r.failure()?.errorText}`));
page.on("console", (m) => { if (m.type() === "error") console.log(`  console: ${m.text().slice(0, 160)}`); });

for (const path of ["/", "/discover", "/login"]) {
  bad.length = 0;
  await page.goto(`${BASE}${path}`, { waitUntil: "networkidle", timeout: 90_000 }).catch(() => {});
  console.log(`\n${path} — ${bad.length} failed request(s)`);
  for (const b of bad) console.log(`  ${b}`);
}

await browser.close();
