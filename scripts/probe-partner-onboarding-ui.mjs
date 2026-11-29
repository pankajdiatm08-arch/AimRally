#!/usr/bin/env node
/**
 * Browser proof for 306: how a new tutor joins is an admin setting, and a
 * profile shows only what a reviewer checked.
 *
 * Local mock/PGlite server only, with E2E_ARRANGE_SECRET (used to give the
 * empty persona a verified phone, the joining prerequisite). Switches the
 * joining mode to 'instant' for the run and back to what it was.
 *
 *   BASE_URL=http://127.0.0.1:4300 E2E_ARRANGE_SECRET=… node scripts/probe-partner-onboarding-ui.mjs [outDir]
 */
import { chromium } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const BASE = (process.env.BASE_URL ?? "http://127.0.0.1:3100").replace(/\/$/, "");
const ARRANGE_SECRET = process.env.E2E_ARRANGE_SECRET?.trim();
const NEW_USER = "00000000-0000-0000-0000-000000000007"; // `newbie`: empty account
const OUT = process.argv[2] ?? join(process.cwd(), "screenshots", "partner-onboarding");
if (!ARRANGE_SECRET) { console.error("Set E2E_ARRANGE_SECRET (local-only) before running this probe."); process.exit(2); }
mkdirSync(OUT, { recursive: true });

const rows = [];
let passed = 0;
let failed = 0;
function check(ok, label) {
  if (ok) passed += 1; else failed += 1;
  rows.push(`| ${ok ? "PASS" : "FAIL"} | ${label} |`);
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
}

async function arrange(body) {
  const r = await fetch(`${BASE}/api/dev/arrange`, {
    method: "POST", headers: { "content-type": "application/json", "x-arrange-secret": ARRANGE_SECRET }, body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.ok === false) throw new Error(`arrange failed (${r.status}): ${JSON.stringify(j.error ?? {})}`);
  return j.data;
}

const browser = await chromium.launch({ headless: true });
async function contextAs(as, viewport = { viewport: { width: 1440, height: 900 } }) {
  const ctx = await browser.newContext(viewport);
  const page = await ctx.newPage();
  const r = await page.request.post(`${BASE}/api/dev/mock-signin`, { data: { as } });
  if (!r.ok()) throw new Error(`sign-in failed for ${as}`);
  return { ctx, page };
}
const MOBILE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
const go = (page, path) => page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
const shot = (page, name) => page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true });

