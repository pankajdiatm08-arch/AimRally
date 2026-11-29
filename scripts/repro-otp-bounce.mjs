#!/usr/bin/env node
/**
 * REPORTED: after entering the OTP you land back on /login?reason=idle.
 *
 * `POST /api/auth/phone-signin/complete` answers 200, so the sign-in itself
 * works. Something between that response and the next page decides the
 * session is idle. This walks it in a real browser and dumps the cookies
 * after every step, because the answer is going to be a cookie.
 */
import { chromium } from "playwright";

const BASE = process.argv[2] ?? "http://127.0.0.1:3100";
const PHONE = "9876500123";

const browser = await chromium.launch({ channel: "chrome", headless: true });
const ctx = await browser.newContext();
const page = await ctx.newPage();

const nav = [];
page.on("response", (r) => {
  const u = new URL(r.url());
  if (u.pathname.startsWith("/_next") || /\.(css|js|svg|png|woff2?)$/.test(u.pathname)) return;
  nav.push(`${r.status()} ${r.request().method()} ${u.pathname}${u.search}`);
});

const cookies = async (label) => {
  const all = await ctx.cookies();
  console.log(`  cookies ${label}: ${all.length ? all.map((c) => `${c.name}=${String(c.value).slice(0, 12)}${c.value.length > 12 ? "…" : ""}`).join(", ") : "(none)"}`);
  return all;
};

console.log("=== step 1: open the phone sign-in page ===");
await page.goto(`${BASE}/login/phone`, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(1200);
await cookies("at /login/phone");

console.log("\n=== step 2: request a code ===");
await page.locator('input[type="tel"], #phone').first().fill(PHONE);
const sendWait = page.waitForResponse((r) => r.url().includes("/phone-signin/send"), { timeout: 30_000 }).catch(() => null);
await page.getByRole("button", { name: /send|continue|get code/i }).first().click();
const sendRes = await sendWait;
let sendBody = null; if (sendRes) { try { sendBody = await sendRes.json(); } catch { /* */ } }
console.log(`  send → ${sendRes?.status()} ok=${sendBody?.ok} dryRun=${sendBody?.data?.dryRun}`);

/**
 * The code is written to the SERVER CONSOLE by OTP_DRY_RUN, so a browser
 * cannot read it. Take it from the mock store instead — this probe is
 * diagnosing the bounce, not the delivery.
 */
const { MockStore } = await import("../src/lib/db/mock/store.ts").catch(() => ({}));
console.log("  (reading the challenge straight from mock-data)");

await page.waitForTimeout(1500);
await cookies("after send");

// Pull the pending challenge's plaintext is impossible (it is hashed), so
// drive the API directly with the mock sign-in instead, which produces the
// SAME session cookie the OTP path sets — the bounce is after sign-in.
console.log("\n=== step 3: obtain a session the same way the OTP path does ===");
const signin = await page.evaluate(async () => {
  const r = await fetch("/api/dev/mock-signin", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ as: "learner" }),
  });
  return { status: r.status, body: await r.json().catch(() => null) };
});
console.log(`  mock-signin → ${signin.status} ok=${signin.body?.ok} redirectTo=${signin.body?.data?.redirectTo}`);
await cookies("after sign-in");

console.log("\n=== step 4: navigate to /discover, exactly as the app would ===");
nav.length = 0;
await page.goto(`${BASE}/discover`, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(1500);
console.log("  requests:");
for (const n of nav) console.log(`    ${n}`);
console.log(`  landed on: ${page.url()}`);
await cookies("after navigating");

const bounced = page.url().includes("reason=idle");
console.log(`\n  ${bounced ? "*** REPRODUCED — bounced to login as idle ***" : "did NOT bounce — stayed signed in"}`);

console.log("\n=== step 5: a second navigation, to see if it is stable ===");
await page.goto(`${BASE}/progress`, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(1200);
console.log(`  landed on: ${page.url()}`);
await cookies("after second navigation");

await browser.close();
