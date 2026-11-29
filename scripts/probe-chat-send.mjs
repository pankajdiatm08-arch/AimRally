#!/usr/bin/env node
/**
 * Why did phase 4 report "learner sends a message — NO POST SENT" while the
 * partner's page then showed that very message?
 *
 * Those two cannot both be true, so one of them is my harness. This dumps
 * every request the page makes, in order, with timings, and waits long
 * enough that a slow first hit cannot masquerade as a missing one — the
 * mistake that produced a false "no PATCH sent" in an earlier drive.
 */
import { chromium } from "playwright";

const BASE = process.argv[2] ?? process.env.PROBE_BASE ?? process.env.BASE_URL ?? "http://127.0.0.1:3100";
const SESSION = "11111111-1111-4111-8111-000000000007";

const ck = async (as) => {
  const r = await fetch(`${BASE}/api/dev/mock-signin`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ as }),
  });
  return (r.headers.getSetCookie?.() ?? []).join("; ");
};

const browser = await chromium.launch({ channel: "chrome", headless: true });
const ctx = await browser.newContext();
await ctx.addCookies(
  (await ck("learner")).split("; ").filter(Boolean).map((c) => {
    const [name, ...v] = c.split("=");
    return { name, value: v.join("=").split(";")[0], domain: "127.0.0.1", path: "/" };
  })
);
const page = await ctx.newPage();

const t0 = Date.now();
const log = [];
page.on("request", (r) => {
  if (r.url().includes("/api/")) {
    log.push({ at: Date.now() - t0, kind: "→", method: r.method(), path: new URL(r.url()).pathname,
      body: (() => { try { return JSON.stringify(r.postDataJSON()); } catch { return null; } })() });
  }
});
page.on("response", async (r) => {
  if (!r.url().includes("/api/")) return;
  let b = null; try { b = await r.json(); } catch { /* */ }
  log.push({ at: Date.now() - t0, kind: "←", method: r.request().method(),
    path: new URL(r.url()).pathname, status: r.status(), ok: b?.ok, code: b?.error?.code });
});
page.on("console", (m) => { if (m.type() === "error") log.push({ at: Date.now() - t0, kind: "js!", body: m.text().slice(0, 160) }); });

await page.goto(`${BASE}/sessions/${SESSION}/live`, { waitUntil: "domcontentloaded" });
await page.locator("#chat-draft").waitFor({ timeout: 15000 });
const settled = log.length;

const text = `Does a 15-marker want breadth or depth (quartz lantern meadow)`;
await page.locator("#chat-draft").fill(text);
console.log(`typed; input value = "${await page.locator("#chat-draft").inputValue()}"`);
const markTyped = Date.now() - t0;
await page.locator("#chat-draft").press("Enter");

// Long enough that a slow first hit cannot look like a missing one.
await page.waitForTimeout(14_000);

console.log("\n--- traffic after the composer appeared ---");
for (const e of log.slice(settled)) {
  console.log(`${String(e.at).padStart(6)}ms ${e.kind} ${e.method ?? ""} ${e.path ?? ""} ` +
    `${e.status ?? ""} ${e.ok === undefined ? "" : `ok=${e.ok}`} ${e.code ?? ""} ${e.body ?? ""}`.trimEnd());
}
console.log(`\n(Enter pressed at ~${markTyped}ms)`);

const posts = log.filter((e) => e.kind === "←" && e.method === "POST" && e.path.endsWith("/chat"));
console.log(`\nPOST /chat responses: ${posts.length}` +
  posts.map((p) => ` [${p.at}ms ${p.status} ok=${p.ok} ${p.code ?? ""}]`).join(""));

const inFeed = await page.getByText(text.slice(0, 40), { exact: false }).count();
const errBanner = await page.locator("[role=alert]").allTextContents();
const stillInBox = await page.locator("#chat-draft").inputValue();
console.log(`in the feed: ${inFeed} | box now: "${stillInBox}" | alerts: ${JSON.stringify(errBanner)}`);

await browser.close();
