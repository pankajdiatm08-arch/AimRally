#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  probe:faded-controls — does any control look faded next to its peers?
 * ═══════════════════════════════════════════════════════════════════════
 *  Started from one report: the notification bell "looks faded or white".
 *  It was `border-slate-200` (1.23:1 on white) beside two controls using
 *  `border-input` (~3.3:1), so the one control on every screen read as
 *  disabled. The owner's follow-up was the right one — "check if this kind
 *  of issue is on other things and pages too" — and a grep cannot answer it:
 *  a faint outline is a property of the RENDERED colours (token, opacity,
 *  what sits behind it), not of any one class name. The 17 `slate-200`
 *  hits in source were all panels and badges; none was a control.
 *
 *  So this renders every static page (plus the main dynamic ones) as the
 *  persona who would really see it, and for every visible, enabled control
 *  measures what a person actually sees:
 *
 *    FIELD     input/select/textarea whose boundary (border or fill) is
 *              under 3:1 against what is behind it — WCAG 1.4.11. A field
 *              you cannot see the edge of is a field you cannot find.
 *    ICON      an icon-only control whose glyph is under 3:1 (1.4.11).
 *    TEXT      an enabled control's label under 4.5:1 (3:1 if large) —
 *              1.4.3, the "greyed out but actually clickable" look.
 *    FADED     the bell's case exactly: a small control whose ONLY shape
 *              cue is a hairline under 1.5:1, with a fill the same as the
 *              page. Not a WCAG failure when the label is readable, which
 *              is why nothing caught it — it is a "looks disabled" defect.
 *
 *  Disabled controls are exempt (WCAG exempts them, and faded is correct
 *  there). Large elements (> 60,000px², i.e. cards that happen to be
 *  links) are exempt from FADED: a card's hairline is a card, not a
 *  control.
 *
 *  Findings are grouped by a class signature so one fix in one component
 *  maps to one row, with the routes it was seen on.
 *
 *  Exit 0 clean · 1 findings · 2 could not measure (server down, or zero
 *  controls measured — a sweep that saw nothing must not read as clean).
 *
 *  Usage: node scripts/probe-faded-controls.mjs [--base URL] [--width 1280]
 *         [--route <part>] [--part 1/3] [--json out.json]
 * ═══════════════════════════════════════════════════════════════════════
 */
import { chromium } from "playwright";
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const argOf = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const BASE = argOf("base", process.env.PROBE_BASE_URL ?? "http://127.0.0.1:3000");
const WIDTH = Number(argOf("width", "1280"));
const ROUTE = argOf("route", "");
const PART = argOf("part", "");
const JSON_OUT = argOf("json", "");

function staticPageRoutes(appDir = join("src", "app")) {
  const found = [];
  const walk = (abs, segs) => {
    let entries;
    try { entries = readdirSync(abs, { withFileTypes: true }); } catch { return; }
    if (entries.some((e) => e.isFile() && e.name === "page.tsx")) found.push(`/${segs.join("/")}`);
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const name = e.name;
      if (name.startsWith("_") || name.startsWith("[") || name === "api") continue;
      const isGroup = name.startsWith("(") && name.endsWith(")");
      walk(join(abs, name), isGroup ? segs : [...segs, name]);
    }
  };
  walk(appDir, []);
  return [...new Set(found.map((r) => (r === "/" ? "/" : r.replace(/\/+$/, "") || "/")))].sort();
}

/* Seeded ids — the same fixtures `shoot-screens.mjs` photographs. */
const DYNAMIC = [
  "/sessions/11111111-1111-4111-8111-000000000009",
  "/sessions/11111111-1111-4111-8111-000000000009/checkout",
  "/sessions/11111111-1111-4111-8111-000000000001",
  "/campaigns/22222222-2222-4222-8222-000000000001",
  "/mentors/00000000-0000-0000-0000-000000000002",
  "/series/55555555-5555-4555-8555-000000000001/checkout",
  "/orders/33333333-3333-4333-8333-000000000001/invoice",
];

const SIGNED_OUT = new Set(["/", "/trust", "/privacy", "/install", "/offline", "/signup", "/recover"]);
function viewerFor(route) {
  if (route === "/sales" || route.startsWith("/sales/")) return "anonymous";
  if (route === "/admin" || route.startsWith("/admin/")) return "admin";
  if (route === "/mentor" || route.startsWith("/mentor/")) return "dual";
  if (route.startsWith("/login") || route.startsWith("/join/")) return "anonymous";
  if (SIGNED_OUT.has(route)) return "anonymous";
  return "learner";
}

