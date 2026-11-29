#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  ONE PAGE TO BROWSE EVERY SCREENSHOT, BEFORE / EXISTING / NEW
 * ═══════════════════════════════════════════════════════════════════════
 *  Writes `screenshots/index.html`: every folder under `screenshots/` that
 *  holds PNGs, grouped the way the owner asked to compare them —
 *
 *    Before        screenshots/before/**          (earlier runs, for comparison)
 *    New features  screenshots/new-features/**    (one folder per feature)
 *    Existing      everything else                 (devices, journeys, monkey,
 *                                                   the app on Supabase QA)
 *
 *  A file named `…--pass.png` / `…--fail.png` is counted as such; anything
 *  else is "photographed" (the curated device screens carry no verdict in
 *  their name — their checks are in the run log). Thumbnails lazy-load, so
 *  the page opens instantly even with a thousand images. Read-only: it
 *  moves, renames and deletes nothing.
 *
 *  Usage: node scripts/screenshots-index.mjs
 */
import { existsSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

const ROOT = "screenshots";
if (!existsSync(ROOT)) { console.error("  no screenshots/ folder"); process.exit(2); }

/** Every directory that directly contains at least one PNG. */
function walk(dir, out = []) {
  const entries = readdirSync(dir, { withFileTypes: true });
  const pngs = entries.filter((e) => e.isFile() && e.name.toLowerCase().endsWith(".png")).map((e) => e.name).sort();
  if (pngs.length) out.push({ dir, pngs });
  for (const e of entries) if (e.isDirectory()) walk(join(dir, e.name), out);
  return out;
}

const folders = walk(ROOT).map((f) => {
  const rel = relative(ROOT, f.dir).split(sep).join("/");
  const group = rel.startsWith("before") ? "Before" : rel.startsWith("new-features") ? "New features" : "Existing functionality";
  const pass = f.pngs.filter((n) => /--pass\.png$/i.test(n)).length;
  const fail = f.pngs.filter((n) => /--fail\.png$/i.test(n)).length;
  const newest = Math.max(...f.pngs.map((n) => statSync(join(f.dir, n)).mtimeMs));
  return { rel, group, pngs: f.pngs, pass, fail, other: f.pngs.length - pass - fail, newest };
});

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const when = (ms) => new Date(ms).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) + " IST";
const ORDER = ["New features", "Existing functionality", "Before"];

const totals = ORDER.map((g) => {
  const fs = folders.filter((f) => f.group === g);
  return { g, n: fs.reduce((a, f) => a + f.pngs.length, 0), pass: fs.reduce((a, f) => a + f.pass, 0), fail: fs.reduce((a, f) => a + f.fail, 0) };
});

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Screenshots — index</title>
<style>
 body{font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;margin:0;color:#1d1d2b;background:#f8f8fb}
 header{padding:24px 28px;background:#fff;border-bottom:1px solid #e3e3ee} h1{margin:0 0 6px;font-size:22px}
 main{padding:20px 28px 60px} h2{margin:28px 0 8px;font-size:18px} .muted{color:#5b5b70}
 .sum{display:flex;gap:12px;flex-wrap:wrap;margin-top:10px} .sum div{background:#f1f1f8;border-radius:10px;padding:8px 12px}
 details{background:#fff;border:1px solid #e3e3ee;border-radius:12px;margin:10px 0;padding:10px 14px}
 summary{cursor:pointer;font-weight:600} .tag{display:inline-block;border-radius:999px;padding:1px 8px;font-size:12px;margin-left:6px}
 .p{background:#e3f4ea;color:#14532d}.f{background:#fde7e7;color:#8a1c1c}.o{background:#eef0f6;color:#3b3b55}
 .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:10px;margin-top:12px}
 figure{margin:0} img{width:100%;height:140px;object-fit:cover;object-position:top;border:1px solid #e3e3ee;border-radius:8px;background:#fff}
 figcaption{font-size:11px;word-break:break-all;color:#5b5b70} figure.fail img{outline:3px solid #d93636}
</style></head><body>
<header><h1>Screenshots</h1>
<p class="muted">Generated ${esc(when(Date.now()))}. "Before" holds the earlier runs kept for comparison — see <a href="before/README.md">before/README.md</a> for their dates. Click a folder to open it; failed shots are outlined in red.</p>
<div class="sum">${totals.map((t) => `<div><b>${esc(t.g)}</b>: ${t.n} images${t.pass + t.fail ? ` · ${t.pass} pass · ${t.fail} fail` : ""}</div>`).join("")}</div>
</header><main>
${ORDER.map((g) => {
  const fs = folders.filter((f) => f.group === g).sort((a, b) => a.rel.localeCompare(b.rel));
  if (!fs.length) return "";
  return `<h2>${esc(g)}</h2>` + fs.map((f) => `<details${f.fail ? " open" : ""}><summary>${esc(f.rel)} <span class="muted">— ${f.pngs.length} images, newest ${esc(when(f.newest))}</span>${f.pass ? `<span class="tag p">${f.pass} pass</span>` : ""}${f.fail ? `<span class="tag f">${f.fail} fail</span>` : ""}${f.other ? `<span class="tag o">${f.other} photographed</span>` : ""}</summary>
<div class="grid">${f.pngs.map((n) => `<figure${/--fail\.png$/i.test(n) ? ' class="fail"' : ""}><a href="${esc(encodeURI(f.rel + "/" + n))}" target="_blank" rel="noopener"><img loading="lazy" src="${esc(encodeURI(f.rel + "/" + n))}" alt=""></a><figcaption>${esc(n)}</figcaption></figure>`).join("")}</div></details>`).join("");
}).join("\n")}
</main></body></html>`;

writeFileSync(join(ROOT, "index.html"), html);
for (const t of totals) console.log(`  ${t.g.padEnd(24)} ${String(t.n).padStart(5)} images  ${t.pass} pass  ${t.fail} fail`);
console.log(`\n  wrote ${join(ROOT, "index.html")} (${folders.length} folders)\n`);
