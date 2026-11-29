/**
 * Does the "here to learn or to teach?" prompt appear for a brand-new
 * account, and stay out of the way for everybody else?
 *
 * ⚠️  MUST run a browser. The component reads `localStorage` in an effect and
 *     renders nothing until it has, so the prompt is absent from the SERVER
 *     HTML by design. A plain `fetch` reports "not shown" for everybody and
 *     tells you nothing — which is exactly what the first version of this
 *     probe did.
 */
import { chromium } from "playwright";

const B = process.env.PROBE_BASE ?? "http://127.0.0.1:3100";
const MARK = "What brings you here?";

const cookiesFor = async (as) => {
  const r = await fetch(`${B}/api/dev/mock-signin`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ as }),
  });
  return (r.headers.getSetCookie?.() ?? []).map((line) => {
    const [pair] = line.split(";");
    const i = pair.indexOf("=");
    return { name: pair.slice(0, i), value: pair.slice(i + 1), domain: "127.0.0.1", path: "/" };
  });
};

const browser = await chromium.launch({ headless: true });

/**
 * `newbie` is Meera — the persona that exists precisely because every other
 * one is richly populated. `learner` (Ravi) has completed onboarding.
 * `gita` is an active partner and has already answered the question.
 */
const cases = [
  ["newbie", "brand-new account", true],
  ["learner", "onboarded learner", false],
  ["gita", "active partner", false],
];

for (const [persona, label, expected] of cases) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.addCookies(await cookiesFor(persona));
  const page = await ctx.newPage();
  await page.goto(`${B}/discover`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2500);
  const text = await page.locator("body").innerText();
  const shown = text.includes(MARK);
  console.log(
    `  ${persona.padEnd(9)} ${label.padEnd(24)} shown: ${String(shown).padEnd(6)} ` +
      (shown === expected ? "as expected" : "*** WRONG ***"),
  );
  if (shown) {
    console.log(`             learn choice: ${text.includes("I want to learn")}   teach choice: ${text.includes("I want to teach")}`);
    console.log(`             /join/mentor link: ${await page.locator('a[href="/join/mentor"]').count()}`);

    // Dismissal must stick across a reload — otherwise it nags forever.
    await page.getByRole("button", { name: /dismiss this welcome prompt/i }).click();
    await page.waitForTimeout(400);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForTimeout(2000);
    const after = await page.locator("body").innerText();
    console.log(`             still gone after dismiss + reload: ${!after.includes(MARK)}`);
  }
  await ctx.close();
}

// Signed out: there is no account to ask about.
{
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${B}/discover`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2000);
  const shown = (await page.locator("body").innerText()).includes(MARK);
  console.log(`  ${"anon".padEnd(9)} ${"signed out".padEnd(24)} shown: ${String(shown).padEnd(6)} ${shown ? "*** WRONG ***" : "as expected"}`);
  await ctx.close();
}

await browser.close();
