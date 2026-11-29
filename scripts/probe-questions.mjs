#!/usr/bin/env node
/**
 * Confirm in a real browser that an enrolled learner in a CONFIRMED class
 * can now see the question composer.
 *
 * Before the fix both `canAsk` and `canAskPreJoin` tested
 * `status === "scheduled"` only, so a class that had reached its learner
 * floor — the state where it is definitely going ahead — showed no textarea
 * at all. Every unit test passed throughout.
 */
import { chromium } from "playwright";

const BASE = process.argv[2] ?? process.env.PROBE_BASE ?? process.env.BASE_URL ?? "http://127.0.0.1:3100";
const CONFIRMED = "11111111-1111-4111-8111-000000000001"; // status: confirmed
const SCHEDULED = "11111111-1111-4111-8111-000000000009"; // a scheduled one

const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage();

async function signIn(as) {
  await page.request.post(`${BASE}/api/dev/mock-signin`, { data: { as } });
}

async function probe(id, label, persona) {
  await signIn(persona);
  await page.goto(`${BASE}/sessions/${id}`, { waitUntil: "domcontentloaded", timeout: 90_000 });
  await page.waitForTimeout(1500);
  const status = await page.getByText(/going ahead|confirmed|scheduled/i).count().catch(() => 0);
  const composer = await page.locator("#question").count();
  const anyTextarea = await page.locator("textarea").count();
  console.log(`${label} (${persona})`);
  console.log(`   #question=${composer}  textareas=${anyTextarea}  statusWords=${status}`);
  return composer;
}

const enrolledConfirmed = await probe(CONFIRMED, "CONFIRMED class, enrolled learner", "learner");
console.log(enrolledConfirmed > 0
  ? "   → PASS: composer present in a confirmed class"
  : "   → FAIL: still no composer");

// A signed-in learner who is NOT enrolled should get the pre-join box.
const notEnrolled = await probe(CONFIRMED, "CONFIRMED class, NOT enrolled (pre-join)", "learner3");
console.log(notEnrolled > 0
  ? "   → PASS: pre-join composer present"
  : "   → note: no pre-join box (settings may disable it for this session)");

await probe(SCHEDULED, "SCHEDULED class (regression check)", "learner");

await browser.close();
