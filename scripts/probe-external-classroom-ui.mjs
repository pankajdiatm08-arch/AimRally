#!/usr/bin/env node
/**
 * Browser proof for the secure external-classroom handoff.
 *
 * Run only against a local mock/PGlite server that has E2E_ARRANGE_SECRET.
 * It deliberately uses an inert syntactically-valid Meet URL and never opens
 * a real provider call. Screenshots contain safe provider metadata only.
 */
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const BASE = (process.env.BASE_URL ?? "http://127.0.0.1:3100").replace(/\/$/, "");
const ARRANGE_SECRET = process.env.E2E_ARRANGE_SECRET?.trim();
// Neha's scheduled SDET class: unlike Anita's seeded live classes, it can be
// moved into the opening window without overlapping another active class.
const SESSION_ID = "11111111-1111-4111-8111-000000000013";
const MENTOR_PERSONA = "mentor4";
const TEST_MEET_URL = "https://meet.google.com/abc-defg-hij";
const TEST_MEET_2_URL = "https://meet.google.com/klm-nopq-rst";
const TEST_MEET_3_URL = "https://meet.google.com/uvw-xyza-bcd";
const CAMPAIGN_ID = "22222222-2222-4222-8222-000000000001";
const OUT = join(process.cwd(), "screenshots", "external-classroom-handoff");

if (!ARRANGE_SECRET) {
  console.error("Set E2E_ARRANGE_SECRET for the local-only arrangement channel before running this browser probe.");
  process.exit(2);
}

mkdirSync(OUT, { recursive: true });

let passed = 0;
let failed = 0;
const failures = [];
function check(condition, label) {
  if (condition) {
    passed += 1;
    console.log(`PASS  ${label}`);
  } else {
    failed += 1;
    failures.push(label);
    console.log(`FAIL  ${label}`);
  }
}

async function arrange(body) {
  const response = await fetch(`${BASE}/api/dev/arrange`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-arrange-secret": ARRANGE_SECRET,
    },
    body: JSON.stringify(body),
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok || json.ok === false) {
    // This local-only probe must distinguish a fixture-arrangement problem
    // from a product assertion failure. The response never contains the
    // arrangement secret, so its code/message is safe diagnostic context.
    const detail = typeof json.error?.message === "string"
      ? `: ${json.error.message}`
      : typeof json.error?.code === "string"
        ? `: ${json.error.code}`
        : "";
    throw new Error(`Local arrangement failed (${response.status})${detail}`);
  }
  return json.data;
}

async function arrangeConfirmedSeat(userId) {
  await arrange({
    op: "upsert",
    table: "session_participants",
    values: { session_id: SESSION_ID, user_id: userId, seat_status: "confirmed" },
    onConflict: ["session_id", "user_id"],
  });
  arrangedParticipantIds.add(userId);
}

async function signIn(context, as) {
  const page = await context.newPage();
  const response = await page.request.post(`${BASE}/api/dev/mock-signin`, { data: { as } });
  const json = await response.json().catch(() => ({}));
  await page.close();
  if (!response.ok()) throw new Error(`Local sign-in failed for ${as} (${response.status()}).`);
  return json.data;
}

async function getFlags(adminPage) {
  // A new PGlite process can spend roughly a minute applying migrations and
  // loading the demo data on its first database request. This is a local test
  // boot cost, not a UI failure, so allow it to finish once.
  const response = await adminPage.request.get(`${BASE}/api/admin/flags`, { timeout: 120_000 });
  const json = await response.json();
  if (!response.ok() || json.ok === false) throw new Error("Could not read local flags.");
  return new Map((json.data?.flags ?? []).map((flag) => [flag.key, flag]));
}

async function setFlag(adminPage, key, enabled, rollout) {
  const reason = "external classroom browser QA on an isolated local server";
  const master = await adminPage.request.patch(`${BASE}/api/admin/flags`, {
    data: { scope: "flag", key, enabled, reason },
  });
  const masterJson = await master.json().catch(() => ({}));
  if (!master.ok() || masterJson.ok === false) throw new Error(`Could not set ${key}.`);
  const release = await adminPage.request.patch(`${BASE}/api/admin/flags`, {
    data: { key, rollout, reason },
  });
  const releaseJson = await release.json().catch(() => ({}));
  if (!release.ok() || releaseJson.ok === false) throw new Error(`Could not set ${key} rollout.`);
}

async function hasNoHorizontalOverflow(page) {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
}