let routes = [...staticPageRoutes(), ...DYNAMIC];
if (ROUTE) routes = routes.filter((r) => r.includes(ROUTE));
if (PART) {
  const [k, n] = PART.split("/").map(Number);
  const size = Math.ceil(routes.length / n);
  routes = routes.slice((k - 1) * size, k * size);
}

/* Refuse to report "clean" against a server that is not there. */
try {
  const h = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(60_000) });
  if (!h.ok) throw new Error(`health ${h.status}`);
} catch (e) {
  console.error(`  cannot reach ${BASE}: ${e.message}`);
  process.exit(2);
}

/** Runs in the page. Plain JS — no closures over Node scope. */
function measure() {
  const parse = (s) => {
    const m = /rgba?\(([^)]+)\)/.exec(s || "");
    if (!m) return null;
    const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
  };
  const over = (top, under) => {
    const a = top[3];
    return [0, 1, 2].map((i) => top[i] * a + under[i] * (1 - a)).concat(1);
  };
  const lum = (c) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
  };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  /** What is painted behind `el`: composite ancestor backgrounds top-down. */
  const behind = (el) => {
    const stack = [];
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const c = parse(getComputedStyle(n).backgroundColor);
      if (c && c[3] > 0) { stack.push(c); if (c[3] >= 0.999) break; }
    }
    let acc = [255, 255, 255, 1];
    for (let i = stack.length - 1; i >= 0; i--) acc = over(stack[i], acc);
    return acc;
  };
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || Number(cs.opacity) < 0.05) return false;
    // `sr-only` until focused (the skip link): not painted, so not measured.
    if (cs.clip === "rect(0px, 0px, 0px, 0px)" || cs.clipPath === "inset(50%)") return false;
    if (el.closest("[aria-hidden='true'],[inert]")) return false;
    return true;
  };
  const disabled = (el) =>
    el.disabled || el.getAttribute("aria-disabled") === "true" || !!el.closest("fieldset[disabled]");
  /*
   * Text a sighted person can see. `innerText` includes `sr-only` spans
   * (clipped to 1px, still "rendered"), and the first run reported a
   * milestone bar segment's screen-reader title as 1.23:1 text — text that is
   * never painted. Clipped or 1px-wide text is skipped.
   */
  const visibleText = (el) => {
    let out = "";
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      if (!t.textContent.trim()) continue;
      let hidden = false;
      for (let n = t.parentElement; n && n !== el.parentElement; n = n.parentElement) {
        const r = n.getBoundingClientRect();
        const c = getComputedStyle(n);
        if (r.width <= 1 || r.height <= 1 || c.clip === "rect(0px, 0px, 0px, 0px)" || c.clipPath === "inset(50%)") { hidden = true; break; }
      }
      if (!hidden) out += t.textContent;
    }
    return out.trim();
  };
  const sig = (el) => `${el.tagName.toLowerCase()}.${String(el.getAttribute("class") || "").trim().split(/\s+/).slice(0, 14).join(".")}`;
  const label = (el) => (el.getAttribute("aria-label") || el.innerText || el.getAttribute("placeholder") || el.value || "").trim().replace(/\s+/g, " ").slice(0, 40);

  const sel = "button, a[href], input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]), select, textarea, [role=button], [role=switch], [role=tab], [role=combobox]";
  const out = { measured: 0, findings: [] };
  for (const el of document.querySelectorAll(sel)) {
    if (!visible(el) || disabled(el)) continue;
    out.measured++;
    const cs = getComputedStyle(el);
    const parentBg = behind(el.parentElement || document.body);
    const ownRaw = parse(cs.backgroundColor) || [0, 0, 0, 0];
    const own = over(ownRaw, parentBg);
    const fill = ratio(own, parentBg);
    const sides = ["Top", "Right", "Bottom", "Left"].map((s) => ({ w: parseFloat(cs[`border${s}Width`]) || 0, c: parse(cs[`border${s}Color`]) }));
    const side = sides.reduce((a, b) => (b.w > a.w ? b : a));
    const hasBorder = side.w >= 1 && side.c && side.c[3] > 0.05;
    const borderC = hasBorder ? over(side.c, parentBg) : null;
    const border = hasBorder ? ratio(borderC, parentBg) : 1;
    const boundary = Math.max(fill, border);
    const tag = el.tagName.toLowerCase();
    const r = el.getBoundingClientRect();
    const area = r.width * r.height;
    const text = visibleText(el);
    const isField = tag === "input" || tag === "select" || tag === "textarea" || el.getAttribute("role") === "combobox";
    const base = { sig: sig(el), label: label(el), w: Math.round(r.width), h: Math.round(r.height) };

    if (isField && boundary < 3) {
      out.findings.push({ kind: "FIELD", ...base, value: +boundary.toFixed(2) });
      continue;
    }
    const svg = el.querySelector("svg");
    if (!isField && !text && svg) {
      const g = parse(getComputedStyle(svg).color) || parse(cs.color);
      const glyph = g ? ratio(over(g, own), own) : 21;
      if (glyph < 3) out.findings.push({ kind: "ICON", ...base, value: +glyph.toFixed(2) });
    }
    /*
     * SHAPE: no visible label and no icon, so the control IS its outline or
     * fill — and that must reach 3:1 (1.4.11). The milestone bar's "still to
     * come" segments were `bg-secondary` on a white card, 1.2:1: clickable
     * buttons drawn as near-invisible grey, reading as empty. Text and icon
     * controls are excluded — their label already identifies them.
     */
    if (!isField && !text && !svg && boundary < 3) {
      out.findings.push({ kind: "SHAPE", ...base, value: +boundary.toFixed(2) });
    }
    if (!isField && text) {
      const tc = parse(cs.color);
      // The label's own colour against the control's own fill.
      const t = tc ? ratio(over(tc, own), own) : 21;
      const px = parseFloat(cs.fontSize) || 16;
      const bold = Number(cs.fontWeight) >= 700;
      const large = px >= 24 || (bold && px >= 18.66);
      if (t < (large ? 3 : 4.5)) out.findings.push({ kind: "TEXT", ...base, value: +t.toFixed(2) });
    }
    // ≤ 64px tall: a control, not a card that happens to be a link (the
    // first run flagged an /admin index card at 481×104 — a card's hairline
    // is a card, which is what `.card` is for).
    if (!isField && hasBorder && area <= 60000 && r.height <= 64 && border < 1.5 && fill < 1.1) {
      out.findings.push({ kind: "FADED", ...base, value: +border.toFixed(2) });
    }
  }
  return out;
}