let admin;
let originalMode = null;
try {
  admin = await contextAs("admin");
  const state = await (await admin.page.request.get(`${BASE}/api/admin/partner-onboarding`, { timeout: 180_000 })).json();
  originalMode = state.data?.mode ?? null;
  check(originalMode === "documents", "ships as 'documents' (today's rule)");

  // ── The admin page ───────────────────────────────────────────────────
  await go(admin.page, "/admin/partner-onboarding");
  await admin.page.locator("[data-partner-onboarding-mode]").waitFor({ timeout: 120_000 });
  const adminText = await admin.page.locator("main").innerText();
  check(adminText.includes("How do new tutors join?") || adminText.includes("How do new"), "admin page shows the joining choice");
  check(adminText.includes("Proof required to teach, per track"), "admin page shows the per-track switch");
  await shot(admin.page, "01-admin-how-tutors-join-desktop");

  // Switch to instant through the UI.
  await admin.page.locator('input[name="mode"][value="instant"]').check();
  await admin.page.locator("#po-reason").fill("probe: instant joining, local only");
  await admin.page.getByRole("button", { name: "Save joining rule" }).click();
  await admin.page.getByText("New sign-ups follow the new rule").waitFor({ timeout: 60_000 });
  check(true, "admin switches to Instant from the page");

  // ── A new person joins ───────────────────────────────────────────────
  await arrange({ op: "update", table: "profiles", values: { phone_verified: true }, filters: [{ col: "id", op: "eq", val: NEW_USER }] });
  const newbie = await contextAs("newbie");
  await go(newbie.page, "/join/mentor");
  const joinButton = newbie.page.getByRole("button", { name: "Start teaching" });
  check(await joinButton.count() === 1, "the join form's button says 'Start teaching' in Instant mode");
  await shot(newbie.page, "02-join-form-instant-desktop");

  const reg = await newbie.page.request.post(`${BASE}/api/register/mentor`, {
    data: { fullName: "Meera Probe", domain: "bpsc", serviceStatus: "selected_not_joined", preferredLanguage: "en", timezone: "Asia/Kolkata" },
    timeout: 180_000,
  });
  const regJson = await reg.json().catch(() => ({}));
  check(regJson.data?.status === "active" && regJson.data?.nextStep === "/mentor", "joining in Instant mode is active at once and goes to the tutor home");

  // ── What the new tutor can do (the page must not say "verify first") ──
  await newbie.page.request.post(`${BASE}/api/roles/switch`, { data: { role: "mentor" } }).catch(() => null);
  await go(newbie.page, "/mentor");
  await newbie.page.locator("[data-page-head]").first().waitFor({ timeout: 120_000 });
  const home = await newbie.page.locator("main").innerText();
  check(home.includes("Ready to teach") && home.includes("Publish a class") && !home.includes("Finish verification"),
    "the new tutor's home says 'Ready to teach' and offers 'Publish a class'");
  await shot(newbie.page, "02b-tutor-home-instant-desktop");
  await go(newbie.page, "/mentor/sessions/new");
  await newbie.page.locator("h1").first().waitFor({ timeout: 120_000 });
  const publish = await newbie.page.locator("main").innerText();
  check(!publish.includes("Verification first"), "the publish page opens for the new tutor (no 'Verification first')");
  await go(newbie.page, "/mentor/links");
  await newbie.page.locator("h1").first().waitFor({ timeout: 120_000 });
  check(!(await newbie.page.locator("main").innerText()).includes("Verification first"), "the profile-links page (LinkedIn, DigiLocker) opens for the new tutor");

  // ── Their public profile: nothing checked, nothing claimed ────────────
  const visitor = await contextAs("learner");
  await go(visitor.page, `/mentors/${NEW_USER}`);
  await visitor.page.locator("h1").first().waitFor({ timeout: 120_000 });
  const before = await visitor.page.locator("main").innerText();
  check(!/✓\s*Verified/.test(before) && !before.includes("Verified in") && (await visitor.page.locator("[data-partner-checks]").count()) === 0,
    "an unchecked tutor's profile shows no 'Verified', no 'Verified in', and no badges");
  check(before.includes("Teaches"), "it says which track they teach ('Teaches BPSC') instead");
  await shot(visitor.page, "03-profile-nothing-checked-desktop");

  // ── A reviewer records a check ───────────────────────────────────────
  const rec = await admin.page.request.post(`${BASE}/api/admin/partner-checks`, {
    data: { userId: NEW_USER, kind: "identity", evidence: "admit_card", note: "probe" }, timeout: 120_000,
  });
  check(rec.ok(), "a reviewer records '✓ Identity checked'");
  await go(visitor.page, `/mentors/${NEW_USER}`);
  await visitor.page.locator("[data-partner-checks]").waitFor({ timeout: 120_000 });
  const after = await visitor.page.locator("[data-partner-checks]").innerText();
  check(after.includes("Identity checked") && !(await visitor.page.locator("main").innerText()).includes("admit"),
    "the profile shows '✓ Identity checked' and never the document");
  await shot(visitor.page, "04-profile-identity-checked-desktop");
  {
    const m = await contextAs("learner", MOBILE);
    await go(m.page, `/mentors/${NEW_USER}`);
    await m.page.locator("[data-partner-checks]").waitFor({ timeout: 120_000 });
    await shot(m.page, "04-profile-identity-checked-mobile");
    check(await m.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "profile fits a 390px phone");
    await m.ctx.close();
  }

  // ── An existing, document-verified tutor keeps everything ────────────
  await go(visitor.page, "/mentors/00000000-0000-0000-0000-00000000000e"); // Gita, verified by documents
  await visitor.page.locator("h1").first().waitFor({ timeout: 120_000 }).catch(() => {});
  const gitaText = await visitor.page.locator("main").innerText().catch(() => "");
  check(/✓\s*Verified/.test(gitaText), "an existing verified tutor still shows '✓ Verified' and their title");
  await shot(visitor.page, "05-profile-existing-verified-desktop");

  // ── Public wording ───────────────────────────────────────────────────
  const anon = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const ap = await anon.newPage();
  await go(ap, "/signup");
  const signupText = await ap.locator("body").innerText();
  check(!signupText.includes("Every partner is verified") && signupText.includes("See what's been checked"), "sign-up no longer promises every partner is verified");
  await shot(ap, "06-signup-reasons-desktop");
  await go(ap, "/trust");
  const trustText = await ap.locator("body").innerText();
  check(trustText.includes("What we have checked") && !trustText.includes("needs approved evidence for what they teach"), "trust page says what is checked, not that everyone is verified");
  await anon.close();
} catch (error) {
  failed += 1;
  rows.push(`| FAIL | ${error instanceof Error ? error.message : "unexpected error"} |`);
  console.error("FAIL ", error);
} finally {
  if (admin && originalMode) {
    const r = await admin.page.request.patch(`${BASE}/api/admin/partner-onboarding`, {
      data: { mode: originalMode, reason: "probe restored" }, timeout: 120_000,
    }).catch(() => null);
    const back = await (await admin.page.request.get(`${BASE}/api/admin/partner-onboarding`)).json().catch(() => ({}));
    console.log(`mode restored to ${back.data?.mode} (${r?.ok() ? "ok" : "check"})`);
  }
  await browser.close();
}

writeFileSync(join(OUT, "README.md"), [
  "# 306 — how new tutors join, and badges for what was checked",
  "", "Local real Postgres (PGlite), migrations through 307. Joining mode switched to Instant for the run, then restored.", "",
  "| Result | Check |", "|---|---|", ...rows, "", `${passed} passed · ${failed} failed`,
].join("\n") + "\n");
console.log(`\n${passed} passed · ${failed} failed\nScreenshots: ${OUT}`);
process.exit(failed === 0 ? 0 : 1);
