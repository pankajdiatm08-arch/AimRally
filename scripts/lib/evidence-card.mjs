/**
 * ═══════════════════════════════════════════════════════════════════════
 *  ONE EVIDENCE CARD PER TEST CASE — THE FORMAT THE OWNER APPROVED
 * ═══════════════════════════════════════════════════════════════════════
 *  Extracted from `scripts/probe-promote-channels.mjs` (4 Oct 2026), whose
 *  cards the owner asked to see for every case: a green/red PASS/FAIL header
 *  (case id, title, server, run, time), the detail bullets, each API
 *  exchange (request + pretty JSON, green when it supports the verdict), and
 *  REAL application screenshots — the same page at 390px and 1280px, side
 *  by side. Written as `NN-<slug>--pass|fail.png` in `outDir`, plus
 *  `summary.json` for the per-case results table.
 *
 *  const ev = await createEvidence({ outDir, base, cookiesFor });
 *  await ev.runCase(1, "A1", "admin-creates-place", "Admin creates a place", async () => {
 *    const r = await ev.api("POST", "/api/x", "admin", { … });
 *    const imgs = await ev.shots("admin", "/admin/x", { target: "main" });
 *    return { pass: r.status === 201, details: [`HTTP ${r.status}`], exchanges: [ev.exchange("create", r, r.status === 201)], imgs };
 *  });
 *  const { passed, failed } = await ev.close();
 *
 *  `cookiesFor(persona)` returns Playwright cookie objects — use
 *  `scripts/lib/session.mjs`, which signs in the real way on Supabase and
 *  through the dev route on local drivers. A thrown `CannotRun` stops the
 *  whole run; any other throw is that case's FAIL, never a crash.
 */