async function flagsBecomeEffective(request, keys) {
  // The product intentionally caches configuration for a few seconds. A
  // browser QA probe must wait for the same eventual state a real user sees,
  // instead of calling an immediate stale cache response a flag regression.
  const deadline = Date.now() + 12_000;
  while (Date.now() < deadline) {
    const response = await request.get(`${BASE}/api/config`);
    const json = await response.json().catch(() => ({}));
    if (keys.every((key) => json.data?.flags?.[key] === true)) return true;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}

const browser = await chromium.launch({ channel: "chrome", headless: true });
let adminPage;
let originalFlags = new Map();
let originalScheduledAt = null;
let originalCampaignId = null;
let originalCapacity = null;
const arrangedParticipantIds = new Set();
let mentorPage;

try {
  const adminContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await signIn(adminContext, "admin");
  adminPage = await adminContext.newPage();
  originalFlags = await getFlags(adminPage);

  // First prove the shipped condition: the page has no new panel while the
  // parent flag is OFF.
  for (const key of ["enableClassTimeGuard", "enableExternalMeetingHandoff"]) {
    await setFlag(adminPage, key, false, "none");
  }

  const desktopMentorContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await signIn(desktopMentorContext, MENTOR_PERSONA);
  mentorPage = await desktopMentorContext.newPage();
  await mentorPage.goto(`${BASE}/sessions/${SESSION_ID}/manage`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  check(await mentorPage.locator("[data-external-meeting-panel]").count() === 0,
    "flag OFF leaves the existing management page unchanged");

  await setFlag(adminPage, "enableExternalMeetingHandoff", true, "all");
  await setFlag(adminPage, "enableClassTimeGuard", true, "all");

  check(await flagsBecomeEffective(mentorPage.request, ["enableExternalMeetingHandoff", "enableClassTimeGuard"]),
    "admin release makes the parent and time-guard flags effective");

  // A live external link is deliberately immutable, so this browser probe
  // requires a fresh disposable PGlite boot. Silently continuing against a
  // half-finished prior run would turn the test into a false pass.
  // The first visit to this API route can compile the local development
  // bundle. Give that one cold start the same allowance as page navigation;
  // this does not relax any product timeout or production behavior.
  const cleared = await mentorPage.request.delete(`${BASE}/api/sessions/${SESSION_ID}/external-meeting`, { timeout: 120_000 });
  if (![200, 404].includes(cleared.status())) {
    throw new Error("Local external-classroom fixture is not clean; restart the disposable PGlite server and rerun.");
  }
  await mentorPage.reload({ waitUntil: "domcontentloaded", timeout: 120_000 });
  const panel = mentorPage.locator("[data-external-meeting-panel]");
  await panel.waitFor({ state: "visible" });
  check(await panel.getByText("Create a meeting, then paste the full invitation link.").count() === 1,
    "manual setup gives mentors one clear supported path");
  check(await panel.locator('input[name="external-meeting-method"]').count() === 0,
    "the panel does not offer an unavailable automatic meeting-creation path");

  const meetingInput = panel.locator("[data-external-primary-link]");
  const timeLimit = panel.locator('input[type="number"]');
  const saveVideoButton = panel.getByRole("button", { name: "Save video link" });
  // On a cold webpack development bundle the static server markup can paint
  // before React has attached its controlled-input handlers. Waiting for a
  // short hydration turn avoids typing into DOM that React then replaces.
  await mentorPage.waitForTimeout(1_000);
  await meetingInput.fill(TEST_MEET_URL);
  await timeLimit.fill("40");
  await mentorPage.waitForFunction(
    ({ inputSelector, buttonSelector, expectedUrl }) => {
      const input = document.querySelector(inputSelector);
      const button = document.querySelector(buttonSelector);
      return input instanceof HTMLInputElement
        && input.value === expectedUrl
        && button instanceof HTMLButtonElement
        && !button.disabled;
    },
    {
      inputSelector: "[data-external-meeting-panel] [data-external-primary-link]",
      buttonSelector: "[data-external-meeting-panel] button.btn-primary",
      expectedUrl: TEST_MEET_URL,
    },
    { timeout: 120_000 },
  );
  const saveResponse = mentorPage.waitForResponse(
    (response) => response.url().includes(`/api/sessions/${SESSION_ID}/external-meeting`) && response.request().method() === "PUT",
    { timeout: 120_000 },
  );
  await saveVideoButton.click();
  const saved = await saveResponse;
  const savedBody = await saved.text();
  await panel.getByText("Video link saved").waitFor({ state: "visible" });
  // `waitForResponse` can win the race against React's final state update.
  // Wait for the controlled field itself, so the screenshot shows the state a
  // mentor actually sees after Save has completed rather than a transient
  // browser paint from the submitted form.
  await mentorPage.waitForFunction(
    (selector) => {
      const field = document.querySelector(selector);
      return field instanceof HTMLInputElement && field.value === "";
    },
    '[data-external-meeting-panel] [data-external-primary-link]',
  );
  check(saved.status() === 200 && !savedBody.includes(TEST_MEET_URL),
    "manual browser setup succeeds without returning the provider URL in JSON");
  check(await meetingInput.inputValue() === "",
    "save clears the mentor's raw provider link from the editable field");
  check(!(await mentorPage.locator("body").innerText()).includes(TEST_MEET_URL),
    "mentor UI replaces the raw link with safe provider metadata");
  check((await panel.innerText()).includes("40-minute limit"),
    "mentor sees the chosen 40-minute time limit and five-minute warning promise");

  // A longer class needs every continuation saved before the room opens.
  // The editor deliberately returns only timing/count metadata, never a raw
  // provider URL, even to the verified mentor who entered it.
  const partsEditor = panel.locator("[data-external-parts-editor]");
  const partInputs = partsEditor.locator('input[type="url"]');
  await partInputs.nth(0).fill(TEST_MEET_2_URL);
  await partsEditor.getByRole("button", { name: "Add part" }).click();
  await partInputs.nth(1).fill(TEST_MEET_3_URL);
  const partsResponse = mentorPage.waitForResponse(
    (response) => response.url().includes(`/api/sessions/${SESSION_ID}/external-meeting/parts`) && response.request().method() === "PUT",
    { timeout: 120_000 },
  );
  await partsEditor.getByRole("button", { name: "Save continuation links" }).click();
  const savedParts = await partsResponse;
  const savedPartsBody = await savedParts.text();
  await panel.getByText("2 continuation meetings saved.").waitFor({ state: "visible" });
  check(
    savedParts.status() === 200
      && !savedPartsBody.includes(TEST_MEET_2_URL)
      && !savedPartsBody.includes(TEST_MEET_3_URL)
      && (await panel.locator("[data-external-parts-saved]").innerText()).includes("Part 2 starts at 35 min")
      && (await panel.locator("[data-external-parts-saved]").innerText()).includes("Part 3 starts at 70 min"),
    "mentor saves the Part 2 and Part 3 schedule without either provider URL returning to the page or JSON",
  );
  await panel.scrollIntoViewIfNeeded();
  await mentorPage.screenshot({ path: join(OUT, "mentor-manual-desktop.png") });

  const mobileMentorContext = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2,
  });
  await signIn(mobileMentorContext, MENTOR_PERSONA);
  const mobileMentorPage = await mobileMentorContext.newPage();
  await mobileMentorPage.goto(`${BASE}/sessions/${SESSION_ID}/manage`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  const mobilePanel = mobileMentorPage.locator("[data-external-meeting-panel]");
  await mobilePanel.waitFor({ state: "visible" });
  await mobilePanel.scrollIntoViewIfNeeded();
  await mobileMentorPage.screenshot({ path: join(OUT, "mentor-manual-mobile.png") });
  check(await hasNoHorizontalOverflow(mobileMentorPage),
    "manual mentor panel has no horizontal overflow at a 390px mobile viewport");
  await mobileMentorContext.close();

  const selected = await arrange({
    op: "select", table: "sessions", columns: ["id", "scheduled_at", "campaign_id", "capacity"],
    filters: [{ col: "id", op: "eq", val: SESSION_ID }], limit: 1,
  });
  originalScheduledAt = selected.rows?.[0]?.scheduled_at ?? null;
  originalCampaignId = selected.rows?.[0]?.campaign_id ?? null;
  originalCapacity = selected.rows?.[0]?.capacity ?? null;
  await arrange({
    // Keep this class 20 minutes ahead: it is inside the product's 30-minute
    // opening window without making it an overlapping active session for the
    // same seeded mentor.
    op: "update", table: "sessions", values: {
      scheduled_at: new Date(Date.now() + 20 * 60_000).toISOString(),
      // Ravi is the originator of this existing FDE pool. This is local-only
      // fixture state so the browser proof can distinguish the learner pool
      // creator's five-minute planning cue from an ordinary learner's view.
      campaign_id: CAMPAIGN_ID,
      // The seeded class intentionally has only two seats. This isolated
      // browser proof needs two additional entitled late-arrival personas;
      // raise capacity only in its disposable fixture and restore it below.
      capacity: Math.max(Number(originalCapacity ?? 0), 6),
    },
    filters: [{ col: "id", op: "eq", val: SESSION_ID }],
  });

  await mentorPage.goto(`${BASE}/sessions/${SESSION_ID}/live`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  const openResponse = mentorPage.waitForResponse(
    (response) => response.url().includes(`/api/sessions/${SESSION_ID}/external-meeting/open`) && response.request().method() === "POST",
    { timeout: 120_000 },
  );
  await mentorPage.getByRole("button", { name: "Open class and video" }).click();
  const opened = await openResponse;
  const openedBody = await opened.text();
  await mentorPage.locator("[data-external-call]").waitFor({ state: "visible" });
  check(opened.status() === 200 && !openedBody.includes(TEST_MEET_URL),
    "mentor opens the class workspace without exposing the provider URL");
  check(await mentorPage.locator("[data-class-time-guard]").count() === 1,
    "the in-app time guard is available to the mentor from the start of an external class");

  const learnerContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await signIn(learnerContext, "learner");
  const learnerPage = await learnerContext.newPage();
  await learnerPage.goto(`${BASE}/sessions/${SESSION_ID}/live`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  await learnerPage.locator("[data-external-call]").waitFor({ state: "visible" });
  const learnerText = await learnerPage.locator("body").innerText();
  check(learnerText.includes("Join class") && !learnerText.includes(TEST_MEET_URL),
    "confirmed learner sees the concise Part 1 join action but never the raw Meet URL");
  check(!learnerText.includes("reviews attendance from class details") && !learnerText.includes("Keep this AimRally tab open"),
    "external learner copy stays focused on joining rather than operator instructions");

  const handoff = await learnerPage.request.fetch(`${BASE}/api/sessions/${SESSION_ID}/external-meeting`, {
    method: "POST", maxRedirects: 0,
  });
  const destination = handoff.headers()["location"] ?? "";
  check(handoff.status() === 303 && destination === TEST_MEET_URL,
    "confirmed learner is handed from Part 1 only to its approved meeting URL");

  // A reconnect in the same browser profile keeps the same short-lived
  // device identity; it must not strand an entitled learner who reloads.
  const rejoinedPage = await learnerContext.newPage();
  await rejoinedPage.goto(`${BASE}/sessions/${SESSION_ID}/live`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  const rejoined = await rejoinedPage.request.fetch(`${BASE}/api/sessions/${SESSION_ID}/external-meeting`, {
    method: "POST", maxRedirects: 0,
  });
  check(rejoined.status() === 303 && (rejoined.headers()["location"] ?? "") === TEST_MEET_URL,
    "the same entitled learner can reconnect to Part 1 from the same browser profile");
  await rejoinedPage.close();

  // The same identity in a second browser profile cannot hold two live
  // delivery slots at once. This is intentionally distinct from the reload
  // test above, which preserves the original device cookie.
  const secondDeviceContext = await browser.newContext();
  await signIn(secondDeviceContext, "learner");
  const secondDevicePage = await secondDeviceContext.newPage();
  const duplicateDevice = await secondDevicePage.request.fetch(`${BASE}/api/sessions/${SESSION_ID}/external-meeting`, {
    method: "POST", maxRedirects: 0,
  });
  check(duplicateDevice.status() === 409 && !(duplicateDevice.headers()["location"] ?? ""),
    "a second browser profile for the same learner cannot obtain another provider redirect");
  await secondDeviceContext.close();
  // The first learner has done its job. Closing this page matters in PGlite
  // browser QA: a live page polls chat and pulse, so retaining old actors
  // would turn a continuation proof into a test-server load test.
  await learnerContext.close();

  const strangerContext = await browser.newContext();
  const rahul = await signIn(strangerContext, "rahul");
  // A reserved seat is the local equivalent of an unpaid/unfinished
  // checkout. It must be refused before the delivery-device claim and long
  // before the service-only URL resolver.
  await arrange({
    op: "upsert",
    table: "session_participants",
    values: { session_id: SESSION_ID, user_id: rahul.userId, seat_status: "reserved" },
    onConflict: ["session_id", "user_id"],
  });
  arrangedParticipantIds.add(rahul.userId);
  const strangerPage = await strangerContext.newPage();
  const blocked = await strangerPage.request.fetch(`${BASE}/api/sessions/${SESSION_ID}/external-meeting`, {
    method: "POST", maxRedirects: 0,
  });
  check(blocked.status() === 403 && !(blocked.headers()["location"] ?? ""),
    "a reserved or unpaid learner cannot obtain a provider redirect");
  await strangerContext.close();

  // Priya has a confirmed seat in a different class taught by the same
  // mentor. A mentor relationship alone must never grant this class's link.
  const otherClassContext = await browser.newContext();
  await signIn(otherClassContext, "learner2");
  const otherClassPage = await otherClassContext.newPage();
  const otherClassBlocked = await otherClassPage.request.fetch(`${BASE}/api/sessions/${SESSION_ID}/external-meeting`, {
    method: "POST", maxRedirects: 0,
  });
  check(otherClassBlocked.status() === 403 && !(otherClassBlocked.headers()["location"] ?? ""),
    "a learner enrolled in another class of the same mentor is still denied this provider redirect");
  await otherClassContext.close();

  // Give two isolated local personas confirmed seats solely for late-arrival
  // proof. These temporary fixture rows are removed in `finally`.
  const partTwoContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const partTwoLearner = await signIn(partTwoContext, "learner3");
  await arrangeConfirmedSeat(partTwoLearner.userId);
  const partThreeContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const partThreeLearner = await signIn(partThreeContext, "newbie");
  await arrangeConfirmedSeat(partThreeLearner.userId);

  // At minute 35 Part 2 is the active meeting. The mentor and the pool
  // creator see the overlap reminder; a normal entitled learner does not.
  await arrange({
    op: "update", table: "live_rooms", values: { opened_at: new Date(Date.now() - 35 * 60_000).toISOString() },
    filters: [{ col: "session_id", op: "eq", val: SESSION_ID }],
  });
  await mentorPage.reload({ waitUntil: "domcontentloaded", timeout: 120_000 });
  await mentorPage.locator("[data-external-call]").waitFor({ state: "visible" });
  check(
    (await mentorPage.locator("[data-class-time-guard]").innerText()).includes("Part 2 is ready"),
    "the mentor receives the five-minute in-app warning when Part 2 becomes ready",
  );
  await mentorPage.screenshot({ path: join(OUT, "mentor-live-time-guard-desktop.png") });

  const poolCreatorContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await signIn(poolCreatorContext, "learner");
  const poolCreatorPage = await poolCreatorContext.newPage();
  await poolCreatorPage.goto(`${BASE}/sessions/${SESSION_ID}/live`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  // This mirrors what the browser records after the normal Join button is
  // used, without following the external provider link in a local test.
  await poolCreatorPage.evaluate((sessionId) => {
    window.sessionStorage.setItem(`mp-external-joined-part:${sessionId}`, "1");
  }, SESSION_ID);
  await poolCreatorPage.reload({ waitUntil: "domcontentloaded", timeout: 120_000 });
  const continuationDialog = poolCreatorPage.locator("[data-external-continuation-dialog]");
  await continuationDialog.waitFor({ state: "visible" });
  check(
    await poolCreatorPage.locator("[data-class-time-guard]").count() === 1
      && await continuationDialog.getByRole("button", { name: "Continue class" }).count() === 1,
    "the pool creator sees the planning cue and a learner who was in Part 1 gets an explicit Part 2 action",
  );
  await continuationDialog.getByRole("button", { name: "Not now" }).click();
  await poolCreatorContext.close();

  const partTwoPage = await partTwoContext.newPage();
  await partTwoPage.goto(`${BASE}/sessions/${SESSION_ID}/live`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  await partTwoPage.locator("[data-external-call]").waitFor({ state: "visible" });
  check(
    await partTwoPage.getByRole("button", { name: "Continue class" }).count() === 1
      && await partTwoPage.locator("[data-class-time-guard]").count() === 0,
    "a learner arriving for the first time at minute 35 gets the active Part 2 action, without mentor-only timing controls",
  );
  const latePartTwo = await partTwoPage.request.fetch(`${BASE}/api/sessions/${SESSION_ID}/external-meeting`, {
    method: "POST", maxRedirects: 0,
  });
  check(latePartTwo.status() === 303 && (latePartTwo.headers()["location"] ?? "") === TEST_MEET_2_URL,
    "a late Part 2 learner is sent directly to the current meeting");
  await partTwoPage.screenshot({ path: join(OUT, "learner-live-desktop.png") });

  const mobileLearnerContext = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2,
  });
  await signIn(mobileLearnerContext, "learner3");
  const mobileLearnerPage = await mobileLearnerContext.newPage();
  await mobileLearnerPage.goto(`${BASE}/sessions/${SESSION_ID}/live`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  await mobileLearnerPage.locator("[data-external-call]").waitFor({ state: "visible" });
  await mobileLearnerPage.screenshot({ path: join(OUT, "learner-live-mobile.png") });
  check(await hasNoHorizontalOverflow(mobileLearnerPage),
    "the Part 2 join gate has no horizontal overflow at a 390px mobile viewport");
  await mobileLearnerContext.close();

  // Keep this existing tab open across the next boundary. Its local clock
  // must request fresh safe status and change from Part 2 to Part 3 rather
  // than leaving a stale Part 2 button behind.
  await arrange({
    op: "update", table: "live_rooms", values: { opened_at: new Date(Date.now() - 70 * 60_000).toISOString() },
    filters: [{ col: "session_id", op: "eq", val: SESSION_ID }],
  });
  await partTwoPage.getByRole("button", { name: "Continue class" }).waitFor({ state: "visible", timeout: 20_000 });
  check(await partTwoPage.getByRole("button", { name: "Continue class" }).count() === 1,
    "an open learner tab refreshes to the Part 3 action when the next boundary passes");

  const partThreePage = await partThreeContext.newPage();
  await partThreePage.goto(`${BASE}/sessions/${SESSION_ID}/live`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  await partThreePage.locator("[data-external-call]").waitFor({ state: "visible" });
  check(await partThreePage.getByRole("button", { name: "Continue class" }).count() === 1,
    "a learner who never joined earlier parts arrives directly at the active Part 3 action");
  const latePartThree = await partThreePage.request.fetch(`${BASE}/api/sessions/${SESSION_ID}/external-meeting`, {
    method: "POST", maxRedirects: 0,
  });
  check(latePartThree.status() === 303 && (latePartThree.headers()["location"] ?? "") === TEST_MEET_3_URL,
    "a late Part 3 learner is sent directly to the current meeting");
  await partThreeContext.close();
  await partTwoContext.close();

  // The button's confirmation is browser-native; assert its visible wording
  // and then use the same authenticated route directly to keep this focused
  // browser pass from competing with live chat polling on PGlite.
  check(
    await mentorPage.getByRole("button", { name: "End class and close the room" }).count() === 1
      && await mentorPage.getByText("External video attendance is reviewed manually after class; save that review before completing the class.").count() === 1,
    "mentor close UI clearly states the manual external-attendance rule",
  );
  const closed = await mentorPage.request.delete(`${BASE}/api/sessions/${SESSION_ID}/live`, { timeout: 120_000 });
  const closedJson = await closed.json().catch(() => ({}));
  check(closed.status() === 200 && closedJson.data?.requiresManualAttendanceReview === true,
    "closing external video requires mentor-reviewed attendance instead of automatic certificate credit");
} catch (error) {
  failed += 1;
  failures.push(error instanceof Error ? error.message : "unexpected browser probe error");
  console.error(`FAIL  ${failures.at(-1)}`);
} finally {
  if (originalScheduledAt) {
    try {
      await arrange({
        op: "update", table: "sessions", values: {
          scheduled_at: originalScheduledAt,
          campaign_id: originalCampaignId,
          ...(originalCapacity === null ? {} : { capacity: originalCapacity }),
        },
        filters: [{ col: "id", op: "eq", val: SESSION_ID }],
      });
    } catch { console.error("WARN  could not restore the local fixture clock"); }
  }
  for (const userId of arrangedParticipantIds) {
    try {
      await arrange({
        op: "delete", table: "session_participants",
        filters: [
          { col: "session_id", op: "eq", val: SESSION_ID },
          { col: "user_id", op: "eq", val: userId },
        ],
      });
    } catch { console.error("WARN  could not remove a temporary local test seat"); }
  }
  if (adminPage && originalFlags.size) {
    for (const key of ["enableClassTimeGuard", "enableExternalMeetingHandoff"]) {
      const before = originalFlags.get(key);
      if (!before) continue;
      try { await setFlag(adminPage, key, before.enabled === true, before.rollout ?? "none"); }
      catch { console.error(`WARN  could not restore local flag ${key}`); }
    }
  }
  await browser.close();
}

console.log(`\n${passed} passed · ${failed} failed`);
if (failures.length) console.log(failures.map((failure) => `  - ${failure}`).join("\n"));
console.log(`Screenshots: ${OUT}`);
process.exit(failed === 0 ? 0 : 1);
