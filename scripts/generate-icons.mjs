/**
 * ═══════════════════════════════════════════════════════════════════════
 *  RASTER ICONS FROM `public/icon.svg`
 * ═══════════════════════════════════════════════════════════════════════
 *  `npm run icons` — regenerate after editing the SVG. Committed output, so
 *  a normal install and build need neither this script nor sharp.
 *
 *  ⚠️  DECLARING AN SVG ICON DOES NOT STOP BROWSERS ASKING FOR THE OLD ONES.
 *
 *      `layout.tsx` declares `/icon.svg` and that is what a modern tab shows.
 *      Browsers still request `/favicon.ico` unprompted, and iOS Safari still
 *      requests `/apple-touch-icon.png` and
 *      `/apple-touch-icon-precomposed.png` — it ignores the manifest AND an
 *      SVG when picking a home-screen icon. All three 404'd, which is the
 *      four "Failed to load resource: 404" console errors that were the last
 *      ones left in the journey suite.
 *
 *      Cosmetic in effect, but not in cost: a console that always has errors
 *      in it is a console nobody reads, and these four were the noise a real
 *      error would have hidden behind.
 *
 *  ⚠️  ICO IS BUILT BY HAND BECAUSE SHARP CANNOT WRITE IT.
 *
 *      libvips has no ICO encoder. An ICO is a 6-byte header, one 16-byte
 *      directory entry per image, then the payloads — and since Vista a
 *      payload may be a whole PNG rather than a raw DIB. Every browser in
 *      use reads that form, so the file below is a real ICO container around
 *      sharp's PNG, not a PNG with the extension changed.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";

const root = join(import.meta.dirname, "..");
const svg = await readFile(join(root, "public", "icon.svg"));

const png = (size) => sharp(svg, { density: 384 }).resize(size, size).png({ compressionLevel: 9 }).toBuffer();

/** 180×180 is what iOS wants; it downscales for every smaller slot itself. */
const apple = await png(180);
await writeFile(join(root, "public", "apple-touch-icon.png"), apple);
/**
 * iOS asks for `-precomposed` FIRST and falls back to the plain name, so
 * shipping only one still leaves a 404 in the log. Same bytes: "precomposed"
 * only ever meant "do not add the old gloss-and-rounded-corners effect",
 * which iOS stopped applying in iOS 7.
 */
await writeFile(join(root, "public", "apple-touch-icon-precomposed.png"), apple);

/**
 * 32×32 for the .ico. A single size is deliberate — the SVG covers every
 * modern surface, and this file exists only for the unprompted
 * `/favicon.ico` request, where 32px is what gets used.
 */
const ico32 = await png(32);

const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0); // reserved
header.writeUInt16LE(1, 2); // type: 1 = icon
header.writeUInt16LE(1, 4); // image count

const entry = Buffer.alloc(16);
entry.writeUInt8(32, 0);              // width
entry.writeUInt8(32, 1);              // height
entry.writeUInt8(0, 2);               // palette size: 0 = not paletted
entry.writeUInt8(0, 3);               // reserved
entry.writeUInt16LE(1, 4);            // colour planes
entry.writeUInt16LE(32, 6);           // bits per pixel
entry.writeUInt32LE(ico32.length, 8); // payload size
entry.writeUInt32LE(22, 12);          // payload offset: 6 + 16

await writeFile(join(root, "public", "favicon.ico"), Buffer.concat([header, entry, ico32]));

console.log(`  public/favicon.ico                       ${22 + ico32.length} bytes`);
console.log(`  public/apple-touch-icon.png              ${apple.length} bytes`);
console.log(`  public/apple-touch-icon-precomposed.png  ${apple.length} bytes`);
