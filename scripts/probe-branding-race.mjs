#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  TYPING INTO THE BRANDING CONSOLE SURVIVES THE PAGE FINISHING LOADING
 * ═══════════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  THE DEFECT. `BrandingConsole` seeds its inputs from
 *      `GET /api/admin/branding` inside a mount effect, and used to call
 *      `setDraft(values)` unconditionally when that fetch resolved. Anything
 *      typed between the page becoming interactive and the fetch landing was
 *      overwritten — no message, no visible cause, the field just emptied.
 *
 *      Two consequences, the second worse than the first:
 *
 *        · the admin's text disappears, and
 *        · Save reads `draft`, so an admin who typed a new name and pressed
 *          Save a moment later would have saved the OLD value while believing
 *          they had changed it.
 *
 *  ⚠️  WHY A DEDICATED PROBE AND NOT THE JOURNEY. The
 *      `admin-renames-the-product` journey DID catch this — but only because
 *      dev-mode compilation made the fetch slow enough to lose the race. On a
 *      fast build the fetch wins and the journey passes with the bug present.
 *      A test that only fails when the machine is slow is not a regression
 *      test.
 *
 *      So this probe FORCES the race instead of hoping for it: it types the
 *      instant the DOM is ready, before waiting for anything, and then waits
 *      well past the point the fetch must have resolved.
 *
 *  Usage: node scripts/probe-branding-race.mjs
 */
import { chromium } from "@playwright/test";

const B = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const NAME = "ProbeBrandRace";
const REASON = "probe: typing must survive the initial load";

let pass = 0, fail = 0;
const ok = (label, cond, detail = "") => {
  if (cond) { pass += 1; console.log(`  PASS  ${label}`); }
  else { fail += 1; console.log(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`); }
};

const si = await fetch(`${B}/api/dev/mock-signin`, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ as: "admin" }),
});
if (!si.ok) { console.error(`\n  mock-signin answered ${si.status}\n`); process.exit(1); }
const raw = (si.headers.getSetCookie?.() ?? []).map((l) => l.split(";")[0]);
const cookie = raw.join("; ");

// The console renders nothing useful unless the flag is on. Remembered and
// restored, because a probe that leaves a flag on has changed the product.
const patch = (b) => fetch(`${B}/api/admin/flags`, {
  method: "PATCH", headers: { cookie, "content-type": "application/json" },
  body: JSON.stringify({ key: "enableRuntimeBranding", reason: "branding race probe", ...b }),
}).then((r) => r.json().catch(() => null));

const flagsBefore = await (await fetch(`${B}/api/admin/flags`, { headers: { cookie } })).json();
const rows = flagsBefore.data?.flags ?? flagsBefore.data ?? [];
const was = rows.find((f) => f.key === "enableRuntimeBranding");

let browser;
try {
  await patch({ rollout: "all" });
  for (const a of ["learner", "mentor", "anonymous"]) await patch({ audience: a, enabled: true });

  browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.addCookies(raw.map((p) => {
    const eq = p.indexOf("=");
    return { name: p.slice(0, eq), value: p.slice(eq + 1), domain: new URL(B).hostname, path: "/" };
  }));
  const page = await ctx.newPage();

  /*
   * `domcontentloaded`, NOT `networkidle`. networkidle waits for the very
   * fetch whose late arrival is the bug, so it would hide it — which is
   * exactly why the first version of this reproduction passed.
   */
  await page.goto(`${B}/admin/branding`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("[data-branding-key='brand.name']", { timeout: 20_000 });

  await page.fill("[data-branding-key='brand.name']", NAME);
  await page.fill("#brand-reason", REASON);

  const read = () => page.evaluate(() => ({
    value: document.querySelector("[data-branding-key='brand.name']")?.value ?? null,
    reason: document.querySelector("#brand-reason")?.value ?? null,
    saveDisabled: document.querySelector("[data-branding-save='brand.name']")?.disabled ?? null,
  }));

  const immediately = await read();
  ok("the typed name is in the field straight away", immediately.value === NAME,
    `field holds ${JSON.stringify(immediately.value)}`);

  // Well past the point the seeding fetch must have resolved.
  await page.waitForTimeout(6000);
  const later = await read();

  ok("the typed name SURVIVES the seeding fetch", later.value === NAME,
    `after 6s the field holds ${JSON.stringify(later.value)} — the mount effect overwrote it`);
  ok("the audit reason survives too", later.reason === REASON,
    `after 6s the reason holds ${JSON.stringify(later.reason)}`);
  ok("Save is still enabled, so the change can actually be made",
    later.saveDisabled === false,
    `save disabled=${later.saveDisabled}`);

  await ctx.close();
} catch (e) {
  ok("the probe ran", false, e.message);
} finally {
  if (browser) await browser.close().catch(() => {});
  await patch({ rollout: was?.rollout ?? "none" }).catch(() => {});
  for (const a of ["learner", "mentor", "anonymous"]) {
    await patch({ audience: a, enabled: false }).catch(() => {});
  }
}

console.log(`\n  ${pass}/${pass + fail} check(s) passed\n`);
process.exitCode = fail ? 1 : 0;
