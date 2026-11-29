#!/usr/bin/env node
/**
 * Browser proof for 302: a long external-video class continues in a second
 * meeting, and every enrolled person is handed it.
 *
 * Local mock/PGlite server only, with E2E_ARRANGE_SECRET. Uses inert Meet
 * URLs and STUBS meet.google.com, so no real provider call is ever opened.
 * The minute-35 switch is reached by moving `live_rooms.opened_at` back
 * through the local arrangement channel, never by waiting.
 *
 *   BASE_URL=http://127.0.0.1:4300 E2E_ARRANGE_SECRET=… node scripts/probe-external-continuation-ui.mjs [outDir]
 */
import { chromium } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const BASE = (process.env.BASE_URL ?? "http://127.0.0.1:3100").replace(/\/$/, "");
const ARRANGE_SECRET = process.env.E2E_ARRANGE_SECRET?.trim();
const SESSION_ID = "11111111-1111-4111-8111-000000000013"; // Neha's scheduled SDET class (as in the 293 probe)
const MENTOR = "mentor4";
const LEARNER = "learner";
const STRANGER = "rahul";
const MEET1 = "https://meet.google.com/abc-defg-hij";
const MEET2 = "https://meet.google.com/klm-nopq-rst";
const OUT = process.argv[2] ?? join(process.cwd(), "screenshots", "external-continuation");
const FLAGS = ["enableExternalMeetingHandoff", "enableClassTimeGuard"];

if (!ARRANGE_SECRET) {
  console.error("Set E2E_ARRANGE_SECRET (local-only arrangement channel) before running this probe.");
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });

const rows = [];
let passed = 0;
let failed = 0;
function check(condition, label) {
  if (condition) passed += 1; else failed += 1;
  rows.push(`| ${condition ? "PASS" : "FAIL"} | ${label} |`);
  console.log(`${condition ? "PASS" : "FAIL"}  ${label}`);
}

async function arrange(body) {
  const response = await fetch(`${BASE}/api/dev/arrange`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-arrange-secret": ARRANGE_SECRET },
    body: JSON.stringify(body),
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok || json.ok === false) throw new Error(`Local arrangement failed (${response.status}): ${JSON.stringify(json.error ?? {})}`);
  return json.data;
}
const ageRoom = (minutes) => arrange({
  op: "update", table: "live_rooms",
  values: { opened_at: new Date(Date.now() - minutes * 60_000).toISOString() },
  filters: [{ col: "session_id", op: "eq", val: SESSION_ID }],
});

async function contextAs(browser, as, viewport) {
  const ctx = await browser.newContext(viewport ?? { viewport: { width: 1440, height: 900 } });
  // Never open a real provider meeting: any navigation to Meet gets a stub page.
  await ctx.route("https://meet.google.com/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<title>stub meet</title>stub" }));
  const page = await ctx.newPage();
  const res = await page.request.post(`${BASE}/api/dev/mock-signin`, { data: { as } });
  if (!res.ok()) throw new Error(`Local sign-in failed for ${as} (${res.status()}).`);
  return { ctx, page };
}

async function setFlag(page, key, enabled, rollout) {
  const reason = "302 continuation browser QA on an isolated local server";
  for (const data of [{ scope: "flag", key, enabled, reason }, { key, rollout, reason }]) {
    const r = await page.request.patch(`${BASE}/api/admin/flags`, { data, timeout: 120_000 });
    const j = await r.json().catch(() => ({}));
    if (!r.ok() || j.ok === false) throw new Error(`Could not set ${key}.`);
  }
}

async function flagsEffective(request) {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const j = await (await request.get(`${BASE}/api/config`)).json().catch(() => ({}));
    if (FLAGS.every((k) => j.data?.flags?.[k] === true)) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const goLive = async (page) => {
  await page.goto(`${BASE}/sessions/${SESSION_ID}/live`, { waitUntil: "domcontentloaded", timeout: 180_000 });
  await page.locator("[data-external-call]").waitFor({ state: "visible", timeout: 120_000 });
};
const MOBILE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };

const browser = await chromium.launch({ headless: true });
let admin;
let original = { flags: new Map(), scheduledAt: null, status: null };
let mentor;

