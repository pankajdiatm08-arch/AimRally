/**
 * Does the brand typeface actually apply, and does it have REAL tabular
 * figures?
 *
 * Both questions are asked of a real browser against the real dev server,
 * because neither can be answered by reading the source:
 *
 *   · "It compiled" is not "it runs". A `next/font` attempt on 29 Sep 2026
 *     passed `npm run build` (webpack) and answered 500 on every page under
 *     Turbopack. So this drives `npm run dev`.
 *
 *   · `font-variant-numeric: tabular-nums` is a REQUEST. A face without a
 *     `tnum` feature ignores it silently and every price column in the
 *     product stays misaligned, with nothing anywhere reporting a problem.
 *     So this MEASURES digit advance widths rather than trusting a
 *     specimen page or a foundry's description.
 *
 * The authority for "which font actually painted this text" is Chrome's
 * `CSS.getPlatformFontsForNode`, not `getComputedStyle().fontFamily` — the
 * latter reports what was ASKED FOR and is identical whether the file
 * loaded or 404'd.
 *
 *   node scripts/measure-brand-font.mjs [url] [--family "Anek Latin"] [--file anek-latin]
 *
 *   `--file` is the woff2 stem: `<stem>-var.woff2` (latin) and
 *   `<stem>-ext-var.woff2` (latin-ext, which carries ₹). Defaults are the
 *   previous face, Inter, so an old invocation still measures what it did.
 */
import { chromium } from "playwright";

const argOf = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const URL = process.argv.slice(2).find((a) => a.startsWith("http")) ?? "http://127.0.0.1:3000/";
const EXPECTED = argOf("family") ?? "Inter";
const STEM = argOf("file") ?? "inter-latin";

const pass = [];
const fail = [];
const note = [];
const check = (ok, label, detail) => (ok ? pass : fail).push(detail ? `${label} — ${detail}` : label);

const browser = await chromium.launch();
const page = await browser.newPage();

/** Every font file the page asked for, with its status. */
const fontRequests = [];
page.on("response", (r) => {
  if (/\.woff2?(\?|$)/i.test(r.url())) fontRequests.push({ url: r.url(), status: r.status() });
});
const consoleErrors = [];
page.on("pageerror", (e) => consoleErrors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });

await page.goto(URL, { waitUntil: "networkidle", timeout: 60_000 });
await page.evaluate(() => document.fonts.ready);

/* ─── 1. the file was served ──────────────────────────────────────────── */
const served = fontRequests.filter((r) => r.url.includes(`${STEM}-var`));
check(served.length > 0, "the latin woff2 was requested",
  served.length ? `${served.length} request(s), status ${served.map((s) => s.status).join("/")}` : "NOT REQUESTED");
check(served.every((r) => r.status === 200), "the latin woff2 returned 200",
  served.map((s) => s.status).join("/") || "n/a");

/* ─── 2. the face is registered and loaded ───────────────────────────── */
const faceLoaded = await page.evaluate((f) => document.fonts.check(`16px "${f}"`), EXPECTED);
check(faceLoaded, `document.fonts.check reports "${EXPECTED}" available`);

/* ─── 3. it actually PAINTED the body text ───────────────────────────── */
const client = await page.context().newCDPSession(page);
await client.send("DOM.enable");
await client.send("CSS.enable");

async function platformFonts(selector) {
  const { root } = await client.send("DOM.getDocument");
  const { nodeId } = await client.send("DOM.querySelector", { nodeId: root.nodeId, selector });
  if (!nodeId) return null;
  const { fonts } = await client.send("CSS.getPlatformFontsForNode", { nodeId });
  return fonts;
}

/* A probe element, so the measurement is about a known string rather than
   whatever copy happens to be on the landing page today. */
await page.evaluate(() => {
  const host = document.createElement("div");
  host.id = "font-probe";
  host.style.cssText = "position:fixed;left:-9999px;top:0;font-size:100px;";
  host.innerHTML = `
    <span id="probe-body">Handgloves</span>
    <span id="probe-rupee">₹</span>
    <span id="probe-tab"  style="font-variant-numeric:tabular-nums">0123456789</span>
    <span id="probe-prop" style="font-variant-numeric:normal">0123456789</span>`;
  document.body.appendChild(host);
});
await page.evaluate(() => document.fonts.ready);

const bodyFonts = await platformFonts("#probe-body");
// A VARIABLE face is reported by its instance name ("Anek Latin Medium"), so
// match the family as a prefix — an exact match failed a face that painted.
const isExpected = (name) => name === EXPECTED || name.startsWith(`${EXPECTED} `);
const usesInter = Boolean(bodyFonts?.some((f) => isExpected(f.familyName) && f.glyphCount > 0));
check(usesInter, `body text is actually painted with ${EXPECTED}`,
  bodyFonts ? bodyFonts.map((f) => `${f.familyName}:${f.glyphCount}`).join(", ") : "no node");

