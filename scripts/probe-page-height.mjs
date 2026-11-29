/**
 * ═══════════════════════════════════════════════════════════════════════
 *  NO PAGE MAY BE A HUNDRED SCREENS TALL
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  WHY THIS EXISTS. `/admin/flags` measured **52,157px on desktop and
 *      82,156px on a Pixel 5** — 162 flag cards rendered at once, roughly a
 *      hundred phone screens of scrolling to reach the last category. An
 *      external review reported 226,053px on the phone, higher because it
 *      predates the reserved-block collapse: that fix helped and did not
 *      solve it.
 *
 *  ⚠️  NOTHING WAS MISSING FROM THE PAGE. Search, a category select, seven
 *      quick filters, a pinned incident section and collapsible groups were
 *      all already built. The groups simply started OPEN — every affordance
 *      for shortening the page existed and none of it applied until the
 *      operator clicked. **The default was the bug**, which is the same
 *      shape as `__reserved__` saying "collapsed by default" in its own
 *      comment while the set started empty.
 *
 *  ⚠️  IT ASSERTS BOTH DIRECTIONS, or it would pass on a console that shows
 *      nothing. A short page is worthless if it is short because it is
 *      broken — `/admin/flags` once photographed "0 of 0" and every check
 *      was happy. So: collapsed by default AND a search must OPEN the
 *      groups, AND clearing it must close them again, AND the pinned
 *      incident rows must be present with zero clicks.
 *
 *  ⚠️  MEASURE AFTER THE ROWS ARENDERED. The console fetches its flags
 *      client-side; measuring on `domcontentloaded` reported 1,087px with
 *      0 rows on desktop while the same code reported 82,156px on a phone.
 *      Two contradictory readings of one page, purely from when the ruler
 *      was applied.
 *
 *  Run `npm run dev:pglite` first.
 */
import { chromium, devices } from "playwright";

const B = process.env.BASE_URL ?? "http://127.0.0.1:3000";

let pass = 0, fail = 0;
const findings = [];
const ok = (label, cond, detail = "") => {
  if (cond) { pass++; console.log(`  ✓ ${label}`); }
  else {
    fail++;
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
    findings.push(`${label}${detail ? ` — ${detail}` : ""}`);
  }
};

/**
 * The browser refuses a screenshot past 32767px, which makes that the hard
 * ceiling — past it the sweep can only ever photograph the top of the page.
 * 20000px is the SOFT limit used here: about 25 phone screens, already
 * generous for an operator console, and it leaves headroom so a page does
 * not become unphotographable through ordinary growth.
 */
const CAPTURE_CEILING = 32767;
const SOFT_LIMIT = 20000;

const PAGES = [
  { path: "/admin/flags", persona: "admin", rows: "[data-flag-row]" },
  { path: "/admin/test-lab", persona: "admin" },
  { path: "/admin/verifications", persona: "admin" },
  { path: "/discover", persona: "learner" },
  { path: "/search?q=bpsc", persona: "learner" },
  { path: "/mentor/demand", persona: "dual" },
];

const PROFILES = [
  { name: "desktop", opts: { viewport: { width: 1440, height: 900 } } },
  { name: "Pixel 5", opts: devices["Pixel 5"] },
];

const browser = await chromium.launch();

console.log("\n═══ No page is a hundred screens tall ═══\n");

for (const profile of PROFILES) {
  console.log(`${profile.name}:`);
  for (const p of PAGES) {
    const ctx = await browser.newContext(profile.opts);
    try {
      const signin = await ctx.request.post(`${B}/api/dev/mock-signin`, { data: { as: p.persona } });
      if (!signin.ok()) { ok(`  ${p.path} signs in`, false, `HTTP ${signin.status()}`); continue; }

      const page = await ctx.newPage();
      const res = await page.goto(`${B}${p.path}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
      if (p.rows) await page.waitForSelector(p.rows, { timeout: 20_000 }).catch(() => {});
      await page.waitForTimeout(1800);

      const h = await page.evaluate(() => document.documentElement.scrollHeight);
      ok(`  ${p.path.padEnd(22)} ${String(h).padStart(6)}px`,
        res?.status() === 200 && h > 0 && h <= SOFT_LIMIT,
        h > CAPTURE_CEILING
          ? `past the ${CAPTURE_CEILING}px capture ceiling — unphotographable`
          : `over the ${SOFT_LIMIT}px soft limit`);
    } finally {
      await ctx.close();
    }
  }
  console.log("");
}

/* ── The console is short because it is COLLAPSED, not because it is empty ── */
for (const profile of PROFILES) {
  console.log(`${profile.name} — the flag console's default is a choice, not an accident:`);
  const ctx = await browser.newContext(profile.opts);
  try {
    await ctx.request.post(`${B}/api/dev/mock-signin`, { data: { as: "admin" } });
    const page = await ctx.newPage();
    await page.goto(`${B}/admin/flags`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.waitForSelector("[data-flag-row]", { timeout: 20_000 }).catch(() => {});
    await page.waitForTimeout(1800);

    const read = () => page.evaluate(() => ({
      h: document.documentElement.scrollHeight,
      rows: document.querySelectorAll("[data-flag-row]").length,
      saysClosed: document.body.innerText.includes("Groups are closed"),
      total: Number(/of (\d+) controls/.exec(document.body.innerText)?.[1] ?? 0),
    }));

    const closed = await read();
    ok(`  it still KNOWS about every control (${closed.total})`, closed.total > 100,
      "a console that loaded nothing would pass every height check ever written");
    ok(`  the pinned incident rows are there with no clicks (${closed.rows})`,
      closed.rows > 0, "collapsing must not hide the answer to 'what can hurt payments now'");
    ok(`  it says the groups are closed`, closed.saysClosed,
      "a collapsed group reads as an empty one unless the page says otherwise");

    await page.fill('input[aria-label="Search release controls"]', "payout");
    await page.waitForTimeout(900);
    const searched = await read();
    ok(`  a search OPENS the groups (${closed.rows} → ${searched.rows} rows)`,
      searched.rows > closed.rows && !searched.saysClosed,
      "somebody who typed a query must not then have to expand groups");

    await page.fill('input[aria-label="Search release controls"]', "");
    await page.waitForTimeout(900);
    const cleared = await read();
    ok(`  clearing it closes them again (${cleared.rows} rows, ${cleared.h}px)`,
      cleared.rows === closed.rows && cleared.h === closed.h,
      "the default has to be reachable again without a reload");

    const headings = page.locator('section > button[aria-expanded="false"]');
    const n = await headings.count();
    ok(`  there are collapsed groups to open (${n})`, n > 0,
      "zero would mean nothing was collapsed, so the height win came from somewhere else");
    if (n > 0) {
      await headings.first().click();
      await page.waitForTimeout(700);
      const opened = await read();
      ok(`  opening one expands it (${cleared.rows} → ${opened.rows} rows) and stays photographable (${opened.h}px)`,
        opened.rows > cleared.rows && opened.h <= CAPTURE_CEILING);
    }
  } finally {
    await ctx.close();
  }
  console.log("");
}

await browser.close();

console.log(`  ${fail === 0 ? "PASS" : "FAIL"} — ${pass} passed, ${fail} failed\n`);
if (findings.length) {
  console.log("  findings:");
  for (const f of findings) console.log(`    · ${f}`);
  console.log("");
}
process.exit(fail === 0 ? 0 : 1);
