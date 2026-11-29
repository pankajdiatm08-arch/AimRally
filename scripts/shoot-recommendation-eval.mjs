/**
 * Screenshots the recommendation evaluation report — the summary, then one
 * PNG per case — straight from the file on disk (file:// URL, no server).
 *
 *   1. $env:RUN_REC_EVAL = "1"; npx vitest run src/lib/db/pglite/eval
 *   2. node scripts/shoot-recommendation-eval.mjs [--report <dir>] [--out <dir>]
 *
 * Defaults: --report reports/recommendation-eval --out screenshots/recommendation-eval.
 * Output: 00-summary.png and NN-<slug>--<hyper verdict>.png for each case.
 * The file name carries the HYPER verdict because that is the feature under
 * decision; every image shows both modes side by side.
 */
import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const argOf = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const html = resolve(argOf("report", join("reports", "recommendation-eval")), "index.html");
const out = resolve(argOf("out", join("screenshots", "recommendation-eval")));

if (!existsSync(html)) {
  console.error(`No report at ${html}. Run the evaluation first: RUN_REC_EVAL=1 npx vitest run src/lib/db/pglite/eval`);
  process.exit(1);
}
mkdirSync(out, { recursive: true });
// Stale shots from an earlier run would carry stale verdicts in their names.
for (const f of readdirSync(out)) if (f.endsWith(".png")) rmSync(join(out, f));

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1480, height: 1000 }, deviceScaleFactor: 1 });
  await page.goto(pathToFileURL(html).href, { waitUntil: "load" });

  await page.locator("#summary").screenshot({ path: join(out, "00-summary.png") });
  const sections = await page.locator("section.case").all();
  let n = 0;
  for (const section of sections) {
    const name = await section.getAttribute("data-shot");
    if (!name) continue;
    await section.scrollIntoViewIfNeeded();
    await section.screenshot({ path: join(out, name) });
    n += 1;
  }
  console.log(`[shoot-recommendation-eval] wrote 00-summary.png and ${n} case screenshots to ${out}`);
} finally {
  await browser.close();
}
