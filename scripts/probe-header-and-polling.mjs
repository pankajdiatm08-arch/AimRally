#!/usr/bin/env node
/**
 * Two things at once:
 *
 *  1. Does the header now say whose account this is?
 *  2. Is `/api/notifications` still being fetched TWICE per page?
 *
 * The second was visible in any server log as perfectly paired lines, and
 * it doubled the request volume for every signed-in user — in production as
 * well as in development, since CSS hides the second bell but does not
 * unmount it.
 */
import { chromium } from "playwright";

const BASE = process.argv[2] ?? process.env.PROBE_BASE ?? process.env.BASE_URL ?? "http://127.0.0.1:3100";

let bad = 0;
const check = (label, pass, detail) => {
  console.log(`  ${pass ? "PASS" : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!pass) bad++;
};

async function cookieFor(as) {
  const r = await fetch(`${BASE}/api/dev/mock-signin`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ as }),
  });
  return (r.headers.getSetCookie?.() ?? []).join("; ");
}

const browser = await chromium.launch({ channel: "chrome", headless: true });

async function pageAs(as) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.addCookies(
    (await cookieFor(as)).split("; ").filter(Boolean).map((c) => {
      const [name, ...v] = c.split("=");
      return { name, value: v.join("=").split(";")[0], domain: "127.0.0.1", path: "/" };
    })
  );
  return ctx.newPage();
}

console.log("=== the header names the person ===");
for (const [persona, expectInitials, expectName] of [
  ["dual", "AQ", "Anita"],
  ["college", "RB", "Ritwik"],
  ["mentor4", "NS", "Neha"],
]) {
  const page = await pageAs(persona);
  await page.goto(`${BASE}/discover`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1500);

  const header = await page.locator("header").first().innerText();
  check(`${persona}: greeted by first name`, header.includes(expectName),
    header.replace(/\s+/g, " ").slice(0, 90));
  check(`${persona}: initials ${expectInitials}`, header.includes(expectInitials));

  const sr = await page.locator("header .sr-only").allTextContents();
  check(`${persona}: screen readers get one clear statement`,
    sr.some((s) => /signed in as/i.test(s)), sr.find((s) => /signed in as/i.test(s)) ?? "none");

  await page.context().close();
}

console.log("\n=== one notification poll, not two ===");
const page = await pageAs("dual");
const calls = [];
page.on("request", (r) => {
  if (r.url().includes("/api/notifications")) calls.push(Date.now());
});
await page.goto(`${BASE}/discover`, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(6000);

check("both bells share a single request", calls.length === 1,
  `${calls.length} request(s) on first load`);

/**
 * And both bells are genuinely mounted — otherwise "1 request" proves
 * nothing at all.
 *
 * ⚠️  COUNT DOM NODES, NOT ACCESSIBLE ROLES. The first version used
 *     `getByRole` and found one bell, which looked like the fix had simply
 *     removed the second. It had not: at this width the mobile row is
 *     `display:none`, so that bell is correctly absent from the
 *     ACCESSIBILITY TREE while still being mounted and still running its
 *     own timer. An attribute selector sees both.
 */
const bells = await page.locator('button[aria-label^="Notifications"]').count();
check("two bells really are mounted (the test is not vacuous)", bells === 2, `${bells} in the DOM`);

const visibleBells = await page.getByRole("button", { name: /notification/i }).count();
check("only one is exposed to assistive tech at this width", visibleBells === 1,
  `${visibleBells} in the accessibility tree`);

await browser.close();
console.log(`\n=== ${bad === 0 ? "header and polling both behave" : `${bad} FAILURE(S)`} ===`);
process.exit(bad === 0 ? 0 : 1);