/* ─── 4. the rupee sign comes from Inter too, not the system font ────── */
const rupeeFonts = await platformFonts("#probe-rupee");
const rupeeInter = Boolean(rupeeFonts?.some((f) => isExpected(f.familyName) && f.glyphCount > 0));
check(rupeeInter, `₹ (U+20B9) is painted with ${EXPECTED}, not a fallback`,
  rupeeFonts ? rupeeFonts.map((f) => `${f.familyName}:${f.glyphCount}`).join(", ") : "no node");
const ext = fontRequests.filter((r) => r.url.includes(`${STEM}-ext-var`));
check(ext.length > 0 && ext.every((r) => r.status === 200),
  "the latin-ext woff2 (which carries ₹) was served",
  ext.map((s) => s.status).join("/") || "NOT REQUESTED");

/* ─── 5. REAL tabular figures ────────────────────────────────────────── */
const digits = await page.evaluate(() => {
  const measure = (id) => {
    const el = document.getElementById(id);
    const style = getComputedStyle(el);
    const probe = document.createElement("span");
    probe.style.cssText = `position:fixed;left:-9999px;font:${style.font};font-variant-numeric:${style.fontVariantNumeric};white-space:pre`;
    document.body.appendChild(probe);
    const widths = [];
    for (let d = 0; d <= 9; d++) {
      probe.textContent = String(d);
      widths.push(probe.getBoundingClientRect().width);
    }
    probe.remove();
    return widths;
  };
  return { tabular: measure("probe-tab"), proportional: measure("probe-prop") };
});

const spread = (w) => Math.max(...w) - Math.min(...w);
const tabSpread = spread(digits.tabular);
const propSpread = spread(digits.proportional);

check(tabSpread < 0.01,
  "under tabular-nums all ten digits share one advance width",
  `spread ${tabSpread.toFixed(4)}px at 100px (widths ${digits.tabular.map((w) => w.toFixed(2)).join("/")})`);

/* The discriminator. A monospaced face would also pass the test above
   while having no `tnum` feature at all; a real proportional face with
   real tabular figures must differ between the two modes. */
check(propSpread > 0.01,
  "and proportional digits genuinely differ, so `tnum` is a real feature",
  `proportional spread ${propSpread.toFixed(4)}px`);

/* ─── 6. the size-adjust number for the fallback face ───────────────── */
const adjust = await page.evaluate((expected) => {
  const ctx = document.createElement("canvas").getContext("2d");
  const m = (family) => {
    ctx.font = `100px ${family}`;
    const x = ctx.measureText("x");
    return {
      xHeight: x.actualBoundingBoxAscent,
      width: ctx.measureText("Handgloves 0123456789").width,
      /* `fontBoundingBox*` is the FACE's own metric, not the string's, so
         this reads Inter's hhea ascender/descender rather than guessing. */
      ascent: x.fontBoundingBoxAscent / 100,
      descent: x.fontBoundingBoxDescent / 100,
    };
  };
  const inter = m(`"${expected}"`);
  const system = m('"Segoe UI", system-ui, sans-serif');
  return { inter, system };
}, EXPECTED);
const ratio = adjust.inter.xHeight / adjust.system.xHeight;

/*
 * The line-box overrides, derived the same way `next/font` derives them:
 * take the TARGET face's ascent/descent as a fraction of its em, then
 * divide by the size-adjust factor, because `size-adjust` scales the
 * fallback's metrics along with its glyphs.
 */
note.push(
  `ascent-override ${((adjust.inter.ascent / ratio) * 100).toFixed(1)}% · ` +
  `descent-override ${((adjust.inter.descent / ratio) * 100).toFixed(1)}% ` +
  `(${EXPECTED} em-normalised ascent ${(adjust.inter.ascent * 100).toFixed(1)}%, ` +
  `descent ${(adjust.inter.descent * 100).toFixed(1)}%)`
);
note.push(
  `size-adjust for "${EXPECTED} Fallback": x-height ${EXPECTED} ${adjust.inter.xHeight.toFixed(1)}px vs system ` +
  `${adjust.system.xHeight.toFixed(1)}px at 100px  ->  ${(ratio * 100).toFixed(1)}%`
);
note.push(
  `control-string width: ${EXPECTED} ${adjust.inter.width.toFixed(1)}px vs system ${adjust.system.width.toFixed(1)}px ` +
  `(${((adjust.inter.width / adjust.system.width) * 100).toFixed(1)}%)`
);

check(consoleErrors.length === 0, "no console errors on the page",
  consoleErrors.slice(0, 3).join(" | ") || "clean");

await browser.close();

for (const p of pass) console.log(`PASS ${p}`);
for (const f of fail) console.log(`FAIL ${f}`);
for (const n of note) console.log(`NOTE ${n}`);
console.log(`\nbrand typeface: ${pass.length}/${pass.length + fail.length} at ${URL}`);
process.exit(fail.length === 0 ? 0 : 1);
