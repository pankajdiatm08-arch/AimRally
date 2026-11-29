#!/usr/bin/env node
/**
 * Does the playbook page actually render, and does every jump link land?
 *
 * A sixteen-section document with a navigation grid has one obvious failure
 * mode — an anchor that points at nothing — and it is invisible to a reader
 * until they click it. Checked here rather than trusted.
 */
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const file = pathToFileURL(resolve("docs/PLAYBOOKS.html")).href;

const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });

await page.goto(file, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(600);

let bad = 0;
const check = (label, pass, detail) => {
  console.log(`  ${pass ? "PASS" : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!pass) bad++;
};

check("no console or page errors", errors.length === 0, errors.slice(0, 2).join(" | "));
check("the title is set", (await page.title()) === "MentorPool Playbooks", await page.title());

// Every nav link must resolve to a real section.
const links = await page.$$eval("nav.roles a", (as) => as.map((a) => a.getAttribute("href")));
const missing = [];
for (const href of links) {
  const id = href.replace("#", "");
  if ((await page.locator(`#${id}`).count()) === 0) missing.push(href);
}
check(`all ${links.length} jump links land somewhere`, missing.length === 0, missing.join(", "));

const sections = await page.locator("article").count();
check("sixteen playbooks are present", sections === 16, `${sections} found`);

// Wide content must scroll inside its own box, never the page.
for (const width of [1280, 768, 375]) {
  await page.setViewportSize({ width, height: 900 });
  await page.waitForTimeout(200);
  const overflow = await page.evaluate(() =>
    Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth));
  check(`no horizontal page overflow at ${width}px`, overflow === 0, `${overflow}px`);
}

// Both themes must paint a real background rather than borrowing one.
for (const scheme of ["light", "dark"]) {
  await page.emulateMedia({ colorScheme: scheme });
  await page.waitForTimeout(150);
  const { bg, fg } = await page.evaluate(() => {
    const s = getComputedStyle(document.body);
    return { bg: s.backgroundColor, fg: s.color };
  });
  const painted = bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent";
  check(`${scheme} mode paints its own background`, painted, `${bg} on ${fg}`);
}

await browser.close();
console.log(`\n=== ${bad === 0 ? "the page is sound" : `${bad} problem(s)`} ===`);
process.exit(bad === 0 ? 0 : 1);
