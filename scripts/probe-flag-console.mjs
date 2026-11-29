/**
 * Does the restructured flag console actually work in a browser?
 *
 * A console that typechecks can still render an empty list, drop a flag, or
 * lose the tabs. The question this answers is the one the restructure exists
 * for: can an operator find what can hurt payments right now WITHOUT
 * scanning 173 rows?
 */
import { chromium } from "playwright";

const B = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 140)));
page.on("console", (m) => { if (m.type() === "error" && !/404|Failed to load resource/i.test(m.text())) errors.push(m.text().slice(0, 140)); });

await ctx.request.post(`${B}/api/dev/mock-signin`, { data: { as: "admin" } });
const res = await page.goto(`${B}/admin/flags`, { waitUntil: "domcontentloaded", timeout: 90000 });
await page.locator("article.card").first().waitFor({ state: "attached", timeout: 90000 });
/*
 * ⚠️  GROUPS START CLOSED NOW, AND THIS PROBE PREDATED THAT.
 *
 *     The console was changed so every operator group is collapsed on load
 *     ("Groups are closed — open one, or search to filter across all of
 *     them"), leaving only the pinned "Live and consequential" cards — 11, not
 *     the 100+ this probe waited for. It timed out at 90s on 2 and 3 Oct and
 *     read as a broken console. It is not: 157 of 181 controls are listed
 *     behind the group buttons. So open every closed group the way an
 *     operator would, then assert the full list is reachable.
 */
await page.getByText(/controls shown/).first().waitFor({ state: "visible", timeout: 90000 });
// Click the FIRST closed toggle until none remain — each click removes one
// from the set, so iterating a snapshot by index runs off the end.
const closedToggle = page.locator('section button[aria-expanded="false"]');
for (let guard = 0; guard < 40 && (await closedToggle.count()) > 0; guard++) {
  await closedToggle.first().click();
}
await page.waitForFunction(() => document.querySelectorAll("article.card").length > 100, null, { timeout: 90000 });

let pass = 0, fail = 0;
const ok = (label, cond, detail = "") => {
  if (cond) { pass++; console.log(`  ✓ ${label}`); }
  else { fail++; console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`); }
};

ok("the console loads", res?.status() === 200, `got ${res?.status()}`);

const text = () => page.locator("body").innerText().then((t) => t.replace(/\s+/g, " "));
let t = await text();

console.log("\n1. The pinned incident view");
ok("a 'Live and consequential' section exists", /Live and consequential/i.test(t));
ok("…and says it ignores the filters", /regardless of the filters/i.test(t));

console.log("\n2. Operator groups, money first");
const moneyAt = t.indexOf("Payments & money");
const experimentsAt = t.indexOf("Experiments");
ok("a 'Payments & money' group exists", moneyAt > -1);
ok("money sorts before experiments", moneyAt > -1 && (experimentsAt === -1 || moneyAt < experimentsAt),
  `money at ${moneyAt}, experiments at ${experimentsAt}`);

console.log("\n3. Reserved flags are separated and labelled");
ok("a 'Not connected / reserved' section exists", /Not connected \/ reserved/i.test(t));
ok("…with the explicit no-effect sentence",
  /Changing these values currently has no product effect/i.test(t));

console.log("\n4. Effective state is on the row");
const livePills = await page.locator("span").filter({ hasText: /live ·/i }).count();
ok("rows carry a live on/off pill", livePills > 0, `${livePills} pills`);

console.log("\n5. The new filters are present and work");
for (const label of ["Effective ON", "High risk", "Changed in 7 days", "Audience pinned", "Parent-suppressed", "Not connected"]) {
  ok(`filter "${label}" exists`, (await page.getByRole("button", { name: label, exact: true }).count()) > 0);
}
const before = await page.locator("article.card").count();
await page.getByRole("button", { name: "High risk", exact: true }).click();
await page.waitForTimeout(1200);
const after = await page.locator("article.card").count();
ok("filtering genuinely narrows the list", after < before && after > 0, `${before} -> ${after} — must shrink, and not to nothing`);

console.log("\n6. Learning tracks and platform policies are separate tabs");
for (const label of ["Features", "Learning tracks", "Platform policies"]) {
  ok(`tab "${label}" exists`, (await page.getByRole("button", { name: label, exact: true }).count()) > 0);
}
await page.getByRole("button", { name: "Learning tracks", exact: true }).click();
await page.waitForTimeout(1200);
t = await text();
ok("tracks tab shows the catalogue", /absent/i.test(t) && /track/i.test(t));
ok("…and NO retention control", !/Notification retention/i.test(t));
ok("…and NO idle timeout control", !/Idle session timeout/i.test(t));

await page.getByRole("button", { name: "Platform policies", exact: true }).click();
await page.waitForTimeout(1200);
t = await text();
ok("policies tab has notification retention", /Notification retention/i.test(t));
ok("…and the idle session timeout", /Idle session timeout/i.test(t));
ok("…and the auto-split bounds", /auto-split/i.test(t));
ok("…and says these are not learner choices", /learner-facing choice/i.test(t));

console.log(`\n  console errors: ${errors.length}`);
errors.slice(0, 3).forEach((e) => console.log(`    ${e}`));

await browser.close();
console.log(`\n  ${fail === 0 && errors.length === 0 ? "PASS" : "FAIL"} — ${pass} passed, ${fail} failed, ${errors.length} console error(s)\n`);
process.exit(fail === 0 && errors.length === 0 ? 0 : 1);