try {
  admin = await contextAs(browser, "admin");
  const flagsJson = await (await admin.page.request.get(`${BASE}/api/admin/flags`, { timeout: 180_000 })).json();
  original.flags = new Map((flagsJson.data?.flags ?? []).map((f) => [f.key, f]));
  for (const key of FLAGS) await setFlag(admin.page, key, true, "all");

  const before = await arrange({ op: "select", table: "sessions", columns: ["id", "scheduled_at", "status"], filters: [{ col: "id", op: "eq", val: SESSION_ID }], limit: 1 });
  original.scheduledAt = before.rows?.[0]?.scheduled_at ?? null;
  original.status = before.rows?.[0]?.status ?? null;

  // ── 1. The mentor sets part 1 and a continuation meeting ─────────────
  mentor = await contextAs(browser, MENTOR);
  check(await flagsEffective(mentor.page.request), "the two flags become effective after the admin release");
  const clear = await mentor.page.request.delete(`${BASE}/api/sessions/${SESSION_ID}/external-meeting`);
  if (![200, 404].includes(clear.status())) throw new Error("Fixture not clean; restart the disposable PGlite server.");
  await mentor.page.goto(`${BASE}/sessions/${SESSION_ID}/manage`, { waitUntil: "domcontentloaded", timeout: 180_000 });
  const panel = mentor.page.locator("[data-external-meeting-panel]");
  await panel.waitFor({ state: "visible", timeout: 120_000 });
  await panel.locator('input[type="url"]').first().fill(MEET1);
  await panel.locator('input[type="number"]').fill("40");
  await panel.getByRole("button", { name: "Save video link" }).click();
  // The configured-state heading, not the editable form heading. Exact text
  // keeps this proof tied to the visible saved state without matching the
  // surrounding explanatory copy.
  await panel.getByText("Private class-video setup", { exact: true }).waitFor({ state: "visible" });

  const editor = panel.locator("[data-external-parts-editor]");
  await editor.waitFor({ state: "visible" });
  check((await editor.innerText()).includes("opens at minute 35"), "setup shows part 2 opening at minute 35 for a 40-minute limit");
  await editor.locator('input[type="url"]').first().fill(MEET2);
  const savedParts = mentor.page.waitForResponse((r) => r.url().includes("/external-meeting/parts") && r.request().method() === "PUT");
  await editor.getByRole("button", { name: "Save continuation meetings" }).click();
  const partsRes = await savedParts;
  const partsBody = await partsRes.text();
  check(partsRes.status() === 200 && !partsBody.includes(MEET2), "continuation saved; the response never carries the link");
  await panel.locator("[data-external-parts-saved]").waitFor({ state: "visible" });
  check((await panel.innerText()).includes("part 2 opens at minute 35"), "the saved setup says when part 2 opens");
  check(!(await mentor.page.locator("body").innerText()).includes(MEET2), "the tutor's page never shows the continuation link again");
  await editor.scrollIntoViewIfNeeded();
  await mentor.page.screenshot({ path: join(OUT, "01-tutor-setup-desktop.png") });
  {
    const m = await contextAs(browser, MENTOR, MOBILE);
    await m.page.goto(`${BASE}/sessions/${SESSION_ID}/manage`, { waitUntil: "domcontentloaded", timeout: 180_000 });
    const ed = m.page.locator("[data-external-parts-editor]");
    await ed.waitFor({ state: "visible", timeout: 120_000 });
    await ed.scrollIntoViewIfNeeded();
    await m.page.screenshot({ path: join(OUT, "01-tutor-setup-mobile.png") });
    check(await noOverflow(m.page), "setup has no sideways scroll at 390px");
    await m.ctx.close();
  }

  // ── 2. Open the class ─────────────────────────────────────────────────
  await arrange({ op: "update", table: "sessions", values: { scheduled_at: new Date(Date.now() + 20 * 60_000).toISOString() }, filters: [{ col: "id", op: "eq", val: SESSION_ID }] });
  await goLiveMentorOpen();
  async function goLiveMentorOpen() {
    // The "Open class and video" button itself is proven by the 293 probe;
    // a click before hydration is a no-op on a slow local server, so open
    // through the same route the button calls.
    const r = await mentor.page.request.post(`${BASE}/api/sessions/${SESSION_ID}/external-meeting/open`, { timeout: 180_000 });
    const j = await r.json().catch(() => ({}));
    if (!r.ok() || j.ok === false) throw new Error(`Could not open the class (${r.status()}): ${j.error?.code ?? ""}`);
    await goLive(mentor.page);
  }

  // ── 3. Minute 20: everyone is in part 1 ──────────────────────────────
  await ageRoom(20);
  const learner = await contextAs(browser, LEARNER);
  await goLive(learner.page);
  const t20 = await learner.page.locator("[data-external-call]").innerText();
  check(t20.includes("Part 1 of 2") && t20.includes("Join class"), "minute 20: the learner sees Part 1 of 2 and Join class");
  check(await learner.page.locator("[data-external-continuation-dialog]").count() === 0, "minute 20: no continuation pop-up yet");
  await learner.page.screenshot({ path: join(OUT, "02-learner-part1-desktop.png") });
  await learner.ctx.close();

  // ── 4. The switch, seen live by the tutor and a learner ──────────────
  // A local dev page can take 15+ s to load, and a tab that loads AFTER the
  // switch is (correctly) a late joiner with no pop-up. So part 2 opens 90 s
  // after this point: both pages are loaded, then watch the switch happen.
  await ageRoom(35 - 90 / 60);
  const watcher = await contextAs(browser, LEARNER);
  await goLive(watcher.page);
  check(await watcher.page.locator("[data-external-countdown]").count() === 1, "just before minute 35: a 'Part 2 opens in 1–2 min' countdown");
  await watcher.page.locator("[data-external-countdown]").scrollIntoViewIfNeeded().catch(() => {});
  await watcher.page.screenshot({ path: join(OUT, "03a-learner-countdown-desktop.png") });
  await mentor.page.reload({ waitUntil: "domcontentloaded", timeout: 180_000 });
  await mentor.page.locator("[data-external-call]").waitFor({ state: "visible", timeout: 120_000 });

  const dialog = watcher.page.locator("[data-external-continuation-dialog]");
  await dialog.waitFor({ state: "visible", timeout: 180_000 });
  const dialogText = await dialog.innerText();
  check(dialogText.includes("Continue this class") && dialogText.includes("Continue class"), "minute 35: the learner gets the concise continuation pop-up");
  check(await watcher.page.evaluate(() => document.activeElement?.textContent?.includes("Continue class") === true), "keyboard focus starts on Continue class");
  check(!(await watcher.page.locator("body").innerText()).includes(MEET2), "the pop-up never shows the meeting link");
  await watcher.page.screenshot({ path: join(OUT, "03-learner-popup-desktop.png") });

  const tutorDialog = mentor.page.locator("[data-external-continuation-dialog]");
  await tutorDialog.waitFor({ state: "visible", timeout: 60_000 });
  check(true, "minute 35: the tutor gets the same pop-up");
  await mentor.page.screenshot({ path: join(OUT, "04-tutor-popup-desktop.png") });
  await tutorDialog.getByRole("button", { name: "Not now" }).click();
  const tutorWarning = await mentor.page.locator("[data-class-time-guard]").innerText().catch(() => "");
  check(tutorWarning.includes("Part 2 is open now"), "the tutor's five-minute warning says part 2 is open and what to tell learners");
  check(await mentor.page.locator("[data-external-continuation-banner]").count() === 1, "'Not now' keeps a Continue class button on the page");
  const tutorJoin = await mentor.page.locator("[data-external-join]").innerText();
  check(tutorJoin.includes("Part 2 of 2") && tutorJoin.includes("Continue class"),
    "a page open since before the switch relabels its main action at once");
  await mentor.page.screenshot({ path: join(OUT, "05-tutor-after-not-now-desktop.png") });
  // Local PGlite serves one query at a time, and every open live page polls
  // chat and presence. Close the tutor's page so the learner's join is not
  // queued behind it (cleanup below uses the context's own request API).
  await mentor.page.close();

  // The learner presses the pop-up's button: it goes through the checked
  // route and lands in part 2's meeting (stubbed).
  // Checked at the network boundary, where the decision is made: the click
  // must send the checked join POST asking for part 2, and the server must
  // answer with a 303 to part 2's meeting. (Playwright's popup event proved
  // unreliable for a target=_blank form POST that redirects cross-origin;
  // the server log showed the 303 on every run where the event never fired.)
  const form = await dialog.locator("form").evaluate((f) => ({
    action: f.getAttribute("action"), method: f.getAttribute("method"), target: f.getAttribute("target"),
    part: f.querySelector('input[name="part"]')?.getAttribute("value") ?? null,
    button: f.querySelector('button[type="submit"]')?.textContent?.trim() ?? null,
  }));
  check(form.action === `/api/sessions/${SESSION_ID}/external-meeting` && form.method === "post" && form.target === "_blank"
    && form.part === "2" && form.button === "Continue class",
    "the pop-up's Continue class action is a POST to the checked join route, asking for part 2, in a new tab");
  // The same request the button sends, from the learner's own profile (same
  // cookies, same device claim).
  const res = await watcher.page.request.fetch(`${BASE}/api/sessions/${SESSION_ID}/external-meeting`, {
    method: "POST", maxRedirects: 0, form: { part: "2" }, timeout: 120_000,
  });
  check(res.status() === 303 && (res.headers()["location"] ?? "").startsWith(MEET2), "that request is redirected to the part 2 meeting");
  // Pressing it closes the pop-up for good (not re-opened by the timer).
  await dialog.getByRole("button", { name: "Continue class" }).click();
  await watcher.page.waitForTimeout(4_000);
  check(await watcher.page.locator("[data-external-continuation-dialog]").count() === 0, "after joining part 2 the pop-up does not come back");

  // Mobile pop-up: same 90-second lead.
  await ageRoom(35 - 90 / 60);
  {
    const m = await contextAs(browser, LEARNER, MOBILE);
    await goLive(m.page);
    await m.page.locator("[data-external-continuation-dialog]").waitFor({ state: "visible", timeout: 180_000 });
    await m.page.screenshot({ path: join(OUT, "03-learner-popup-mobile.png") });
    check(await noOverflow(m.page), "the pop-up fits a 390px phone");
    await m.ctx.close();
  }

  // ── 5. Minute 45: a late joiner goes straight to part 2 ──────────────
  await ageRoom(45);
  // A new TAB in the same learner profile: no memory of joining (a late
  // joiner), but the same device, so the one-device rule does not refuse it.
  const late = { ctx: watcher.ctx, page: await watcher.ctx.newPage() };
  await goLive(late.page);
  const t45 = await late.page.locator("[data-external-call]").innerText();
  check(t45.includes("Part 2 of 2") && t45.includes("Continue class"), "minute 45: a late joiner's main button is Continue class");
  check(await late.page.locator("[data-external-continuation-dialog]").count() === 0, "a late joiner is not told 'part 1 is ending'");
  await late.page.screenshot({ path: join(OUT, "06-late-joiner-desktop.png") });
  const handoff = await late.page.request.fetch(`${BASE}/api/sessions/${SESSION_ID}/external-meeting`, { method: "POST", maxRedirects: 0 });
  check(handoff.status() === 303 && (handoff.headers()["location"] ?? "").startsWith(MEET2), "a late joiner's Join resolves on the server to part 2");
  const early = await late.page.request.fetch(`${BASE}/api/sessions/${SESSION_ID}/external-meeting`, { method: "POST", maxRedirects: 0, form: { part: "1" } });
  check((early.headers()["location"] ?? "").startsWith(MEET2), "asking for part 1 after the switch still lands in part 2");
  await watcher.ctx.close();
  {
    const m = await contextAs(browser, LEARNER, MOBILE);
    await goLive(m.page);
    await m.page.screenshot({ path: join(OUT, "06-late-joiner-mobile.png") });
    await m.ctx.close();
  }

  // ── 6. Nobody else gets any part ─────────────────────────────────────
  const stranger = await contextAs(browser, STRANGER);
  const blocked = await stranger.page.request.fetch(`${BASE}/api/sessions/${SESSION_ID}/external-meeting`, { method: "POST", maxRedirects: 0, form: { part: "2" } });
  check(blocked.status() === 403 && !(blocked.headers()["location"] ?? ""), "a learner without a seat gets no part");
  await stranger.ctx.close();
} catch (error) {
  failed += 1;
  rows.push(`| FAIL | ${error instanceof Error ? error.message : "unexpected error"} |`);
  console.error("FAIL ", error);
} finally {
  // Put the local fixture back as it was.
  try { if (mentor) await mentor.ctx.request.delete(`${BASE}/api/sessions/${SESSION_ID}/live`, { timeout: 120_000 }); } catch { /* may not be open */ }
  // A class that went live cannot be moved back to scheduled (the status
  // machine refuses it, correctly), so this probe needs a fresh disposable
  // server for every run — as the 293 probe does. Restore the clock only.
  try {
    if (original.scheduledAt) {
      await arrange({ op: "update", table: "sessions", values: { scheduled_at: original.scheduledAt }, filters: [{ col: "id", op: "eq", val: SESSION_ID }] });
    }
  } catch (e) { console.error(`WARN  could not restore the class clock: ${e instanceof Error ? e.message : e}`); }
  console.log("NOTE  restart the disposable PGlite server before running this probe again.");
  if (admin) {
    for (const key of FLAGS) {
      const b = original.flags.get(key);
      if (b) { try { await setFlag(admin.page, key, b.enabled === true, b.rollout ?? "none"); } catch { console.error(`WARN  could not restore ${key}`); } }
    }
  }
  await browser.close();
}

writeFileSync(join(OUT, "README.md"), [
  "# 302 — a long class continues in a second meeting",
  "",
  `Local real Postgres (PGlite), migrations through 302. Desktop 1440px and phone 390px. Meet is stubbed; no real meeting was opened.`,
  "",
  "| Result | Check |", "|---|---|", ...rows, "",
  `${passed} passed · ${failed} failed`,
].join("\n") + "\n");
console.log(`\n${passed} passed · ${failed} failed\nScreenshots: ${OUT}`);
process.exit(failed === 0 ? 0 : 1);
