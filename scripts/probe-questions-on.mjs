#!/usr/bin/env node
/**
 * Turn session questions ON, then check whether an enrolled learner in a
 * CONFIRMED class gets a composer.
 *
 * ⚠️  WHY THIS EXISTS. I diagnosed a missing question box as
 *     `status === "scheduled"` excluding `confirmed`, and changed the page.
 *     The real cause of the EMPTY SCREEN was simpler: the flag is off in
 *     this checkout's CSV, so the whole section was absent. The seed
 *     literal says `enabled: true`, but config tables are only topped up
 *     with NEW keys — an existing row keeps its on-disk value.
 *
 *     The status bug is still real: with the flag on, `confirmed` would
 *     have been refused where `scheduled` was allowed, and every other part
 *     of this codebase treats those two as one pair (see enrol.test.ts).
 *     This proves the fix rather than assuming it.
 */
import { chromium } from "playwright";

const BASE = process.argv[2] ?? process.env.PROBE_BASE ?? process.env.BASE_URL ?? "http://127.0.0.1:3100";
const CONFIRMED = "11111111-1111-4111-8111-000000000001";

async function setFlag(cookie, key, on) {
  const res = await fetch(`${BASE}/api/admin/flags`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify({
      scope: "flag", key, enabled: on,
      reason: `probing whether confirmed classes allow questions (${key})`,
    }),
  });
  const b = await res.json().catch(() => ({}));
  console.log(`  ${key} → ${on}: ${res.status} ok=${b.ok} ${b.error?.message ?? ""}`);
  return res.ok && b.ok !== false;
}

async function adminCookie() {
  const s = await fetch(`${BASE}/api/dev/mock-signin`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ as: "admin" }),
  });
  return (s.headers.getSetCookie?.() ?? []).join("; ");
}

const admin = await adminCookie();
console.log("turning questions on…");
await setFlag(admin, "enableSessionQuestions", true);
await setFlag(admin, "enablePreJoinQuestions", true);

console.log("waiting out the 30s config cache…");
await new Promise((r) => setTimeout(r, 32_000));

const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage();

async function probe(persona, label) {
  await page.request.post(`${BASE}/api/dev/mock-signin`, { data: { as: persona } });
  await page.goto(`${BASE}/sessions/${CONFIRMED}`, { waitUntil: "domcontentloaded", timeout: 90_000 });
  await page.waitForTimeout(2000);
  const section = await page.getByRole("heading", { name: /questions for the/i }).count();
  const composer = await page.locator("#question").count();
  console.log(`${label}: section=${section} composer=${composer}`);
  return { section, composer };
}

const enrolled = await probe("learner", "enrolled learner, CONFIRMED class");
const stranger = await probe("learner3", "not enrolled (pre-join), CONFIRMED class");

console.log(
  enrolled.section > 0 && enrolled.composer > 0
    ? "\nPASS — the section renders AND an enrolled learner can ask in a confirmed class"
    : enrolled.section > 0
      ? "\nSECTION renders but composer absent — the status fix did NOT take effect"
      : "\nSection still absent — flag did not apply",
);
console.log(stranger.composer > 0
  ? "PASS — a prospective joiner gets the pre-join box"
  : "note — no pre-join box for a non-enrolled learner");

// Leave the dataset as it was found.
console.log("\nrestoring flags…");
const admin2 = await adminCookie();
await setFlag(admin2, "enableSessionQuestions", false);
await setFlag(admin2, "enablePreJoinQuestions", false);

await browser.close();