const browser = await chromium.launch();
const cookieJar = new Map();
async function contextFor(viewer) {
  const ctx = await browser.newContext({ viewport: { width: WIDTH, height: 900 } });
  if (viewer !== "anonymous") {
    if (!cookieJar.has(viewer)) {
      const res = await ctx.request.post(`${BASE}/api/dev/mock-signin`, { data: { as: viewer } });
      if (!res.ok()) throw new Error(`mock-signin as ${viewer}: ${res.status()}`);
      cookieJar.set(viewer, await ctx.cookies());
    } else {
      await ctx.addCookies(cookieJar.get(viewer));
    }
  }
  return ctx;
}

const bySig = new Map();
let measured = 0;
let pages = 0;
const unreachable = [];
const contexts = new Map();
for (const route of routes) {
  const viewer = viewerFor(route);
  if (!contexts.has(viewer)) contexts.set(viewer, await contextFor(viewer));
  const page = await contexts.get(viewer).newPage();
  try {
    const res = await page.goto(BASE + route, { waitUntil: "domcontentloaded", timeout: 120_000 });
    await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
    await page.waitForTimeout(400);
    const r = await page.evaluate(measure);
    measured += r.measured;
    pages++;
    for (const f of r.findings) {
      const key = `${f.kind} ${f.sig}`;
      const row = bySig.get(key) ?? { ...f, routes: new Set(), worst: f.value };
      row.routes.add(route);
      row.worst = Math.min(row.worst, f.value);
      bySig.set(key, row);
    }
    process.stdout.write(`  ${String(res?.status() ?? "---")} ${route.padEnd(58)} ${String(r.measured).padStart(4)} controls  ${r.findings.length} finding(s)\n`);
  } catch (e) {
    unreachable.push(`${route}: ${e.message.split("\n")[0]}`);
    process.stdout.write(`  ERR ${route}  ${e.message.split("\n")[0]}\n`);
  } finally {
    await page.close();
  }
}
await browser.close();

const rows = [...bySig.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.worst - b.worst);
console.log(`\n  ${pages} page(s), ${measured} control(s) measured at ${WIDTH}px, ${rows.length} distinct finding(s)\n`);
for (const r of rows) {
  const rs = [...r.routes];
  console.log(`  ${r.kind.padEnd(5)} ${String(r.worst).padStart(5)}:1  "${r.label}"  ${r.w}x${r.h}`);
  console.log(`        ${r.sig.slice(0, 160)}`);
  console.log(`        on ${rs.length} page(s): ${rs.slice(0, 5).join(", ")}${rs.length > 5 ? ", …" : ""}`);
}
if (unreachable.length) console.log(`\n  ${unreachable.length} page(s) could not be measured:\n    ${unreachable.join("\n    ")}`);
if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify(rows.map((r) => ({ ...r, routes: [...r.routes] })), null, 2));

if (measured === 0) { console.error("  measured zero controls — refusing to call that clean"); process.exit(2); }
process.exit(rows.length ? 1 : 0);
