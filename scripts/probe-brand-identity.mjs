/**
 * Does a runtime rebrand reach EVERY mark surface, and does a configured
 * logo actually render?
 *
 * ⚠️  THE FLAG BEING ON PROVES NOTHING. `runtime_branding` SEEDS EMPTY.
 *
 *     An enabled flag over zero rows resolves to the compiled brand and
 *     renders perfectly — which is exactly why "the header reads
 *     activeBrand" was mistaken for "runtime branding works" while the
 *     footer, the social card and the copyright line stayed compiled. So
 *     this probe requires a ROW to be present and asserts that the new
 *     name reaches the header AND the footer in the same response.
 *
 *     Arrange with the branding rows set (see the report), then:
 *       node scripts/probe-brand-identity.mjs [url]
 */
import { chromium } from "playwright";

const URL = process.argv[2] ?? "http://127.0.0.1:3000/";
const EXPECT_NAME = process.argv[3] ?? "Vidya Setu";
const EXPECT_MARK = process.argv[4] ?? "VS";

const pass = [];
const fail = [];
const check = (ok, label, detail) => (ok ? pass : fail).push(detail ? `${label} — ${detail}` : label);

const browser = await chromium.launch();
const page = await browser.newPage();
const consoleErrors = [];
page.on("pageerror", (e) => consoleErrors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });

await page.goto(URL, { waitUntil: "networkidle", timeout: 60_000 });

const header = (await page.locator("header").first().innerText()).trim();
const footer = (await page.locator("footer").first().innerText()).trim();

check(header.includes(EXPECT_NAME), "the HEADER carries the runtime name",
  JSON.stringify(header.slice(0, 60)));
check(footer.includes(EXPECT_NAME), "the FOOTER carries the runtime name too",
  footer.includes(EXPECT_NAME) ? "yes" : JSON.stringify(footer.slice(0, 120)));

/* The copyright line is its own read of the brand and was compiled. */
check(/©\s*\d{4}\s*/.test(footer) && footer.includes(`${EXPECT_NAME}. All rights reserved`),
  "the footer COPYRIGHT line carries the runtime name");

/* The disclaimer must still name who is disclaiming, under the new name. */
check(footer.includes(`${EXPECT_NAME} does not guarantee`),
  "the disclaimer names the RUNTIME brand as its subject");

/* ── the logo ──────────────────────────────────────────────────────────── */
const logos = page.locator("header img, footer img");
const logoCount = await logos.count();
const loaded = await page.evaluate(() => {
  const imgs = [...document.querySelectorAll("header img, footer img")];
  return imgs.map((i) => ({ src: i.getAttribute("src"), w: i.naturalWidth, h: i.naturalHeight }));
});
check(logoCount > 0, "a configured logo renders as an <img> on a mark surface",
  `${logoCount} found: ${JSON.stringify(loaded)}`);
check(loaded.length > 0 && loaded.every((l) => l.w > 0 && l.h > 0),
  "and the bytes actually loaded (naturalWidth > 0), so it is not a broken image",
  JSON.stringify(loaded));
check(loaded.every((l) => (l.src ?? "").startsWith("/api/storage/local") || /token=|X-Amz|sign/i.test(l.src ?? "")),
  "the logo is served through a SIGNED storage URL, not a stored URL",
  JSON.stringify(loaded.map((l) => (l.src ?? "").slice(0, 48))));

/* The lettermark must be GONE where the logo took its place — otherwise
   both render and the identity is doubled. */
const headerHtml = await page.locator("header").first().innerHTML();
check(!headerHtml.includes(`>${EXPECT_MARK}<`),
  "the lettermark tile is replaced by the logo, not shown beside it");

check(consoleErrors.length === 0, "no console errors",
  consoleErrors.slice(0, 3).join(" | ") || "clean");

await browser.close();
for (const p of pass) console.log(`PASS ${p}`);
for (const f of fail) console.log(`FAIL ${f}`);
console.log(`\nbrand identity: ${pass.length}/${pass.length + fail.length}`);
process.exit(fail.length === 0 ? 0 : 1);