import { chromium } from "playwright";
import { mkdirSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export class CannotRun extends Error {}

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export async function createEvidence({ outDir, base, cookiesFor, runId = Math.random().toString(36).slice(2, 9), clean = true, widths = [390, 1280] }) {
  mkdirSync(outDir, { recursive: true });
  if (clean) for (const f of readdirSync(outDir)) if (/\.(png|html)$/.test(f)) unlinkSync(join(outDir, f));
  const BASE = base.replace(/\/$/, "");
  const browser = await chromium.launch();
  const cardPage = await (await browser.newContext({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 1 })).newPage();
  const contexts = new Map();
  const results = [];

  async function context(persona, width) {
    const key = `${persona ?? "anon"}@${width}`;
    if (contexts.has(key)) return contexts.get(key);
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
    if (persona) await ctx.addCookies(await cookiesFor(persona));
    contexts.set(key, ctx);
    return ctx;
  }

  /** Open a real page and wait for CONTENT, not just a status code. */
  async function openPage(persona, width, path, { waitFor = "main" } = {}) {
    const page = await (await context(persona, width)).newPage();
    const response = await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
    await page.waitForLoadState("load", { timeout: 90_000 }).catch(() => {});
    await page.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => {});
    if (waitFor) await page.waitForSelector(waitFor, { timeout: 90_000 }).catch(() => {});
    await page.waitForTimeout(900); // hydration settles before anything is clicked or shot
    return { page, status: response?.status() ?? 0 };
  }

  async function capture(page, selector) {
    const loc = selector ? page.locator(selector).first() : null;
    if (loc && (await loc.count()) > 0) {
      await loc.scrollIntoViewIfNeeded().catch(() => {});
      const box = await loc.boundingBox();
      if (box && box.height <= 2400) return loc.screenshot({ animations: "disabled" });
      if (box) {
        const scrollY = await page.evaluate(() => window.scrollY);
        return page.screenshot({ fullPage: true, animations: "disabled", clip: { x: Math.max(0, box.x), y: box.y + scrollY, width: Math.max(1, box.width), height: 2400 } });
      }
    }
    return page.screenshot({ fullPage: false, animations: "disabled" });
  }

  const shotCache = new Map();
  /**
   * The same real page at every width; `act(page, width)` may click before the shot.
   *
   * `reuse: true` serves the shot this run already took of the same persona,
   * path and target — for cases that only need to SHOW a page nothing has
   * changed since. A case that changed state must not reuse. Without `act`
   * the widths are taken in parallel; with one they stay sequential, because
   * an act that mutates (submits, toggles) would race itself.
   */
  async function shots(persona, path, { target = "main", waitFor = target, act = null, reuse = false } = {}) {
    const key = `${persona ?? "anon"}|${path}|${target}|${waitFor}`;
    if (reuse && !act && shotCache.has(key)) return shotCache.get(key);
    const one = async (width) => {
      const { page, status } = await openPage(persona, width, path, { waitFor });
      try {
        if (act) await act(page, width);
        return { label: `${width}px · ${persona ?? "signed out"} · ${path} · HTTP ${status}`, buf: await capture(page, target), width: width <= 430 ? width : 860 };
      } finally {
        await page.close();
      }
    };
    const out = [];
    if (act) for (const width of widths) out.push(await one(width));
    else out.push(...(await Promise.all(widths.map(one))));
    if (!act) shotCache.set(key, out);
    return out;
  }

  /** A JSON request as `persona`, keeping what the card needs to show it. */
  async function api(method, path, persona, body) {
    const cookie = persona ? (await cookiesFor(persona)).map((c) => `${c.name}=${c.value}`).join("; ") : "";
    const r = await fetch(`${BASE}${path}`, {
      method, headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { method, path, persona, status: r.status, json, text };
  }

  const exchange = (label, res, ok) => ({
    label,
    request: `${res.method} ${res.path}${res.persona ? ` as ${res.persona}` : " (signed out)"}`,
    response: `${res.status}\n${res.json ? JSON.stringify(res.json, null, 2) : String(res.text ?? "").slice(0, 3000)}`,
    ok,
  });

  async function writeCard({ n, slug, id, title, pass, details, imgs, exchanges }) {
    const verdict = pass ? "pass" : "fail";
    const file = join(outDir, `${String(n).padStart(3, "0")}-${slug}--${verdict}.png`);
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>
      body{font:14px/1.45 system-ui,Segoe UI,Arial,sans-serif;margin:0;padding:20px;background:#f6f7f9;color:#111;width:1320px}
      header{border-radius:12px;padding:14px 18px;margin-bottom:14px;color:#fff}
      header.pass{background:#137333}header.fail{background:#b3261e}
      header h1{margin:0;font-size:20px}header p{margin:4px 0 0;opacity:.9}
      ul.d{margin:0 0 14px;padding-left:18px}ul.d li{margin:2px 0}
      .ex{background:#fff;border:1px solid #ddd;border-radius:10px;padding:10px 12px;margin-bottom:10px}
      .ex h3{margin:0 0 6px;font-size:14px}
      pre{white-space:pre-wrap;word-break:break-word;background:#f0f2f5;border-radius:8px;padding:8px;margin:4px 0;font-size:12px;max-height:420px;overflow:hidden}
      pre.bad{background:#fde7e7}pre.ok{background:#e6f4ea}
      .shots{display:flex;gap:16px;align-items:flex-start;flex-wrap:wrap}
      figure{margin:0;background:#fff;border:1px solid #ddd;border-radius:10px;padding:8px}
      figcaption{font-size:12px;color:#555;margin-bottom:6px}
      figure img{display:block;max-height:2600px;object-fit:cover;object-position:top}
    </style></head><body>
      <header class="${verdict}"><h1>${esc(id)} · ${esc(title)} — ${verdict.toUpperCase()}</h1><p>${esc(BASE)} · run ${esc(runId)} · ${esc(new Date().toISOString())}</p></header>
      ${details.length ? `<ul class="d">${details.map((d) => `<li>${esc(d)}</li>`).join("")}</ul>` : ""}
      ${exchanges.map((e) => `<section class="ex"><h3>${esc(e.label)}</h3><pre>${esc(e.request)}</pre><pre class="${e.ok ? "ok" : "bad"}">${esc(e.response)}</pre></section>`).join("")}
      <div class="shots">${imgs.map((s) => `<figure><figcaption>${esc(s.label)}</figcaption><img src="data:image/png;base64,${s.buf.toString("base64")}" style="width:${s.width}px"></figure>`).join("")}</div>
    </body></html>`;
    try {
      await cardPage.setContent(html, { waitUntil: "load" });
      await cardPage.screenshot({ path: file, fullPage: true });
    } catch (e) {
      writeFileSync(file.replace(/\.png$/, ".html"), html);
      console.error(`      (card not rendered: ${e.message}; wrote the HTML instead)`);
    }
    return file;
  }

  async function runCase(n, id, slug, title, body) {
    let outcome;
    try {
      outcome = await body();
    } catch (e) {
      if (e instanceof CannotRun) throw e;
      outcome = { pass: false, details: [`threw: ${e?.stack ?? e}`.slice(0, 900)], imgs: [], exchanges: [] };
    }
    const details = outcome.details ?? [];
    const file = await writeCard({ n, slug, id, title, pass: Boolean(outcome.pass), details, imgs: outcome.imgs ?? [], exchanges: outcome.exchanges ?? [] });
    results.push({ n, id, slug, title, pass: Boolean(outcome.pass), details, file, ...(outcome.meta ?? {}) });
    console.log(`  ${outcome.pass ? "PASS" : "FAIL"}  ${String(id).padEnd(5)} ${title}${outcome.pass || !details.length ? "" : `\n              ${details.join("\n              ")}`}`);
    return Boolean(outcome.pass);
  }

  async function close() {
    const passed = results.filter((r) => r.pass).length;
    writeFileSync(join(outDir, "summary.json"), JSON.stringify({ base: BASE, runId, at: new Date().toISOString(), passed, failed: results.length - passed, results }, null, 2));
    await browser.close().catch(() => {});
    return { passed, failed: results.length - passed, results };
  }

  return { runCase, shots, openPage, api, exchange, close, browser, results };
}
