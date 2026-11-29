/**
 * Which requests actually 404 while walking the app? The journey harness
 * counts console errors but prints only the browser's own message, which for
 * a failed subresource is the useless "Failed to load resource: the server
 * responded with a status of 404" — no URL. This prints the URL.
 */
import { chromium } from "playwright";

const B = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const PAGES = [
  "/", "/discover", "/orders", "/settings/profile", "/settings/notifications",
  "/mentors", "/sessions/11111111-1111-4111-8111-000000000009", "/notes", "/support",
];

const browser = await chromium.launch({ headless: true });

for (const as of ["learner", "dual", "admin"]) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const r = await fetch(`${B}/api/dev/mock-signin`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ as }),
  });
  await ctx.addCookies(
    (r.headers.getSetCookie?.() ?? []).map((line) => {
      const [pair] = line.split(";");
      const i = pair.indexOf("=");
      return { name: pair.slice(0, i), value: pair.slice(i + 1), domain: "127.0.0.1", path: "/" };
    }),
  );

  const seen = new Map();
  const page = await ctx.newPage();
  page.on("response", (res) => {
    if (res.status() < 400) return;
    const key = `${res.status()} ${res.request().method()} ${res.url().replace(B, "")}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  });
  page.on("requestfailed", (req) => {
    const key = `FAILED ${req.url().replace(B, "")} :: ${req.failure()?.errorText}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  });

  for (const p of PAGES) {
    // NOT `networkidle`: `IdleTimeoutWatcher` polls `/api/auth/keep-alive`,
    // so the network never goes idle and every navigation would burn its full
    // 30-second timeout before continuing.
    await page.goto(B + p, { waitUntil: "domcontentloaded" }).catch(() => {});
    await page.waitForTimeout(1500);
  }

  console.log(`\n  === as ${as} ===`);
  if (seen.size === 0) console.log("    no 4xx/5xx subresources");
  for (const [k, n] of [...seen.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`    x${String(n).padEnd(3)} ${k}`);
  }
  await ctx.close();
}

await browser.close();
