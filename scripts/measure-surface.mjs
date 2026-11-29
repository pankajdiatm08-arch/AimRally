#!/usr/bin/env node
/**
 * ===========================================================================
 *  HOW WHITE IS EACH SCREEN, ACTUALLY?
 * ===========================================================================
 *  Reads every PNG under `screenshots/` and reports two numbers per shot:
 *
 *    near-white %  pixels within a hair of pure white
 *    vivid %       pixels carrying real chroma (saturation and mid lightness)
 *
 *  !!  NEITHER NUMBER IS A VERDICT ON ITS OWN, AND THE FIRST ONE FLATTERS
 *      ANY ARGUMENT YOU WANT TO MAKE WITH IT.
 *
 *      Whitespace is most of any well-spaced page, so "93% near-white" can
 *      describe a beautifully composed screen or a dead one. It became
 *      evidence here only because a paired measurement — the luminance
 *      ratio between `--card` and `--background`, which was 1.06:1 against
 *      a ~1.10 perceptual floor — explained WHY the whiteness read as flat.
 *      Use this to rank screens for a human to look at, not to fail a build.
 *
 *  !!  A LOW VIVID SCORE IS NOT AUTOMATICALLY WRONG EITHER. A refund
 *      screen SHOULD be quiet. What matters is whether the quiet ones are
 *      quiet on purpose — which is why money screens are tagged rather
 *      than flagged.
 *
 *  Usage:
 *    node scripts/measure-surface.mjs [--top 20] [--platform desktop]
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";

const args = process.argv.slice(2);
const argOf = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const TOP = Number(argOf("top", 20));
const PLATFORM = argOf("platform", "");

/*
 * !!  DECODED IN CHROMIUM RATHER THAN WITH AN IMAGE LIBRARY.
 *
 *     `pngjs` and `sharp` are not in this tree and adding a dependency to
 *     count pixels is a poor trade. Playwright is already here, and the
 *     browser is a correct PNG decoder — so the images are drawn to a
 *     canvas and read back. Slower per file, zero new supply chain.
 */
const ROOT = join(process.cwd(), "screenshots");

/** Screens where visual weight is doing trust work, so a flat one matters more. */
const MONEY = /checkout|paid|invoice|refund|withdraw|earnings|payout|order|tranche/i;

const browser = await chromium.launch();
const page = await browser.newPage();

/**
 * Draw the PNG and read it back. Downscaled to at most 400px on the long
 * edge first: these captures run to 20,000px tall, and the PROPORTION of
 * white to colour is what matters, not per-pixel fidelity.
 */
async function analyse(file) {
  return page.evaluate(async (url) => {
    const img = new Image();
    img.src = url;
    await img.decode();

    const scale = Math.min(1, 400 / Math.max(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);
    const { data } = ctx.getImageData(0, 0, w, h);

    let total = 0, nearWhite = 0, vivid = 0, lumSum = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      total++;
      if (r > 244 && g > 244 && b > 244) nearWhite++;
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      const l = (max + min) / 2 / 255;
      const sat = max === min ? 0 : (max - min) / (255 - Math.abs(max + min - 255));
      if (sat > 0.25 && l > 0.12 && l < 0.92) vivid++;
      lumSum += (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    }
    return {
      nearWhite: (nearWhite / total) * 100,
      vivid: (vivid / total) * 100,
      meanLum: lumSum / total,
    };
    /*
     * !!  A data: URL, NOT file://. Chromium refuses to load a local file
     *     into an `Image` from an `about:blank` origin — every decode came
     *     back "EncodingError: The source image cannot be decoded", which
     *     reads like a corrupt PNG and is actually a security boundary.
     *     Handing over the bytes sidesteps the origin question entirely.
     */
  }, `data:image/png;base64,${readFileSync(file).toString("base64")}`);
}

const rows = [];
for (const platform of readdirSync(ROOT)) {
  const dir = join(ROOT, platform);
  if (!statSync(dir).isDirectory()) continue;
  if (PLATFORM && platform !== PLATFORM) continue;
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".png")) continue;
    const file = join(dir, name);
    try {
      const m = await analyse(file);
      rows.push({ label: `${platform}/${name.replace(/\.png$/, "")}`, ...m, money: MONEY.test(name) });
    } catch (e) {
      console.error(`  could not read ${platform}/${name}: ${String(e?.message).slice(0, 60)}`);
    }
  }
}

await browser.close();

if (rows.length === 0) {
  console.error("\n  no screenshots found — run `npm run shoot` first\n");
  process.exit(1);
}

const mean = (k) => rows.reduce((a, r) => a + r[k], 0) / rows.length;
console.log(`\n  ${rows.length} screenshot(s) measured\n`);
console.log(`  mean near-white  ${mean("nearWhite").toFixed(1)}%`);
console.log(`  mean vivid       ${mean("vivid").toFixed(1)}%`);
console.log(`  mean luminance   ${mean("meanLum").toFixed(3)}\n`);

const flattest = [...rows].sort((a, b) => b.nearWhite - a.nearWhite).slice(0, TOP);
console.log(`  FLATTEST ${TOP} — most near-white, least colour. Look at these first:\n`);
console.log(`  ${"near-white".padStart(10)} ${"vivid".padStart(7)}   screen`);
for (const r of flattest) {
  const tag = r.money ? "  [money]" : "";
  console.log(`  ${r.nearWhite.toFixed(1).padStart(9)}% ${r.vivid.toFixed(1).padStart(6)}%   ${r.label}${tag}`);
}

const money = rows.filter((r) => r.money).sort((a, b) => b.nearWhite - a.nearWhite);
if (money.length) {
  console.log(`\n  MONEY SCREENS (${money.length}) — where visual weight carries trust:\n`);
  for (const r of money.slice(0, 12)) {
    console.log(`  ${r.nearWhite.toFixed(1).padStart(9)}% ${r.vivid.toFixed(1).padStart(6)}%   ${r.label}`);
  }
}
console.log("");
