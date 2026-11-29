#!/usr/bin/env node
/**
 * The REAL phone sign-in, end to end, including the step a browser cannot
 * do on its own: reading the six-digit code out of the server log, because
 * OTP_DRY_RUN prints it there instead of sending an SMS.
 *
 * usage: repro-otp-real.mjs <serverLogPath> [baseUrl]
 */
import { chromium } from "playwright";
import { readFileSync } from "node:fs";

const LOG = process.argv[2];
const BASE = process.argv[3] ?? "http://127.0.0.1:3100";
const PHONE = "9876500456";

if (!LOG) { console.error("give me the dev server's log file"); process.exit(1); }

const codeFromLog = () => {
  const text = readFileSync(LOG, "utf8");
  // "  778739 is your ... sign-in code."
  const all = [...text.matchAll(/(\d{6}) is your/g)].map((m) => m[1]);
  return all.at(-1) ?? null;
};

const before = codeFromLog();

const browser = await chromium.launch({ channel: "chrome", headless: true });
const ctx = await browser.newContext();
const page = await ctx.newPage();

const traffic = [];
page.on("response", (r) => {
  const u = new URL(r.url());
  if (u.pathname.startsWith("/_next") || /\.(css|js|svg|png|ico|woff2?)$/.test(u.pathname)) return;
  traffic.push(`${r.status()} ${r.request().method()} ${u.pathname}${u.search}`);
});

const cookies = async (label) => {
  const all = await ctx.cookies();
  console.log(`  cookies ${label}: ${all.length ? all.map((c) => `${c.name}`).join(", ") : "(none)"}`);
};

/**
 * ⚠️  START FROM THE PAGE THE REPORT CAME FROM. The bounce was reported after
 *     signing in from `/login?reason=idle&next=/discover` — i.e. with a
 *     `next` already in the URL, after a previous timeout. Starting from a
 *     bare `/login/phone` is a different journey and did not reproduce it.
 */
console.log("=== starting where the report started: an idle-timed-out login ===");
await page.goto(`${BASE}/login?reason=idle&next=%2Fdiscover`, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(1200);
await cookies("on the idle login page");

const toPhone = page.getByRole("link", { name: /phone/i }).first();
if (await toPhone.count()) {
  await toPhone.click();
  await page.waitForTimeout(1500);
}
console.log(`  now on: ${page.url()}`);

console.log("\n=== requesting a code ===");
await page.locator('input[type="tel"], #phone').first().fill(PHONE);
const sendWait = page.waitForResponse((r) => r.url().includes("/phone-signin/send"), { timeout: 30_000 }).catch(() => null);
await page.getByRole("button", { name: /send|continue|get code/i }).first().click();
const sendRes = await sendWait;
let sendBody = null; if (sendRes) { try { sendBody = await sendRes.json(); } catch { /* */ } }
console.log(`  send → ${sendRes?.status()} ok=${sendBody?.ok}`);

// Give the server a moment to flush the line.
await page.waitForTimeout(2500);
let code = codeFromLog();
for (let i = 0; i < 10 && (!code || code === before); i++) {
  await page.waitForTimeout(1000);
  code = codeFromLog();
}
console.log(`  code from the server log: ${code ?? "NOT FOUND"}`);
if (!code) { await browser.close(); process.exit(1); }

console.log("\n=== entering it ===");
await page.locator('#code, input[name="code"], input[inputmode="numeric"]').first().fill(code);
traffic.length = 0;
const doneWait = page.waitForResponse((r) => r.url().includes("/phone-signin/complete"), { timeout: 30_000 }).catch(() => null);
await page.getByRole("button", { name: /verify|continue|sign in/i }).first().click();
const doneRes = await doneWait;
let doneBody = null; if (doneRes) { try { doneBody = await doneRes.json(); } catch { /* */ } }
console.log(`  complete → ${doneRes?.status()} ok=${doneBody?.ok} redirectTo=${doneBody?.data?.redirectTo} newAccount=${doneBody?.data?.isNewAccount}`);
await cookies("straight after complete");

// Let whatever navigation the client performs actually happen.
await page.waitForTimeout(5000);
console.log("\n  what the browser did next:");
for (const t of traffic) console.log(`    ${t}`);
console.log(`  landed on: ${page.url()}`);
await cookies("after the redirect");

const bounced = page.url().includes("reason=idle");
console.log(`\n${bounced ? "*** REPRODUCED — back at the idle login ***" : "signed in successfully — no bounce"}`);

await browser.close();
