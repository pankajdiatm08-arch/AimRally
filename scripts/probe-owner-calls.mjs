#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  probe:owner-calls — THE OWNER'S 122-CASE "MASKED CALLING" SUITE (S5),
 *  RUN AGAINST THE FREE IN-APP CALLS THE OWNER CHOSE INSTEAD (229 + 240)
 * ═══════════════════════════════════════════════════════════════════════
 *  Driver-agnostic: it signs in ONLY through scripts/lib/session.mjs (the
 *  dev route locally, the real /login form on Supabase QA) and changes
 *  flags ONLY through the real admin API. Every case runs with
 *  `enableInAppCalls` OFF and ON; OFF for a call case means "the feature is
 *  absent" (no button, no watcher, 403 FEATURE_DISABLED), for a regression
 *  case the OFF-vs-ON comparison IS the check.
 *
 *  Case wording, the in-app re-wording and the removal reasons live in
 *  scripts/lib/owner-calls-cases.mjs. Real Postgres evidence (240's limits,
 *  the report rule, 1,000 rows, cascade, whole-call isolation) comes from
 *    npx vitest run src/lib/db/pglite/inAppCallsOwnerSuite.test.ts src/lib/db/pglite/inAppCalls.test.ts \
 *      src/lib/calls/stateMachine.test.ts src/lib/calls/isolation.test.ts src/lib/calls/iceConfig.test.ts \
 *      --reporter=default --reporter=json --outputFile.json=reports/owner-suites/fragments/s5-calls-vitest.json
 *  which this probe reads (and names, with its time, on every card).
 *
 *    node scripts/probe-owner-calls.mjs [baseUrl] [--only off,api,regress,main,partner,slow,avail,limits,prejoin,device,soak]
 *
 *  Writes: one card per case screenshots/new-features/owner-rec-calls/NNN-<slug>--pass|fail.png
 *  (NNN = 300 + case id; added scenarios 451+), summary-s5-calls.json, and
 *  the rows reports/owner-suites/S5-masked-calling-122.json (+ the fragment
 *  reports/owner-suites/fragments/s5-calls.json). With --only, rows for
 *  cases this run did not execute are kept from the previous file.
 *
 *  ⚠️  IT CHANGES THINGS AND PUTS THEM BACK, EVEN ON FAILURE: the two flags
 *      (rollout AND audiences, null = inherit), the partners' call switches,
 *      a block, a temporary long display name, question settings, flag
 *      overrides. It CREATES call rows (rate limits are real and persist an
 *      hour — allow an hour between full runs, or restart a local server),
 *      one reserved seat (Meera, a 15-minute hold) and three pre-join
 *      questions (Meera, Ishani) on Anita's second class.
 *
 *  Exit: 0 all executed cases pass · 1 a case failed · 2 could not run.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import os from "node:os";
import { chromium } from "playwright";
import { cookiesFor, driverOf, forget } from "./lib/session.mjs";
import { createEvidence } from "./lib/evidence-card.mjs";
import { CASES, SUITE } from "./lib/owner-calls-cases.mjs";

const argv = process.argv.slice(2);
const opt = (n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined);
const BASE = (argv.find((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--")) ?? "http://127.0.0.1:3800").replace(/\/$/, "");
const ONLY = (opt("--only") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const want = (g) => ONLY.length === 0 || ONLY.includes(g);
const ROOT = process.cwd();
const OUT = join(ROOT, "screenshots", "new-features", "owner-rec-calls");
const ROWS = join(ROOT, "reports", "owner-suites", `${SUITE}.json`);
const FRAGMENT = join(ROOT, "reports", "owner-suites", "fragments", "s5-calls.json");
const VITEST = join(ROOT, "reports", "owner-suites", "fragments", "s5-calls-vitest.json");
const FLAG = "enableInAppCalls";
const NAV_FLAG = "enableMobileBottomNav";
const REASON = "probe:owner-calls";
const SETTLE = 6_500;
const RUN = Date.now().toString(36);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const CLS = {
  main: "11111111-1111-4111-8111-000000000009",
  second: "11111111-1111-4111-8111-000000000014",
  // Anita's upcoming BPSC class with no seat for Meera; re-picked at run time (discover()).
  prejoin: "11111111-1111-4111-8111-000000000002",
  pool: "11111111-1111-4111-8111-000000000016",
  withdrawn: "11111111-1111-4111-8111-000000000002",
  refunded: "11111111-1111-4111-8111-000000000004",
  old: "11111111-1111-4111-8111-000000000003",
  noShow: "11111111-1111-4111-8111-000000000005",
  noSeat: "11111111-1111-4111-8111-000000000010",
  live: "11111111-1111-4111-8111-000000000007",
};
const POOL_CAMPAIGN = "22222222-2222-4222-8222-000000000011";
const INVITE_TOKEN = "demoinvitegathering0000000000001";
const NOBODY = "7d0a3f0e-0000-4000-8000-0000000c0de7";

/* ── results ─────────────────────────────────────────────────────────── */
const R = new Map();
function rec(id) {
  if (!R.has(id)) R.set(id, { off: null, on: null, offD: [], onD: [], ex: [], imgs: [] });
  return R.get(id);
}
/** ok: true PASS, false FAIL, null n/a. FAIL wins over PASS within a phase. */
function mark(id, phase, ok, detail, { ex = [], imgs = [] } = {}) {
  const r = rec(id);
  const s = ok === null ? "n/a" : ok ? "PASS" : "FAIL";
  const cur = r[phase];
  r[phase] = cur === "FAIL" ? "FAIL" : s === "FAIL" ? "FAIL" : cur === "PASS" && s === "n/a" ? "PASS" : s;
  if (detail) r[phase === "off" ? "offD" : "onD"].push(`${ok === null ? "n/a" : ok ? "ok" : "✗"} ${detail}`);
  r.ex.push(...ex);
  r.imgs.push(...imgs.filter((i) => i && i.buf));
}
const markMany = (ids, phase, ok, detail, more) => ids.forEach((id, i) => mark(id, phase, ok, detail, i === 0 ? more : {}));

/* ── HTTP ────────────────────────────────────────────────────────────── */
const ROLE_HINT = { dual: "mentor", mentor3: "mentor" };
const deviceJars = new Map();
async function cookieList(p) {
  if (deviceJars.has(p)) return deviceJars.get(p);
  const c = await cookiesFor(BASE, p.replace(/#.*$/, ""));
  const base = p.replace(/#.*$/, "");
  return ROLE_HINT[base] ? [...c.filter((x) => x.name !== "active_role"), { name: "active_role", value: ROLE_HINT[base], url: BASE }] : c;
}
const apiLog = [];
async function api(p, method, path, body, { headers = {} } = {}) {
  const cookie = p ? (await cookieList(p)).map((c) => `${c.name}=${c.value}`).join("; ") : "";
  const t = Date.now();
  let res;
  let text = "";
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), ...headers },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
      cache: "no-store",
      redirect: "manual",
    });
    text = await res.text();
  } catch (e) {
    return { method, path, persona: p, body, status: 0, json: null, text: String(e.message), ms: Date.now() - t };
  }
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  const out = { method, path, persona: p, body, status: res.status, json, text, ms: Date.now() - t };
  if (path.startsWith("/api/calls")) apiLog.push(out);
  return out;
}
const ex = (label, r, ok) => ({
  label,
  request: `${r.method} ${r.path} ${r.persona ? `as ${r.persona}` : "(signed out)"}${r.body !== undefined ? `\n${typeof r.body === "string" ? r.body.slice(0, 300) : JSON.stringify(r.body).slice(0, 300)}` : ""}`,
  response: `${r.status} (${r.ms} ms)\n${r.json ? JSON.stringify(r.json, null, 2) : String(r.text ?? "").slice(0, 1200)}`.slice(0, 2200),
  ok,
});
const code = (r) => r?.json?.error?.code ?? null;
const reason = (r) => r?.json?.error?.reason ?? null;
const callOf = (r) => r?.json?.data?.call ?? null;
const disabled = (r) => r?.status === 403 && code(r) === "FEATURE_DISABLED";
/** Refused at the boundary by Zod: `failValidation` answers 422. */
const invalid = (r) => r?.status === 422 && code(r) === "VALIDATION_FAILED";
const refused = (r, why) => r?.status === 403 && reason(r) === why;
const start = (p, sessionId, calleeId) => api(p, "POST", "/api/calls", calleeId === undefined ? { sessionId } : { sessionId, calleeId });
const end = (p, id) => api(p, "POST", `/api/calls/${id}/end`, { reason: "hangup" });
const poll = (p, id) => api(p, "GET", `/api/calls/${id}?since=0`);
const targets = (p, sessionId) => api(p, "GET", `/api/calls/targets?sessionId=${sessionId}`);

async function until(fn, { timeout = 30_000, every = 500 } = {}) {
  const stop = Date.now() + timeout;
  let last;
  while (Date.now() < stop) {
    last = await fn().catch(() => undefined);
    if (last) return last;
    await sleep(every);
  }
  return last;
}

/* ── flags, switches and other things put back ───────────────────────── */
const flagBefore = {};
async function flagRow(key) {
  const r = await api("admin", "GET", "/api/admin/flags");
  return (r.json?.data?.flags ?? []).find((f) => f.key === key) ?? null;
}
async function patchFlag(body) {
  const r = await api("admin", "PATCH", "/api/admin/flags", { ...body, reason: REASON });
  if (r.json?.ok !== true) throw new Error(`flag PATCH ${JSON.stringify(body)} -> ${r.status} ${r.text.slice(0, 200)}`);
}
async function remember(key) { if (!(key in flagBefore)) flagBefore[key] = await flagRow(key); }
async function callsOn() {
  await remember(FLAG);
  await patchFlag({ key: FLAG, audience: "learner", enabled: true });
  await patchFlag({ key: FLAG, audience: "mentor", enabled: true });
  await patchFlag({ key: FLAG, audience: "anonymous", enabled: false });
  await patchFlag({ key: FLAG, rollout: "all" });
  await sleep(SETTLE);
}
async function callsOff() {
  await remember(FLAG);
  await patchFlag({ key: FLAG, rollout: "none" });
  await sleep(SETTLE);
}
async function restoreFlag(key) {
  const b = flagBefore[key];
  if (!b) return;
  const rollout = ["none", "listed", "all"].includes(b.rollout) ? b.rollout : b.enabled ? "all" : "none";
  const audiences = async () => {
    for (const [a, f] of [["learner", "learnerEnabled"], ["mentor", "mentorEnabled"], ["anonymous", "anonymousEnabled"]]) {
      await patchFlag({ key, audience: a, enabled: typeof b[f] === "boolean" ? b[f] : null });
    }
  };
  if (rollout === "none") { await patchFlag({ key, rollout }); await audiences(); }
  else { await audiences(); await patchFlag({ key, rollout }); }
  const now = await flagRow(key);
  const shape = (f) => `${f?.rollout}/${f?.learnerEnabled}/${f?.mentorEnabled}/${f?.anonymousEnabled}`;
  console.log(`  restored ${key}: ${shape(now)}${shape(now) === shape(b) ? "" : `  ✗ WAS ${shape(b)} — put it back in /admin/flags`}`);
}
const prefBefore = {};
async function prefSet(p, allow) {
  if (!(p in prefBefore)) {
    const r = await api(p, "GET", "/api/calls/preference");
    prefBefore[p] = r.json?.data?.allowLearnerCalls === true;
  }
  const s = await api(p, "PUT", "/api/calls/preference", { allowLearnerCalls: allow });
  return s.json?.data?.allowLearnerCalls === allow;
}
const undo = []; // last-in first-out restorations
async function restoreAll() {
  for (const fn of undo.reverse()) await fn().catch((e) => console.error(`  !! restore step failed: ${e.message}`));
  undo.length = 0;
  for (const [p, v] of Object.entries(prefBefore)) await api(p, "PUT", "/api/calls/preference", { allowLearnerCalls: v }).catch(() => {});
  for (const key of [NAV_FLAG, FLAG]) await restoreFlag(key).catch((e) => console.error(`  !! could not restore ${key}: ${e.message}`));
}

/* ── browsers ────────────────────────────────────────────────────────── */
const MEDIA_ARGS = [
  "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--allow-loopback-in-peer-connection",
  "--disable-features=WebRtcHideLocalIpsWithMdns", "--autoplay-policy=no-user-gesture-required",
];
/** Counts every RTCPeerConnection, timer and microphone track the page makes (S5-N10/N11). */
const INIT = () => {
  if (window.__probe) return;
  const P = (window.__probe = { pcs: [], made: 0, intervals: new Set(), tracks: [] });
  const NativePC = window.RTCPeerConnection;
  if (NativePC) {
    window.RTCPeerConnection = class extends NativePC {
      constructor(...a) { super(...a); P.made += 1; P.pcs.push(new WeakRef(this)); }
    };
  }
  const si = window.setInterval.bind(window);
  const ci = window.clearInterval.bind(window);
  window.setInterval = (...a) => { const id = si(...a); P.intervals.add(id); return id; };
  window.clearInterval = (id) => { P.intervals.delete(id); return ci(id); };
  const md = navigator.mediaDevices;
  if (md?.getUserMedia) {
    const g = md.getUserMedia.bind(md);
    md.getUserMedia = async (c) => {
      if (window.__denyMic) throw new DOMException("Permission denied", "NotAllowedError");
      const s = await g(c);
      for (const t of s.getTracks()) P.tracks.push(new WeakRef(t));
      return s;
    };
  }
};
let mediaBrowser = null;
const openCtx = [];
async function ctxFor(p, { width = 1280, height = 860, mobile = false } = {}) {
  mediaBrowser ??= await chromium.launch({ args: MEDIA_ARGS });
  const context = await mediaBrowser.newContext({
    viewport: { width, height }, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile,
    permissions: ["microphone"], reducedMotion: "reduce",
  });
  if (p) await context.addCookies(await cookieList(p));
  await context.addInitScript(INIT);
  const page = await context.newPage();
  const c = { context, page, calls: [], all: [], persona: p, pages: [page] };
  const watch = (pg) => {
    pg.on("request", (q) => {
      try {
        const u = new URL(q.url());
        c.all.push({ m: q.method(), url: q.url(), t: Date.now() });
        if (u.pathname.startsWith("/api/calls")) c.calls.push({ m: q.method(), p: u.pathname, t: Date.now() });
      } catch { /* ignore */ }
    });
    pg.on("response", async (s) => {
      try {
        const u = new URL(s.url());
        if (u.pathname.startsWith("/api/calls")) apiLog.push({ method: s.request().method(), path: u.pathname, persona: p, status: s.status(), ctype: s.headers()["content-type"] ?? "", text: await s.text() });
      } catch { /* body gone */ }
    });
  };
  watch(page);
  c.newTab = async () => { const pg = await context.newPage(); watch(pg); c.pages.push(pg); return pg; };
  openCtx.push(c);
  return c;
}
async function closeCtx(c) { await c?.context.close().catch(() => {}); }
async function go(page, path) {
  const res = await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded", timeout: 120_000 }).catch(() => null);
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});
  await page.waitForSelector("main", { timeout: 60_000 }).catch(() => {});
  await page.waitForTimeout(800);
  return res?.status() ?? 0;
}
const shot = async (page, label) => {
  const vw = page.viewportSize()?.width ?? 1280;
  return { label, buf: await page.screenshot({ animations: "disabled" }).catch(() => null), width: vw <= 430 ? vw : 860 };
};
async function bothWidths(page, label) {
  const a = await shot(page, `1280px · ${label}`);
  const before = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(450);
  const b = await shot(page, `390px · ${label}`);
  if (before) await page.setViewportSize(before);
  return [a, b];
}
const pcInfo = (page) => page.evaluate(() => {
  const P = window.__probe;
  if (!P) return null;
  const pcs = P.pcs.map((r) => r.deref()).filter(Boolean);
  return {
    made: P.made, open: pcs.filter((pc) => pc.connectionState !== "closed").length,
    states: pcs.map((pc) => pc.connectionState), intervals: P.intervals.size,
    tracksLive: P.tracks.map((r) => r.deref()).filter((t) => t && t.readyState !== "ended").length, tracks: P.tracks.length,
  };
}).catch(() => null);
const phase = (page) => page.locator("[data-call-phase]").first().getAttribute("data-call-phase").catch(() => null);
const callHtml = (page) => page.evaluate(() => (document.getElementById("in-app-call-host")?.outerHTML ?? "")
  + [...document.querySelectorAll("[data-class-call-section]")].map((e) => e.outerHTML).join("")).catch(() => "");
const uiHtml = [];

/** Geometry of one control: inside the viewport, not covered, big enough, not clipped. */
async function geometry(page, locator, { insetBottom = 0 } = {}) {
  const el = locator.first();
  if ((await el.count()) === 0) return { present: false };
  await el.evaluate((e) => e.scrollIntoView({ block: "center", inline: "nearest" })).catch(() => {});
  await page.waitForTimeout(250);
  return el.evaluate((e, inset) => {
    const r = e.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const hit = document.elementFromPoint(cx, cy);
    const se = document.scrollingElement ?? document.documentElement;
    return {
      present: true, w: Math.round(r.width), h: Math.round(r.height),
      left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom),
      vw: window.innerWidth, vh: window.innerHeight,
      inside: r.left >= 0 && r.right <= window.innerWidth + 0.5 && r.top >= 0 && r.bottom <= window.innerHeight - inset + 0.5,
      covered: !(hit && (hit === e || e.contains(hit))), hitTag: hit ? `${hit.tagName.toLowerCase()}${hit.id ? `#${hit.id}` : ""}` : null,
      clipped: e.scrollWidth > e.clientWidth + 1, pageOverflow: se.scrollWidth > window.innerWidth + 1,
      label: e.getAttribute("aria-label") ?? (e.textContent ?? "").trim(),
    };
  }, insetBottom).catch((err) => ({ present: false, error: String(err) }));
}
const geoText = (name, g) => (g.present
  ? `${name}: ${g.w}x${g.h} at (${g.left},${g.top})-(${g.right},${g.bottom}) in ${g.vw}x${g.vh}; inside=${g.inside} covered=${g.covered}${g.covered ? ` by ${g.hitTag}` : ""} clipped=${g.clipped} pageOverflow=${g.pageOverflow}`
  : `${name}: not present${g.error ? ` (${g.error})` : ""}`);
const geoOk = (g, { min = 44 } = {}) => g.present && g.inside && !g.covered && !g.clipped && !g.pageOverflow && g.w >= min && g.h >= min;

/* ── comparison helpers ──────────────────────────────────────────────── */
const VOLATILE = /^(serverNow|ts|generatedAt|now|requestId|correlationId|tookMs|elapsedMs|ms)$/;
function normal(v) {
  if (Array.isArray(v)) return v.map(normal);
  if (v && typeof v === "object") {
    const o = {};
    for (const k of Object.keys(v).sort()) if (!VOLATILE.test(k)) o[k] = normal(v[k]);
    return o;
  }
  return v;
}
const same = (a, b) => a?.status === b?.status && JSON.stringify(normal(a?.json)) === JSON.stringify(normal(b?.json));
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };

/* ── phones and secrets ──────────────────────────────────────────────── */
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const ISO = /\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:?\d{2})?/g;
const MOBILE = /(?<!\d)(?:\+?91[\s-]?)?[6-9]\d{9}(?!\d)/;
function scrub(text) {
  let v = String(text ?? "");
  try {
    const j = JSON.parse(v);
    for (const s of j?.data?.signals ?? []) delete s.payload; // browser SDP/ICE: opaque, deleted at call end
    v = JSON.stringify(j);
  } catch { /* not json */ }
  return v.replace(UUID, "").replace(ISO, "");
}
function phoneFindings(label, text, phones) {
  const t = String(text ?? "");
  const found = [];
  for (const [who, p] of phones) if (p && t.includes(p.slice(-10))) found.push(`${label}: contains ${who}'s phone (…${p.slice(-4)})`);
  if (MOBILE.test(scrub(t))) found.push(`${label}: contains a phone-shaped number`);
  if (/"phone[A-Za-z]*"\s*:/.test(t)) found.push(`${label}: has a phone field`);
  return found;
}
function envLocal() {
  const p = join(ROOT, ".env.local");
  if (!existsSync(p)) return {};
  return Object.fromEntries(readFileSync(p, "utf8").split(/\r?\n/)
    .map((l) => /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(l)).filter(Boolean)
    .map((m) => [m[1], m[2].replace(/^["']|["']$/g, "").replace(/\\\$/g, "$")]));
}

/* ── static scans ────────────────────────────────────────────────────── */
function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (["node_modules", ".next"].includes(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx|sql|mjs)$/.test(name)) out.push(full);
  }
  return out;
}
const relp = (f) => relative(ROOT, f).replace(/\\/g, "/");
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'])\/\/.*$/gm, "$1").replace(/--.*$/gm, "");
const CALL_TABLES = /\b(call_sessions|call_signals|call_events|partner_call_preferences|call_settings)\b/;
const OWN = [/^src\/lib\/calls\//, /^src\/components\/calls\//, /^src\/app\/api\/calls\//, /^src\/app\/settings\/calls\//,
  /^src\/lib\/db\/repositories\/calls\.ts$/, /^src\/lib\/db\/mock\/callsRpc\.ts$/, /^src\/lib\/db\/pglite\/inAppCalls(OwnerSuite)?\.test\.ts$/,
  /^supabase\/migrations\/229_/, /^supabase\/migrations\/240_/, /^src\/lib\/db\/pglite\/searchIsolation\.test\.ts$/,
  // Not a reader either: GENERATED from the migrations' policies by
  // `npm run generate:rls-model` (and checked by `verify:rls-model`), so it
  // lists every table's RLS rules — the call tables' included. It describes
  // who may read a call row; it cannot make a call a ranking, search, sales
  // or payment signal, which is what #60/#62/#67/#68 exist to stop. The same
  // exclusion, for the same reason, as src/lib/calls/isolation.test.ts.
  /^src\/lib\/db\/mock\/rlsModel\.generated\.ts$/];
const CALL_CODE = () => [...walk(join(ROOT, "src", "lib", "calls")), ...walk(join(ROOT, "src", "components", "calls")),
  ...walk(join(ROOT, "src", "app", "api", "calls")), join(ROOT, "src", "lib", "db", "mock", "callsRpc.ts")]
  .filter((f) => existsSync(f) && !/\.test\./.test(f));
const CALL_SQL = () => readdirSync(join(ROOT, "supabase", "migrations")).filter((f) => /^(229|240)_/.test(f)).map((f) => join(ROOT, "supabase", "migrations", f));

/* ── vitest evidence ─────────────────────────────────────────────────── */
// RE-RUN, every time, before any row is written: a stored fragment from an
// earlier day is not evidence (it was read from a 7 Oct file until 10 Oct).
// `--reuse-unit` reads the last fragment instead, and every card says so.
const VITEST_FILES = ["src/lib/db/pglite/inAppCallsOwnerSuite.test.ts", "src/lib/db/pglite/inAppCalls.test.ts",
  "src/lib/calls/stateMachine.test.ts", "src/lib/calls/isolation.test.ts", "src/lib/calls/iceConfig.test.ts"];
function refreshVitest() {
  if (argv.includes("--reuse-unit")) { console.log(`  vitest: --reuse-unit, reading ${relative(ROOT, VITEST)}`); return; }
  mkdirSync(join(ROOT, "reports", "owner-suites", "fragments"), { recursive: true });
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [join(ROOT, "node_modules", "vitest", "vitest.mjs"), "run", ...VITEST_FILES.filter((f) => existsSync(join(ROOT, f))), "--reporter=json", `--outputFile=${VITEST}`],
    { cwd: ROOT, stdio: ["ignore", "ignore", "pipe"], timeout: 30 * 60_000, encoding: "utf8" });
  console.log(`  vitest: re-ran ${VITEST_FILES.length} call test files, exit ${r.status} in ${Math.round((Date.now() - t0) / 1000)} s`);
}
let vitest = { at: null, tests: [] };
function loadVitest() {
  if (!existsSync(VITEST)) return;
  try {
    const j = JSON.parse(readFileSync(VITEST, "utf8"));
    vitest.at = new Date(j.startTime ?? statSync(VITEST).mtimeMs).toISOString();
    vitest.tests = (j.testResults ?? []).flatMap((f) => (f.assertionResults ?? []).map((a) => ({
      file: relp(f.name ?? ""), name: [...(a.ancestorTitles ?? []), a.title].join(" > "), status: a.status,
    })));
  } catch { /* unreadable */ }
}
function pgliteFor(c) {
  if (!c.pglite?.length) return null;
  const lines = [];
  let ok = true;
  for (const want of c.pglite) {
    const hit = vitest.tests.find((t) => t.name.includes(want));
    if (!hit) { ok = false; lines.push(`✗ PGlite test not in the report: "${want}"`); }
    else { if (hit.status !== "passed") ok = false; lines.push(`${hit.status === "passed" ? "ok" : "✗"} PGlite ${hit.file} :: ${hit.name.slice(0, 160)} — ${hit.status}`); }
  }
  return { ok, lines };
}

/* ═══════════════════════════════════════════════════════════════════════
 *  THE RUN
 * ═══════════════════════════════════════════════════════════════════════ */
const ME = {};
const PERSONAS = ["learner", "dual", "learner2", "learner3", "newbie", "mentor3", "ishani", "admin"];
const NAME = { learner: "Ravi", dual: "Anita", learner2: "Priya", learner3: "Sunil", newbie: "Meera", mentor3: "Sanjay", ishani: "Ishani", admin: "staff" };
let ev;
let driver;
const base0 = {}; // OFF-phase baselines
const offShots = {};

const T0 = Date.now();
const step = (name) => console.log(`  … ${name} (${Math.round((Date.now() - T0) / 1000)} s)`);
async function main() {
  driver = await driverOf(BASE);
  if (driver === "unreachable") throw new Error(`${BASE} is not reachable`);
  console.log(`\n  probe:owner-calls · ${BASE} · driver=${driver} · run ${RUN}${ONLY.length ? ` · only ${ONLY.join(",")}` : ""}\n`);
  const freeGb = os.freemem() / 2 ** 30;
  console.log(`  free memory ${freeGb.toFixed(1)} GB`);

  for (const p of PERSONAS) {
    const r = await api(p, "GET", "/api/me");
    if (r.status !== 200) throw new Error(`persona ${p} cannot sign in (GET /api/me -> ${r.status})`);
    ME[p] = { id: r.json.data.user.id, phone: r.json.data.user.phone ?? null, email: r.json.data.user.email ?? null, name: r.json.data.user.fullName ?? p };
  }
  refreshVitest();
  loadVitest();
  mkdirSync(OUT, { recursive: true });
  for (const f of readdirSync(OUT)) if (/^(3|4)\d\d-/.test(f)) unlinkSync(join(OUT, f));
  ev = await createEvidence({ outDir: OUT, base: BASE, cookiesFor: (p) => cookieList(p), clean: false, runId: RUN });

  await remember(FLAG);
  await remember(NAV_FLAG);
  console.log(`  ${FLAG} before: rollout=${flagBefore[FLAG]?.rollout} learner=${flagBefore[FLAG]?.learnerEnabled} mentor=${flagBefore[FLAG]?.mentorEnabled} anonymous=${flagBefore[FLAG]?.anonymousEnabled}`);

  /* ── OFF ──────────────────────────────────────────────────────────── */
  if (want("off")) { step("offPhase"); await offPhase(); }

  /* ── ON ───────────────────────────────────────────────────────────── */
  await callsOn();
  const prefs = (await prefSet("dual", true)) && (await prefSet("mentor3", true));
  if (!prefs) throw new Error("could not switch the partners' own call switches on");
  await discover();

  if (want("regress")) { step("regressOn"); await regressOn(); }
  if (want("api")) { step("apiCases"); await apiCases(); }
  if (want("main")) { step("mainCall"); await mainCall(); }
  if (want("partner")) { step("partnerCall"); await partnerCall(); }
  if (want("slow")) { step("slowLane"); await slowLane(); }
  if (want("avail")) { step("availability"); await availability(); }
  if (want("prejoin")) { step("preJoin"); await preJoin(); }
  if (want("device")) { step("deviceCases"); await deviceCases(); }
  if (want("limits")) { step("limits"); await limits(); }
  if (want("soak")) { step("soak"); await soak(); }
  if (want("api")) { { step("scans"); await scans(); } staticCases(); }
}

/* ── discovery: the relationships the cases need, checked through the app ── */
async function discover() {
  const check = async (p, cls, partner) => {
    const t = await targets(p, cls);
    const d = t.json?.data;
    return d?.side === "learner" && d.eligible === true && (d.targets ?? []).some((x) => x.userId === ME[partner].id && x.callable);
  };
  const need = [["learner", "main", "dual"], ["learner2", "second", "dual"], ["learner3", "second", "dual"], ["learner3", "pool", "mentor3"], ["learner2", "pool", "mentor3"], ["learner", "pool", "mentor3"]];
  const all = Object.values(CLS);
  for (const [p, key, partner] of need) {
    if (await check(p, CLS[key], partner)) continue;
    let found = null;
    for (const c of all) if (await check(p, c, partner)) { found = c; break; }
    console.log(`  discovery: ${p} -> ${partner} on ${key} ${found ? `moved to ${found}` : "NOT AVAILABLE on this server"}`);
    if (found) CLS[key] = found;
  }
  /*
   * ⚠️  THE PRE-JOIN CASES (#85–#88, #90) GET THEIR OWN CLASS. They used
   *     `second`, which the call cases need SEATED (Priya and Sunil, with Anita
   *     as partner). Once the seed gave …014 to Neha (a tech class, 260), the
   *     fallback above moved `second` to the first class that fits the CALL
   *     cases — …007, which is LIVE by design — and every pre-join question was
   *     then refused SESSION_CLOSED (10 Oct). A pre-join question needs the
   *     opposite: a class not yet started, Anita's own (her question settings
   *     answer 200), with Meera holding no seat. Picked from what this server
   *     lists; the classes other cases seat people in are left out.
   */
  const taken = new Set([CLS.main, CLS.second, CLS.pool, CLS.live]);
  const listed = (await api(null, "GET", "/api/search?limit=100")).json?.data?.results ?? [];
  const candidates = [CLS.prejoin, ...listed.filter((r) => r.state !== "in_progress" && r.mentorName === ME.dual.name).map((r) => r.sessionId)]
    .filter((id, i, a) => id && !taken.has(id) && a.indexOf(id) === i);
  let pre = null;
  for (const id of candidates) {
    const settings = await api("dual", "GET", `/api/sessions/${id}/questions/settings`);
    const meera = (await targets("newbie", id)).json?.data;
    const started = listed.find((r) => r.sessionId === id)?.state === "in_progress";
    if (settings.status === 200 && !started && meera?.side !== "learner") { pre = id; break; }
  }
  console.log(`  discovery: pre-join class (Anita's, not started, Meera unseated) ${pre ?? "NOT AVAILABLE on this server"}${pre && pre !== CLS.prejoin ? ` (moved from ${CLS.prejoin ?? "none"})` : ""}`);
  CLS.prejoin = pre ?? CLS.second;
}

/* ── OFF phase: the feature is absent, and the baselines ─────────────── */
async function offPhase() {
  await callsOff();
  const reqs = {
    start: await start("learner", CLS.main),
    startPartner: await start("dual", CLS.main, ME.learner.id),
    incoming: await api("dual", "GET", "/api/calls/incoming"),
    targets: await targets("learner", CLS.main),
    prefOn: await api("dual", "PUT", "/api/calls/preference", { allowLearnerCalls: true }),
    pool: await start("learner3", CLS.pool),
  };
  const apiOff = Object.values(reqs).every(disabled);
  const L = await ctxFor("learner");
  const P = await ctxFor("dual");
  await Promise.all([go(L.page, `/sessions/${CLS.main}`), go(P.page, `/sessions/${CLS.main}`)]);
  await sleep(6_000);
  const dom = async (c) => ({
    button: await c.page.locator("[data-in-app-call-button]").count(),
    host: await c.page.locator("#in-app-call-host").count(),
    section: await c.page.locator("[data-class-call-section]").count(),
    polls: c.calls.length,
  });
  const [dl, dp] = [await dom(L), await dom(P)];
  offShots.learner = await bothWidths(L.page, "calls OFF · Ravi · his class page");
  offShots.partner = await bothWidths(P.page, "calls OFF · Anita · her class page");
  const absent = apiOff && dl.button + dl.host + dl.section + dl.polls === 0 && dp.button + dp.host + dp.section + dp.polls === 0;
  base0.generic = {
    ok: absent,
    detail: `calls OFF: POST /api/calls ${reqs.start.status} ${code(reqs.start)}, incoming ${reqs.incoming.status}, targets ${reqs.targets.status}, preference-on ${reqs.prefOn.status}; learner page button=${dl.button} host=${dl.host} /api/calls requests in 7 s=${dl.polls}; partner page section=${dp.section} host=${dp.host} requests=${dp.polls}`,
    ex: [ex("calls OFF — start refused", reqs.start, disabled(reqs.start)), ex("calls OFF — the partner's watcher", reqs.incoming, disabled(reqs.incoming))],
  };
  base0.offDom = { dl, dp };
  mark("35", "off", absent, base0.generic.detail, { ex: base0.generic.ex, imgs: [...offShots.learner, ...offShots.partner] });
  mark("S5-N2", "off", disabled(reqs.start) && disabled(reqs.targets) && disabled(reqs.incoming) && disabled(reqs.prefOn),
    `OFF: start ${reqs.start.status}, targets ${reqs.targets.status}, incoming ${reqs.incoming.status}, preference ON ${reqs.prefOn.status} — all FEATURE_DISABLED`);
  await closeCtx(L); await closeCtx(P);

  // Signed out: identity first, so 401 whatever the flag says.
  base0.anon = await signedOut();
  mark("4", "off", base0.anon.ok, base0.anon.detail, { ex: base0.anon.ex });
  mark("S5-N3", "off", base0.anon.ok, base0.anon.detail);

  await baselines();
}

async function signedOut() {
  const id = NOBODY;
  const rs = [
    await api(null, "POST", "/api/calls", { sessionId: CLS.main }),
    await api(null, "GET", "/api/calls/incoming"),
    await api(null, "GET", `/api/calls/targets?sessionId=${CLS.main}`),
    await api(null, "GET", `/api/calls/${id}?since=0`),
    await api(null, "POST", `/api/calls/${id}/signal`, { kind: "ice", payload: { candidate: "" } }),
    await api(null, "POST", `/api/calls/${id}/respond`, { action: "accept" }),
    await api(null, "POST", `/api/calls/${id}/connected`, {}),
    await api(null, "POST", `/api/calls/${id}/end`, { reason: "hangup" }),
    await api(null, "GET", "/api/calls/preference"),
    await api(null, "PUT", "/api/calls/preference", { allowLearnerCalls: false }),
  ];
  const ok = rs.every((r) => r.status === 401);
  return { ok, detail: `signed out: ${rs.map((r) => `${r.method} ${r.path.replace(id, ":id").split("?")[0]} ${r.status}`).join(" · ")}`, ex: [ex("signed out — start", rs[0], rs[0].status === 401), ex("signed out — targets", rs[2], rs[2].status === 401)] };
}

/* The same reads, OFF now and ON later. */
async function regressionReads(tag) {
  const exact = encodeURIComponent("BPSC GS foundation");
  const out = {
    searchExactRavi: await api("learner", "GET", `/api/search?q=${exact}`),
    searchExactAnon: await api(null, "GET", `/api/search?q=${exact}`),
    searchFuzzy: await api("learner", "GET", "/api/search?q=polty"),
    searchLang: await api(null, "GET", "/api/search?q=bpsc&language=hi"),
    searchPrice: await api(null, "GET", "/api/search?q=bpsc&maxPricePaise=130000"),
    searchFree: await api(null, "GET", "/api/search?q=&freeOnly=true"),
    searchVertical: await api(null, "GET", "/api/search?q=&vertical=bpsc"),
    searchAnita: await api(null, "GET", `/api/search?q=${encodeURIComponent((ME.dual.name ?? "anita").split(" ")[0])}`),
    recRavi: await api("learner", "GET", "/api/recommendations?limit=12"),
    recRaviQuery: await api("learner", "GET", "/api/recommendations?q=polity&limit=12"),
    recMeera: await api("newbie", "GET", "/api/recommendations?limit=12"),
    recSunil: await api("learner3", "GET", "/api/recommendations?limit=12"),
    opp: await api("dual", "GET", "/api/mentor/opportunities?limit=20"),
    campaign: await api(null, "GET", `/api/campaigns/${POOL_CAMPAIGN}`),
    faq: await api(null, "GET", `/api/campaigns/${POOL_CAMPAIGN}/faq`),
    invite: await api(null, "GET", `/api/invites/${INVITE_TOKEN}`),
    questions: await api("learner2", "GET", `/api/sessions/${CLS.second}/questions`),
    webhook: await api(null, "POST", "/api/payments/webhook", JSON.stringify({ event: "payment.captured", payload: { probe: RUN } }), { headers: { "x-razorpay-signature": "0".repeat(64) } }),
    leadops: await api(null, "GET", "/api/sales/leads"),
  };
  const lat = [];
  for (let i = 0; i < 5; i++) lat.push((await api(null, "GET", `/api/search?q=history&probe=${tag}${i}`)).ms);
  out.searchLatency = lat;
  const pageMs = [];
  for (let i = 0; i < 3; i++) pageMs.push((await api("learner", "GET", `/sessions/${CLS.main}`)).ms);
  out.classPageMs = pageMs;
  return out;
}
async function pageTexts(tag) {
  const c = await ctxFor("newbie");
  const out = {};
  out.checkoutStatus = await go(c.page, `/sessions/${CLS.main}/checkout`);
  out.checkoutText = (await c.page.locator("main").innerText().catch(() => "")).replace(/\s+/g, " ").trim();
  out.checkoutCalls = c.calls.length;
  out.checkoutShots = await bothWidths(c.page, `calls ${tag} · Meera · checkout`);
  await go(c.page, `/sessions/${CLS.main}`);
  out.outline = await c.page.evaluate(() => [...document.querySelectorAll("main details, main ol, main [data-milestones], main h2")]
    .filter((e) => !e.closest("[data-class-call-section]") && !e.closest("#in-app-call-host"))
    .map((e) => (e.textContent ?? "").replace(/\s+/g, " ").trim()).join(" | ")).catch(() => "");
  out.classShots = await bothWidths(c.page, `calls ${tag} · Meera · class page (outline, Q&A)`);
  await go(c.page, `/campaigns/${POOL_CAMPAIGN}`);
  out.poolLinks = await c.page.evaluate(() => [...document.querySelectorAll("main a[href]")].map((a) => a.getAttribute("href")).filter((h) => /invite|share|join|campaign/i.test(h ?? "")).sort()).catch(() => []);
  out.poolHtml = await c.page.content().catch(() => "");
  out.poolShots = await bothWidths(c.page, `calls ${tag} · Meera · pool page`);
  await go(c.page, `/invite/${INVITE_TOKEN}`);
  out.inviteText = (await c.page.locator("main").innerText().catch(() => "")).replace(/\s+/g, " ").trim();
  out.inviteShots = await bothWidths(c.page, `calls ${tag} · Meera · invite page`);
  out.calls = c.calls.length;
  await closeCtx(c);
  return out;
}
async function baselines() {
  base0.reads = await regressionReads("off");
  base0.pages = await pageTexts("OFF");
  for (const [id, keys] of Object.entries(REGRESS_KEYS)) {
    const ok = keys.every((k) => base0.reads[k] && base0.reads[k].status > 0 && base0.reads[k].status < 500);
    mark(id, "off", ok, `baseline with calls OFF: ${keys.map((k) => `${k}=${base0.reads[k]?.status}`).join(", ")}`);
  }
  for (const id of ["69", "75", "80"]) mark(id, "off", base0.pages.checkoutStatus > 0 && base0.pages.checkoutStatus < 400 && base0.pages.checkoutText.length > 20, `checkout with calls OFF: HTTP ${base0.pages.checkoutStatus}, ${base0.pages.checkoutText.length} chars`, { imgs: id === "69" ? base0.pages.checkoutShots : [] });
  mark("81", "off", base0.pages.outline.length > 0, `outline captured with calls OFF (${base0.pages.outline.length} chars)`);
  mark("83", "off", true, `pool page links with calls OFF: ${base0.pages.poolLinks.length}`);
  mark("78", "off", base0.pages.inviteText.length > 0, `invite page with calls OFF: ${base0.pages.inviteText.length} chars`);
  mark("53", "off", true, `search latency OFF (ms): ${base0.reads.searchLatency.join(", ")}`);
  mark("100", "off", true, `class page OFF (ms): ${base0.reads.classPageMs.join(", ")}`);
}
const REGRESS_KEYS = {
  41: ["searchExactRavi", "searchExactAnon"], 42: ["searchFuzzy", "recRaviQuery"], 43: ["recRavi"], 44: ["opp"], 45: ["searchLang"],
  46: ["searchPrice", "searchFree"], 48: ["searchVertical"], 49: ["recSunil"], 50: ["recSunil"], 51: ["recRavi"], 52: ["recMeera"],
  54: ["searchExactAnon"], 61: ["leadops"], 70: ["webhook"], 77: ["campaign", "faq"], 78: ["invite"], 82: ["questions"], 99: ["searchExactAnon"],
};

/* ── ON: the same reads must be identical ────────────────────────────── */
async function regressOn() {
  const on = await regressionReads("on");
  const pages = await pageTexts("ON");
  const have = Boolean(base0.reads);
  const cmp = (id, keys, extra = () => true, note = "") => {
    if (!have) { mark(id, "on", false, "no OFF baseline in this run (run without --only, or include 'off')"); return; }
    const diffs = keys.filter((k) => !same(base0.reads[k], on[k]));
    const ok = diffs.length === 0 && extra();
    mark(id, "on", ok, `OFF vs ON identical for ${keys.join(", ")}${diffs.length ? ` — DIFFER: ${diffs.join(", ")}` : ""}${note}`,
      { ex: keys.slice(0, 2).map((k) => ex(`${k} with calls ON (identical to OFF: ${!diffs.includes(k)})`, on[k], !diffs.includes(k))) });
  };
  const resultsOf = (r) => r?.json?.data?.results ?? [];
  cmp("41", ["searchExactRavi", "searchExactAnon"], () => resultsOf(on.searchExactAnon).some((x) => x.sessionId === CLS.main), " · the class is found");
  cmp("42", ["searchFuzzy", "recRaviQuery"]);
  cmp("43", ["recRavi"]);
  cmp("44", ["opp"]);
  cmp("45", ["searchLang"]);
  cmp("46", ["searchPrice", "searchFree"], () => resultsOf(on.searchPrice).every((x) => Number(x.pricePaise ?? 0) <= 130000) && resultsOf(on.searchFree).every((x) => Number(x.pricePaise ?? 0) === 0), " · every result inside the price filter");
  cmp("48", ["searchVertical"], () => resultsOf(on.searchVertical).every((x) => !x.verticalKey || x.verticalKey === "bpsc"), " · every result in the vertical");
  cmp("49", ["recSunil"]);
  cmp("50", ["recSunil"]);
  cmp("51", ["recRavi"]);
  cmp("52", ["recMeera"]);
  cmp("61", ["leadops"], () => true, ` · LeadOps door answers ${on.leadops.status} in both (its own gate)`);
  cmp("70", ["webhook"], () => on.webhook.status === 400, ` · bad signature -> ${on.webhook.status}`);
  cmp("77", ["campaign", "faq"]);
  cmp("78", ["invite"]);
  cmp("82", ["questions"]);
  // Behaviour-signal feedback: written only if its own flag is off here (then it records nothing).
  const behaviour = await flagRow("enableRecommendationBehaviorSignals");
  if (!behaviour?.enabled) {
    const fb = await api("learner3", "POST", "/api/recommendations/feedback", { kind: "session", entityId: CLS.second, action: "dismiss" });
    const fs = await api("learner3", "POST", "/api/recommendations/feedback", { kind: "session", entityId: CLS.second, action: "save" });
    mark("49", "on", fb.json?.data?.recorded === false, `dismiss feedback with calls ON answers ${fb.status} recorded=${fb.json?.data?.recorded} (behaviour signals are off here, so nothing is written — the same as with calls off)`, { ex: [ex("dismiss", fb, fb.status === 200)] });
    mark("50", "on", fs.json?.data?.recorded === false, `save feedback with calls ON answers ${fs.status} recorded=${fs.json?.data?.recorded}`);
  } else {
    mark("49", "on", null, "behaviour signals are ON on this server: the dismiss is not written, so a persona's feed is not changed; recommendations compared instead");
  }
  const offMed = median(base0.reads?.searchLatency ?? []);
  const onMed = median(on.searchLatency);
  mark("53", "on", have && onMed <= offMed * 1.5 + 150, `search median OFF ${offMed} ms vs ON ${onMed} ms (threshold 1.5x + 150 ms) · ON samples ${on.searchLatency.join(", ")}`);
  const pOff = median(base0.reads?.classPageMs ?? []);
  const pOn = median(on.classPageMs);
  const tms = [];
  const mms = [];
  for (let i = 0; i < 3; i++) { tms.push((await targets("learner", CLS.main)).ms); mms.push((await api("learner", "GET", "/api/me")).ms); }
  mark("100", "on", have && pOn <= pOff * 1.5 + 500 && median(tms) <= Math.max(1500, 2.5 * median(mms)), `class page median OFF ${pOff} ms vs ON ${pOn} ms (limit 1.5x + 500 ms); /api/calls/targets median ${median(tms)} ms vs /api/me ${median(mms)} ms on the same server (limit max(1500 ms, 2.5x /api/me))`);
  const b = base0.pages;
  const checkoutOk = pages.checkoutStatus > 0 && pages.checkoutStatus < 400 && pages.checkoutText.length > 20 && pages.checkoutCalls === 0;
  mark("69", "on", Boolean(b) && checkoutOk && pages.checkoutText === b.checkoutText, `checkout with calls ON: HTTP ${pages.checkoutStatus}, text identical to OFF: ${pages.checkoutText === b?.checkoutText}, /api/calls requests ${pages.checkoutCalls}`, { imgs: pages.checkoutShots });
  mark("81", "on", Boolean(b) && pages.outline === b.outline && pages.outline.length > 0, `outline/parts text identical OFF vs ON: ${pages.outline === b?.outline}`, { imgs: pages.classShots });
  mark("83", "on", Boolean(b) && JSON.stringify(pages.poolLinks) === JSON.stringify(b.poolLinks), `pool page share/invite links identical OFF vs ON: ${JSON.stringify(pages.poolLinks)}`, { imgs: pages.poolShots });
  mark("78", "on", Boolean(b) && pages.inviteText === b.inviteText, `invite page text identical OFF vs ON: ${pages.inviteText === b?.inviteText}`, { imgs: pages.inviteShots });
  mark("77", "on", true, "pool page rendered with calls ON", { imgs: pages.poolShots.slice(0, 1) });
  const phones = [...Object.entries(ME)].filter(([p]) => p !== "newbie").map(([p, m]) => [NAME[p], m.phone]);
  const f84 = [...phoneFindings("pool page", pages.poolHtml, phones)];
  mark("84", "on", f84.length === 0, `pool page HTML with calls ON scanned for ${phones.filter(([, x]) => x).length} stored numbers: ${f84.join("; ") || "none"}`);
  mark("84", "off", base0.pages ? phoneFindings("pool page", base0.pages.poolHtml, phones).length === 0 : null, "pool page HTML with calls OFF: no stored number");
  mark("82", "on", null, "composer checked in case 34");
  // Search/discover/checkout while every call request fails.
  const c = await ctxFor("learner");
  await c.context.route("**/api/calls**", (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ ok: false, error: { code: "INTERNAL_ERROR", message: "probe: forced" } }) }));
  const s1 = await go(c.page, "/search?q=bpsc");
  const searchItems = await c.page.locator("main a[href^='/sessions/']").count();
  const searchShots = await bothWidths(c.page, "calls ON, every /api/calls request failing · /search");
  const s2 = await go(c.page, "/discover");
  const discoverShots = await bothWidths(c.page, "calls ON, every /api/calls request failing · /discover");
  const s3 = await go(c.page, `/sessions/${CLS.main}/checkout`);
  const reqs = c.calls.length; // /search, /discover and checkout only — /orders is not a suppressed route
  const s4 = await go(c.page, "/orders");
  mark("54", "on", s1 === 200 && s2 === 200 && searchItems > 0 && reqs === 0, `with every /api/calls request failing: /search ${s1} (${searchItems} result links), /discover ${s2}; /api/calls requests made by search/discover/checkout: ${reqs}`, { imgs: [...searchShots, ...discoverShots] });
  mark("99", "on", reqs === 0, `/search, /discover, checkout made ${reqs} /api/calls requests with calls ON`);
  mark("75", "on", s3 > 0 && s3 < 400 && s4 > 0 && s4 < 400, `with the call API down: checkout ${s3}, orders ${s4}`);
  mark("80", "on", s3 > 0 && s3 < 400, `checkout reachable with every /api/calls request failing (${s3}); enrol is checked in 79`);
  mark("S5-N12", "on", reqs === 0, `no watcher request on /search, /discover or checkout (${reqs})`);
  await closeCtx(c);
}

/* ── ON: refusals and boundary cases, API only ───────────────────────── */
async function apiCases() {
  const anon = await signedOut();
  mark("4", "on", anon.ok, anon.detail, { ex: anon.ex, imgs: await ev.shots(null, `/sessions/${CLS.main}#on`, { reuse: true }) });
  mark("S5-N3", "on", anon.ok, anon.detail);
  const anonPage = await api(null, "GET", `/sessions/${CLS.main}`);
  mark("4", "on", !anonPage.text.includes("in-app-call-host"), `signed-out class page HTML carries no call host: ${!anonPage.text.includes("in-app-call-host")}`);

  const i1 = await start("ishani", CLS.main);
  const i2 = await targets("ishani", CLS.main);
  mark("5", "on", refused(i1, "not_eligible") && i2.json?.data?.side === null && (i2.json?.data?.targets ?? []).length === 0,
    `Ishani: start ${i1.status} ${reason(i1)}; targets side=${i2.json?.data?.side} targets=${(i2.json?.data?.targets ?? []).length}`, { ex: [ex("unrelated user starts a call", i1, refused(i1, "not_eligible")), ex("unrelated user's targets", i2, true)] });

  const a1 = await start("dual", CLS.main, ME.ishani.id);
  const a2 = await start("dual", CLS.main, NOBODY);
  const a3 = await start("dual", CLS.main, ME.learner2.id);
  mark("7", "on", [a1, a2, a3].every((r) => refused(r, "not_eligible")), `Anita -> Ishani ${a1.status}:${reason(a1)}, -> nobody ${a2.status}:${reason(a2)}, -> Priya (other class) ${a3.status}:${reason(a3)}`, { ex: [ex("partner names an unrelated user", a1, refused(a1, "not_eligible")), ex("partner names a random id", a2, refused(a2, "not_eligible"))] });

  const o1 = await start("learner", CLS.old);
  const o2 = await start("learner", CLS.noShow);
  mark("8", "on", refused(o1, "class_window_closed") && refused(o2, "class_closed"), `class ended >7 days ago: ${o1.status}:${reason(o1)}; mentor no-show class: ${o2.status}:${reason(o2)}`, { ex: [ex("class ended more than 7 days ago", o1, refused(o1, "class_window_closed")), ex("class that did not go ahead", o2, refused(o2, "class_closed"))] });

  const w1 = await start("learner", CLS.withdrawn);
  const w2 = await start("learner", CLS.refunded);
  mark("9", "on", refused(w1, "seat_not_confirmed") && w2.status === 403, `released seat: ${w1.status}:${reason(w1)}; refunded order on a cancelled class: ${w2.status}:${reason(w2)}`, { ex: [ex("withdrawn seat", w1, refused(w1, "seat_not_confirmed")), ex("refunded", w2, w2.status === 403)] });
  mark("73", "on", w2.status === 403, `refunded order: ${w2.status}:${reason(w2)} (a confirmed seat with a refunded order: PGlite)`);

  const r1 = await start("learner", CLS.main, ME.ishani.id);
  const r2 = await start("learner", CLS.main, NOBODY);
  mark("106", "on", refused(r1, "not_eligible") && refused(r2, "not_eligible"), `Ravi -> Ishani ${r1.status}:${reason(r1)}, -> random ${r2.status}:${reason(r2)} (and the partner direction in case 7)`, { ex: [ex("learner names another user", r1, refused(r1, "not_eligible"))] });
  const c1 = await start("learner", CLS.noSeat);
  const c2 = await start("learner", "7d0a3f0e-0000-4000-8000-00000000c1a5");
  const c3 = await start("dual", CLS.main, ME.learner3.id);
  mark("107", "on", [c1, c2, c3].every((r) => refused(r, "not_eligible")), `a class Ravi has no seat in ${c1.status}:${reason(c1)}; a random class ${c2.status}:${reason(c2)}; Anita naming Sunil (another class's learner) ${c3.status}:${reason(c3)}`, { ex: [ex("tampered class id", c1, refused(c1, "not_eligible")), ex("random class id", c2, refused(c2, "not_eligible"))] });
  mark("113", "on", r1.status === r2.status && reason(r1) === reason(r2), `an existing user and a non-existent id get the same answer (${r1.status}:${reason(r1)} vs ${r2.status}:${reason(r2)})`);

  const p1 = await api("learner", "POST", "/api/calls", { sessionId: CLS.main, phone: "+919876543210" });
  const p2 = await api("learner", "POST", "/api/calls", { sessionId: CLS.main, calleeId: "+919876543210" });
  const p3 = await api("learner", "GET", `/api/calls/targets?sessionId=${CLS.main}&phone=9876543210&userId=${ME.ishani.id}`);
  const p3b = await targets("learner", CLS.main);
  mark("110", "on", invalid(p1) && invalid(p2), `a phone number as 'phone' -> ${p1.status}, as calleeId -> ${p2.status}`, { ex: [ex("phone number as target", p1, invalid(p1)), ex("phone number as calleeId", p2, invalid(p2))] });
  mark("113", "on", invalid(p1) && invalid(p2) && same(p3, p3b), `no call input takes a phone; targets ignores a userId/phone query (identical to plain: ${same(p3, p3b)})`, { ex: [ex("targets with a userId and phone in the query", p3, same(p3, p3b))] });

  const s1 = await api("learner", "POST", "/api/calls", { sessionId: CLS.main, iceServers: [{ urls: ["turn:evil.example:3478"] }] });
  const s2 = await api("learner", "POST", "/api/calls", { sessionId: CLS.main, callbackUrl: "http://169.254.169.254/latest" });
  const s3 = await api("learner", "POST", `/api/calls/${NOBODY}/signal`, { kind: "ice", payload: { candidate: "", url: "http://169.254.169.254/" } });
  const s4 = await api("dual", "POST", `/api/calls/${NOBODY}/respond`, { action: "accept", callbackUrl: "http://example.test/" });
  mark("112", "on", [s1, s2, s3, s4].every(invalid), `client ICE servers ${s1.status}, callbackUrl ${s2.status}, URL inside a signal ${s3.status}, callbackUrl on respond ${s4.status}`, { ex: [ex("client tries to supply ICE servers", s1, invalid(s1)), ex("client tries to supply a callback URL", s2, invalid(s2))] });

  const n4a = await start("learner", CLS.main, ME.learner.id);
  const n4b = await start("dual", CLS.main, ME.dual.id);
  mark("S5-N4", "on", refused(n4a, "not_eligible") && refused(n4b, "not_eligible"), `Ravi -> himself ${n4a.status}:${reason(n4a)}; Anita -> herself ${n4b.status}:${reason(n4b)}`, { ex: [ex("call to oneself", n4a, refused(n4a, "not_eligible"))] });
  const n5 = await start("learner", CLS.main, ME.mentor3.id);
  mark("S5-N5", "on", refused(n5, "not_eligible"), `Ravi -> Sanjay (a partner, not of this class) ${n5.status}:${reason(n5)}`, { ex: [ex("call to someone not in the class", n5, refused(n5, "not_eligible"))] });
  const n9 = [
    await api("learner", "GET", "/api/calls/not-a-uuid?since=0"),
    await api("learner", "POST", `/api/calls/${NOBODY}/signal`, { kind: "video", payload: {} }),
    await api("learner", "POST", `/api/calls/${NOBODY}/signal`, { kind: "offer", payload: { type: "offer", sdp: "x".repeat(20_000) } }),
    await api("learner", "POST", `/api/calls/${NOBODY}/end`, { reason: "exploded" }),
  ];
  mark("S5-N9", "on", n9.every(invalid), `bad id ${n9[0].status}, unknown kind ${n9[1].status}, oversized ${n9[2].status}, bad end reason ${n9[3].status}`, { ex: n9.slice(0, 2).map((r) => ex("malformed", r, invalid(r))) });
  const sw1 = await api(null, "POST", "/api/calls/sweep", {});
  const sw2 = await api(null, "POST", "/api/calls/sweep", {}, { headers: { authorization: "Bearer not-the-secret" } });
  mark("109", "on", sw1.status === 403 && sw2.status === 403, `the only machine route (sweep) refuses no bearer ${sw1.status} and a wrong bearer ${sw2.status}`, { ex: [ex("sweep with a forged bearer", sw2, sw2.status === 403)] });
  const g = await api("learner", "GET", "/");
  const gs = await api(null, "GET", "/api/search?q=bpsc");
  mark("37", "on", g.status === 200 && gs.status === 200, `the rest of the app with no TURN relay: home ${g.status}, search ${gs.status}`);
  const adm = await targets("admin", CLS.main);
  mark("18", "on", adm.json?.data?.side == null && (adm.json?.data?.targets ?? []).length === 0, `staff targets for the class: side=${adm.json?.data?.side} targets=${(adm.json?.data?.targets ?? []).length}`, { ex: [ex("staff asks who they may call", adm, true)] });
}

/* ── ON: the main call, Ravi -> Anita, real WebRTC ───────────────────── */
let mainCallId = null;
async function mainCall() {
  const recBefore = await api("learner", "GET", "/api/recommendations?limit=12");
  const L = await ctxFor("learner");
  const P = await ctxFor("dual");
  try {
    await Promise.all([go(L.page, `/sessions/${CLS.main}`), go(P.page, `/sessions/${CLS.main}`)]);
    const btn = L.page.locator("[data-in-app-call-button]").first();
    const visible = await btn.isVisible().catch(() => false);
    const label = visible ? await btn.getAttribute("aria-label") : null;
    const partnerSection = await P.page.locator('[data-class-call-section="partner"]').count();
    const learnerShots = await bothWidths(L.page, "calls ON · Ravi · class page with 'Call in app'");
    mark("36", "on", visible && partnerSection > 0, `Ravi sees 'Call in app' (${visible}); Anita sees her learners section (${partnerSection > 0})`, { imgs: learnerShots });
    const hostPolls = L.calls.filter((c) => c.p === "/api/calls/incoming").length;
    mark("35", "on", hostPolls > 0, `with calls ON the host mounts and its watcher polled ${hostPolls} times while the page loaded — the OFF absence is the flag`, { imgs: learnerShots.slice(0, 1) });
    if (!visible) { mark("1", "on", false, "no 'Call in app' button for the confirmed learner"); return; }

    // 118 — desktop proportions, measured before anything opens.
    const m118 = await L.page.evaluate(() => {
      const main = document.querySelector("main");
      const sec = document.querySelector("[data-class-call-section]");
      const b = document.querySelector("[data-in-app-call-button]");
      const actions = [...document.querySelectorAll("main a.btn-primary, main button.btn-primary")].filter((e) => !e.closest("[data-class-call-section]"));
      return {
        mainH: main?.getBoundingClientRect().height ?? 0, secH: sec?.getBoundingClientRect().height ?? 0,
        btnW: b?.getBoundingClientRect().width ?? 0, secTop: (sec?.getBoundingClientRect().top ?? 0) + scrollY,
        firstActionTop: Math.max(...[document.querySelector("main h1"), document.querySelector("main dl")].filter(Boolean).map((e) => e.getBoundingClientRect().bottom + scrollY), 0) || null, actionsCount: actions.length,
      };
    });
    const ok118 = m118.secH / Math.max(1, m118.mainH) < 0.25 && m118.btnW < 480 && (m118.firstActionTop === null || m118.secTop > m118.firstActionTop);
    mark("118", "on", ok118, `1280px: call section ${Math.round(m118.secH)} px of main ${Math.round(m118.mainH)} px (${Math.round((100 * m118.secH) / Math.max(1, m118.mainH))}% < 25%), button ${Math.round(m118.btnW)} px (< 480), starts below the class title and its key facts: ${m118.firstActionTop === null ? "no title/facts found" : m118.secTop > m118.firstActionTop}`, { imgs: learnerShots.slice(0, 1) });

    // 122 — keyboard focus and the accessible name.
    const unfocused = await btn.evaluate((e) => { e.blur(); const s = getComputedStyle(e); return `${s.outlineStyle} ${s.outlineWidth} | ${s.boxShadow}`; });
    await btn.focus();
    await L.page.keyboard.press("Shift+Tab");
    await L.page.keyboard.press("Tab");
    const focused = await L.page.evaluate(() => {
      const a = document.activeElement;
      const s = a ? getComputedStyle(a) : null;
      return { isButton: Boolean(a?.hasAttribute("data-in-app-call-button")), style: s ? `${s.outlineStyle} ${s.outlineWidth} | ${s.boxShadow}` : "", visible: a?.matches(":focus-visible") ?? false };
    });
    const focusShots = await bothWidths(L.page, "keyboard focus on 'Call in app'");
    const ok122 = focused.isButton && focused.visible && focused.style !== unfocused && /Call in app/.test(label ?? "") && (label ?? "").includes((ME.dual.name ?? "").split(" ")[0]);
    mark("122", "on", ok122, `Tab reaches the button: ${focused.isButton}, :focus-visible ${focused.visible}; name "${label}"; unfocused "${unfocused}" vs focused "${focused.style}"`, { imgs: focusShots });
    await L.page.evaluate(() => document.activeElement?.blur?.());

    const before = await pcInfo(L.page);

    // 26 — the call API answers 500: a message, and the button still works.
    await L.context.route("**/api/calls", (route) => route.request().method() === "POST"
      ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ ok: false, error: { code: "INTERNAL_ERROR", message: "Something went wrong. Try again. (ref probe)" } }) })
      : route.continue());
    await btn.click();
    const alert500 = await L.page.locator("[role=alert]").first().innerText({ timeout: 10_000 }).catch(() => "");
    const enabled500 = await btn.isEnabled();
    const img26 = await bothWidths(L.page, "the call API answered 500");
    await L.context.unroute("**/api/calls");
    // 102a — the request dies at the network.
    await L.context.route("**/api/calls", (route) => (route.request().method() === "POST" ? route.abort("failed") : route.continue()));
    await btn.click();
    await L.page.waitForTimeout(800);
    const alertNet = await L.page.locator("[role=alert]").first().innerText({ timeout: 10_000 }).catch(() => "");
    const enabledNet = await btn.isEnabled();
    const img102 = await shot(L.page, "1280px · the call request failed at the network");
    await L.context.unroute("**/api/calls");
    const t0 = await targets("learner", CLS.main);
    mark("26", "on", /went wrong|try again/i.test(alert500) && enabled500 && t0.json?.data?.eligible === true, `500 -> "${alert500}" · button enabled ${enabled500} · relationship intact (targets eligible ${t0.json?.data?.eligible})`, { imgs: img26 });
    mark("102", "on", /offline|try again/i.test(alertNet) && enabledNet, `network failure -> "${alertNet}" · button enabled ${enabledNet}`, { imgs: [img102] });

    // 101 / 120 / 31 — a 5 s slow start: responsive, "Calling…", one request.
    await L.context.route("**/api/calls", async (route) => {
      if (route.request().method() === "POST") { await sleep(5_000); return route.continue(); }
      return route.continue();
    });
    const postsBefore = L.calls.filter((c) => c.m === "POST" && c.p === "/api/calls").length;
    await btn.click();
    await L.page.waitForTimeout(300);
    const busyText = (await btn.innerText().catch(() => "")).trim();
    const busyDisabled = await btn.isDisabled();
    for (let i = 0; i < 4; i++) await btn.evaluate((e) => e.click()).catch(() => {});
    const rtts = [];
    for (let i = 0; i < 5; i++) { const t = Date.now(); await L.page.evaluate(() => window.scrollBy(0, 40)); rtts.push(Date.now() - t); }
    await L.page.evaluate(() => window.scrollTo(0, 0));
    const img120 = await shot(L.page, "1280px · while the slow request is out: 'Calling…', disabled");
    await until(async () => (await phase(L.page)) !== null, { timeout: 30_000 });
    await L.context.unroute("**/api/calls");
    const posts = L.calls.filter((c) => c.m === "POST" && c.p === "/api/calls").length - postsBefore;
    mainCallId = await L.page.locator("[data-call-id]").first().getAttribute("data-call-id").catch(() => null);
    const dockPhase = await phase(L.page);
    const callingShots = await bothWidths(L.page, "Ravi · calling (the dock)");
    mark("101", "on", Math.max(...rtts) < 500 && Boolean(dockPhase), `5 s delay: scripted round trips ${rtts.join(", ")} ms (all < 500), the page scrolled, then the call proceeded (phase ${dockPhase})`, { imgs: [img120] });
    mark("120", "on", /Calling/.test(busyText) && busyDisabled && posts === 1, `button read "${busyText}" disabled=${busyDisabled}; 4 extra clicks sent ${posts - 1} more requests; dock phase "${dockPhase}"`, { imgs: [img120, ...callingShots] });
    mark("31", "on", posts === 1 && Boolean(mainCallId), `five clicks -> ${posts} POST /api/calls, one call ${mainCallId?.slice(0, 8)}`);
    if (!mainCallId) { mark("1", "on", false, "no call id in the dock after the click"); return; }

    // 20 — the partner's open app picks it up.
    const banner = await P.page.locator("[data-incoming-call-id]").first().waitFor({ timeout: 30_000 }).then(() => true).catch(() => false);
    const ringingPoll = await poll("learner", mainCallId);
    const bannerShots = await bothWidths(P.page, "Anita · incoming banner");
    mark("20", "on", banner && callOf(ringingPoll)?.status === "ringing", `banner on Anita's page ${banner}; status ${callOf(ringingPoll)?.status}; events ${(ringingPoll.json?.data?.events ?? []).map((e) => e.to).join(">")}`, { ex: [ex("the caller sees it ringing", ringingPoll, callOf(ringingPoll)?.status === "ringing")], imgs: bannerShots });
    mark("19", "on", (ringingPoll.json?.data?.events ?? [])[0]?.to === "requested", "the first recorded transition is 'requested'");
    const icePeeks = apiLog.filter((x) => x.method === "POST" && x.path === "/api/calls" && /"iceServers"/.test(x.text ?? ""));
    const icePeek = icePeeks.at(-1);
    let iceOk = false;
    let iceSeen = "none";
    try { const d = JSON.parse(icePeek?.text ?? "{}").data; iceSeen = JSON.stringify({ iceServers: d?.iceServers, turnConfigured: d?.turnConfigured }); iceOk = d?.turnConfigured === false && (d?.iceServers ?? []).length > 0 && d.iceServers.every((s) => [].concat(s.urls).every((u) => /^stun:/.test(u)) && !s.credential); } catch { /* no body */ }
    mark("37", "on", iceOk, `start answer (${icePeeks.length} seen): ${iceSeen} — no TURN, STUN only, no credential: ${iceOk}`);
    uiHtml.push(["learner calling UI", await callHtml(L.page), "learner"], ["partner incoming UI", await callHtml(P.page), "dual"]);

    // 25 — the partner is busy.
    const busy = await start("learner2", CLS.second);
    mark("25", "on", busy.status === 409 && reason(busy) === "busy", `Priya -> Anita while Anita's phone rings: ${busy.status}:${reason(busy)} "${busy.json?.error?.message}"`, { ex: [ex("busy", busy, busy.status === 409)] });

    // Accept, connect.
    await P.page.getByRole("button", { name: /^Accept call from/ }).click();
    const conn = await until(async () => {
      const [a, b] = [await pcInfo(L.page), await pcInfo(P.page)];
      return a?.states.includes("connected") && b?.states.includes("connected") ? { a, b } : null;
    }, { timeout: 45_000, every: 750 });
    const uiConn = conn ? await until(async () => (await phase(L.page)) === "connected" && (await phase(P.page)) === "connected", { timeout: 15_000 }) : false;
    const tConnected = Date.now();
    const accPoll = await poll("dual", mainCallId);
    mark("21", "on", Boolean(callOf(accPoll)?.answeredAt), `accepted, answeredAt ${callOf(accPoll)?.answeredAt}`);
    const other = await api("dual", "POST", `/api/calls/${mainCallId}/respond`, { action: "accept", device: "probe-other-tab-01" });
    mark("21", "on", other.json?.data?.claimed === false, `a second tab/device accepting is told claimed=${other.json?.data?.claimed} (answered elsewhere)`, { ex: [ex("a second tab tries to answer", other, other.json?.data?.claimed === false)] });
    mark("22", "on", Boolean(conn) && Boolean(uiConn), `RTCPeerConnection learner ${JSON.stringify(conn?.a?.states)} partner ${JSON.stringify(conn?.b?.states)}; both panels 'connected' ${uiConn}`);
    const sigLive = (accPoll.json?.data?.signals ?? []).length;
    const connText = await L.page.locator("[data-call-phase=connected]").first().innerText().catch(() => "");
    const connectedShots = [...(await bothWidths(L.page, "Ravi · connected")), ...(await bothWidths(P.page, "Anita · connected"))];
    uiHtml.push(["learner connected UI", await callHtml(L.page), "learner"], ["partner connected UI", await callHtml(P.page), "dual"]);

    // Wrong participants, duplicates while live, burst.
    const third = [
      await poll("ishani", mainCallId),
      await api("ishani", "POST", `/api/calls/${mainCallId}/signal`, { kind: "ice", payload: { candidate: "" } }),
      await api("ishani", "POST", `/api/calls/${mainCallId}/respond`, { action: "accept", device: "probe-third-0001" }),
      await api("ishani", "POST", `/api/calls/${mainCallId}/end`, { reason: "hangup" }),
    ];
    const selfAccept = await api("learner", "POST", `/api/calls/${mainCallId}/respond`, { action: "accept", device: "probe-self-00001" });
    const calleeOffer = await api("dual", "POST", `/api/calls/${mainCallId}/signal`, { kind: "offer", payload: { type: "offer", sdp: "v=0 probe" } });
    const staff = await poll("admin", mainCallId);
    const okThird = third.every((r) => r.status === 404);
    mark("17", "on", okThird, `a third person (Ishani): poll/signal/respond/end ${third.map((r) => r.status).join("/")}`, { ex: [ex("third person reads the call", third[0], third[0].status === 404)] });
    mark("18", "on", staff.status === 404, `staff reading the live call: ${staff.status}`, { ex: [ex("staff reads a call they are not on", staff, staff.status === 404)] });
    mark("63", "on", staff.status === 404 && third[0].status === 404, `staff and any third party get ${staff.status}/${third[0].status} — no growth/sales role gains call access`);
    const okWrong = okThird && refused(selfAccept, "not_callee") && refused(calleeOffer, "offer_from_callee");
    mark("109", "on", okWrong, `forged participant: third person 404s; caller accepting own call ${selfAccept.status}:${reason(selfAccept)}; callee sending an offer ${calleeOffer.status}:${reason(calleeOffer)}`, { ex: [ex("the caller tries to answer their own call", selfAccept, refused(selfAccept, "not_callee")), ex("the callee tries to send an offer", calleeOffer, refused(calleeOffer, "offer_from_callee"))] });
    mark("S5-N1", "on", okWrong, `not_callee ${selfAccept.status}, offer_from_callee ${calleeOffer.status}, third person ${third.map((r) => r.status).join("/")}`, { ex: [ex("caller answers own call", selfAccept, refused(selfAccept, "not_callee"))] });
    const again = await start("learner", CLS.main);
    const elsewhere = await start("learner", CLS.pool);
    mark("S5-N6", "on", callOf(again)?.id === mainCallId && again.json?.data?.existing === true && elsewhere.status === 409 && reason(elsewhere) === "busy",
      `second start for the pair -> ${again.status} existing=${again.json?.data?.existing} same id ${callOf(again)?.id === mainCallId}; a start to Sanjay meanwhile -> ${elsewhere.status}:${reason(elsewhere)}`, { ex: [ex("double start", again, again.json?.data?.existing === true), ex("start to someone else while on a call", elsewhere, elsewhere.status === 409)] });
    mark("27", "on", again.json?.data?.existing === true, "a duplicate start returned the live call");
    const burst = await Promise.all(Array.from({ length: 40 }, () => poll("learner", mainCallId)));
    const b5 = burst.filter((r) => r.status >= 500).length;
    mark("104", "on", burst.every((r) => r.status === 200), `40 parallel polls: ${burst.filter((r) => r.status === 200).length} x 200, ${b5} x 5xx, slowest ${Math.max(...burst.map((r) => r.ms))} ms`);

    // 91 / 98 — nothing recorded, and it says so.
    const firstHost = new URL(BASE).host;
    const foreign = [...L.all, ...P.all].filter((q) => q.t >= tConnected && (!q.url.startsWith("http") ? false : new URL(q.url).host !== firstHost || /record|upload|storage/i.test(q.url)));
    mark("91", "on", /Not recorded/.test(connText) && foreign.length === 0, `connected panel: "${connText.replace(/\s+/g, " ").slice(0, 120)}"; requests to another host or to a recording/upload/storage path during the call: ${foreign.length}`, { imgs: connectedShots.slice(0, 2) });
    mark("98", "on", /Not recorded/.test(connText), "the connected panel discloses 'Not recorded'", { imgs: connectedShots.slice(0, 2) });
    mark("16", "on", sigLive > 0, `while live, the callee's poll carried ${sigLive} signal(s) from the caller`);

    await sleep(3_000);
    await L.page.getByRole("button", { name: /^Hang up$/ }).click().catch(() => {});
    const tEnd = Date.now();
    const overL = await L.page.locator('[data-call-phase="over"]').first().waitFor({ timeout: 20_000 }).then(() => true).catch(() => false);
    const overP = await P.page.locator('[data-call-phase="over"]').first().waitFor({ timeout: 20_000 }).then(() => true).catch(() => false);
    const endedShots = [...(await bothWidths(L.page, "Ravi · ended")), ...(await bothWidths(P.page, "Anita · ended"))];
    uiHtml.push(["learner ended UI", await callHtml(L.page), "learner"], ["partner ended UI", await callHtml(P.page), "dual"]);
    const final = await poll("learner", mainCallId);
    const fc = callOf(final) ?? {};
    const evs = (final.json?.data?.events ?? []).map((e) => e.to);
    const measured = Math.round((tEnd - tConnected) / 1000);
    const okLife = ["requested", "ringing", "accepted", "connected", "ended"].every((s, i) => evs[i] === s);
    mark("1", "on", Boolean(conn) && uiConn && overL && overP && okLife, `real WebRTC both ways (learner ${JSON.stringify(conn?.a?.states)}, partner ${JSON.stringify(conn?.b?.states)}), both panels connected, both ended (${overL}/${overP})`, { ex: [ex("the whole call as recorded", final, okLife)], imgs: [...callingShots, ...bannerShots, ...connectedShots, ...endedShots] });
    mark("19", "on", okLife, `transitions ${evs.join(" > ")}`, { ex: [ex("lifecycle", final, okLife)] });
    mark("22", "on", Boolean(fc.connectedAt), `connectedAt ${fc.connectedAt}`);
    const dur = Number(fc.durationSeconds);
    const serverSpan = Math.floor((Date.parse(fc.endedAt) - Date.parse(fc.connectedAt)) / 1000);
    mark("23", "on", fc.status === "ended" && Boolean(fc.endedAt) && Math.abs(dur - serverSpan) <= 1 && dur >= measured - 2 && dur <= measured + 20, `ended at ${fc.endedAt}; durationSeconds ${dur} = endedAt - connectedAt (${serverSpan} s); the client saw ~${measured} s between its own connected and hang-up moments (the server stamps connected at the first browser report and ended when /end lands, so it reads a little longer)`, { imgs: endedShots.slice(0, 2) });

    // 16 / 95 — signalling gone.
    const after1 = await poll("learner", mainCallId);
    const after2 = await poll("dual", mainCallId);
    const gone = (after1.json?.data?.signals ?? []).length === 0 && (after2.json?.data?.signals ?? []).length === 0;
    mark("16", "on", gone, `after the end both sides' polls carry ${(after1.json?.data?.signals ?? []).length}/${(after2.json?.data?.signals ?? []).length} signals`, { ex: [ex("after the end, the callee's poll", after2, gone)] });
    mark("95", "on", gone, "signalling deleted at the end; only transitions remain");
    // 27 / 28 / 108 — duplicates and late messages change nothing.
    const evCount = evs.length;
    const d1 = await end("learner", mainCallId);
    const d2 = await end("dual", mainCallId);
    const lateAccept = await api("dual", "POST", `/api/calls/${mainCallId}/respond`, { action: "accept", device: "probe-late-00001" });
    const lateConn = await api("dual", "POST", `/api/calls/${mainCallId}/connected`, {});
    const lateAnswer = await api("dual", "POST", `/api/calls/${mainCallId}/signal`, { kind: "answer", payload: { type: "answer", sdp: "v=0 late" } });
    const afterLate = await poll("learner", mainCallId);
    const unchanged = (afterLate.json?.data?.events ?? []).length === evCount && callOf(afterLate)?.status === "ended";
    mark("27", "on", d1.json?.data?.alreadyEnded === true && d2.json?.data?.alreadyEnded === true && unchanged, `second hang-ups alreadyEnded ${d1.json?.data?.alreadyEnded}/${d2.json?.data?.alreadyEnded}; a second 'connected' report added no transition (${(afterLate.json?.data?.events ?? []).length} = ${evCount})`, { ex: [ex("a duplicate hang-up", d2, d2.json?.data?.alreadyEnded === true)] });
    mark("28", "on", unchanged && callOf(lateAccept)?.status === "ended" && callOf(lateConn)?.status === "ended" && lateAnswer.status === 409, `late accept -> ${callOf(lateAccept)?.status}, late connected -> ${callOf(lateConn)?.status}, late answer -> ${lateAnswer.status}:${reason(lateAnswer)}; transitions unchanged ${unchanged}`, { ex: [ex("a late answer signal", lateAnswer, lateAnswer.status === 409)] });
    mark("108", "on", unchanged && lateAnswer.status === 409 && lateAccept.json?.data?.claimed === false, "an ended call's id cannot be replayed into a live one");

    // N11 — everything released after hang-up, and after navigating away.
    await L.page.getByRole("button", { name: /^Close$/ }).click().catch(() => {});
    await P.page.getByRole("button", { name: /^Close$/ }).click().catch(() => {});
    await L.page.waitForTimeout(1_500);
    const afterHang = await pcInfo(L.page);
    const afterHangP = await pcInfo(P.page);
    await L.page.locator('header a[href="/progress"], nav a[href="/progress"]').first().click({ timeout: 5_000 }).catch(async () => { await L.page.evaluate(() => history.pushState({}, "", "/progress")); });
    await L.page.waitForTimeout(2_500);
    const afterNav = await pcInfo(L.page);
    const okN11 = afterHang && afterHang.open === 0 && afterHang.tracksLive === 0 && afterHang.intervals <= (before?.intervals ?? 0)
      && afterHangP?.open === 0 && afterHangP?.tracksLive === 0 && afterNav?.open === 0 && afterNav?.intervals <= (before?.intervals ?? 0);
    mark("S5-N11", "on", Boolean(okN11), `before the call: ${JSON.stringify(before)}; after hang-up (learner): ${JSON.stringify(afterHang)}; partner: ${JSON.stringify(afterHangP)}; after navigating away: ${JSON.stringify(afterNav)}`);

    // 25 — once the partner is free again, the refused caller can retry.
    const retry = await start("learner2", CLS.second);
    if (callOf(retry)?.id) await end("learner2", callOf(retry).id);
    mark("25", "on", retry.status === 201, `after the call ended, Priya's retry: ${retry.status} ${callOf(retry)?.status ?? reason(retry)}`, { ex: [ex("retry once the partner is free", retry, retry.status === 201)] });
    const recAfter = await api("learner", "GET", "/api/recommendations?limit=12");
    const sameRec = same(recBefore, recAfter);
    for (const id of ["55", "56", "58"]) mark(id, "on", sameRec, `Ravi's recommendations before vs after a real connected call (${dur}s): identical ${sameRec}`, id === "55" ? { ex: [ex("recommendations after the call", recAfter, sameRec)] } : {});
  } finally {
    await closeCtx(L); await closeCtx(P);
  }
}

/* ── ON: the partner calls; two tabs; the flag goes OFF mid-call ─────── */
async function partnerCall() {
  const P = await ctxFor("dual");
  const L = await ctxFor("learner");
  try {
    const tabB = await L.newTab();
    await Promise.all([go(P.page, `/sessions/${CLS.main}`), go(L.page, "/progress"), go(tabB, "/progress")]);
    const row = P.page.locator('[data-class-call-section="partner"] [data-in-app-call-button]').first();
    const hasRow = await row.isVisible().catch(() => false);
    const listShots = await bothWidths(P.page, "Anita · her learners, each with 'Call in app'");
    if (!hasRow) { mark("6", "on", false, "no learner row with a call button on the partner's class page", { imgs: listShots }); return; }
    await row.click();
    const bannerA = await L.page.locator("[data-incoming-call-id]").first().waitFor({ timeout: 30_000 }).then(() => true).catch(() => false);
    const bannerB = await tabB.locator("[data-incoming-call-id]").first().waitFor({ timeout: 30_000 }).then(() => true).catch(() => false);
    const bannerShots = await bothWidths(L.page, "Ravi · tab A · incoming from Anita");
    await L.page.getByRole("button", { name: /^Accept call from/ }).click().catch(() => {});
    const elsewhere = await until(async () => /Answered on another tab/.test(await tabB.evaluate(() => document.getElementById("in-app-call-host")?.textContent ?? "").catch(() => "")), { timeout: 45_000, every: 1_000 });
    const tabBShot = await shot(tabB, "1280px · Ravi · tab B: answered elsewhere");
    const conn = await until(async () => {
      const [a, b] = [await pcInfo(L.page), await pcInfo(P.page)];
      return a?.states.includes("connected") && b?.states.includes("connected") ? { a, b } : null;
    }, { timeout: 45_000, every: 750 });
    const callId = await P.page.locator("[data-call-id]").first().getAttribute("data-call-id").catch(() => null);
    const connShots = [...(await bothWidths(P.page, "Anita · connected to Ravi")), ...(await bothWidths(L.page, "Ravi · connected"))];
    uiHtml.push(["partner list UI", await callHtml(P.page), "dual"], ["learner tab A UI", await callHtml(L.page), "learner"]);
    mark("6", "on", hasRow && bannerA && Boolean(conn), `learner row ${hasRow}; banner ${bannerA}; RTCPeerConnection partner ${JSON.stringify(conn?.b?.states)} learner ${JSON.stringify(conn?.a?.states)}`, { imgs: [...listShots, ...bannerShots, ...connShots] });
    mark("21", "on", bannerB && Boolean(elsewhere), `two tabs rang (${bannerA}/${bannerB}); tab B says 'Answered on another tab or device': ${Boolean(elsewhere)}`, { imgs: [tabBShot] });
    if (!conn || !callId) return;

    // 39 / 40 / N2 — the flag goes OFF while they are connected.
    await callsOff();
    const fresh = await start("learner2", CLS.second);
    const tOff = await targets("learner", CLS.main);
    const iOff = await api("dual", "GET", "/api/calls/incoming");
    const pOff = await poll("learner", callId);
    const overBoth = await until(async () => (await phase(L.page)) === "over" && (await phase(P.page)) === "over", { timeout: 25_000, every: 1_000 });
    const overText = await L.page.locator('[data-call-phase="over"]').first().innerText().catch(() => "");
    const offShotsLive = [...(await bothWidths(L.page, "Ravi · calls switched off mid-call")), ...(await bothWidths(P.page, "Anita · calls switched off mid-call"))];
    const endOff = await end("learner", callId);
    const finalOff = await poll("dual", callId);
    const pages = [await api("learner", "GET", `/sessions/${CLS.main}`), await api(null, "GET", "/api/search?q=bpsc"), await api("newbie", "GET", `/sessions/${CLS.main}/checkout`)];
    await callsOn();
    mark("39", "on", disabled(fresh) && endOff.status === 200 && pages.every((r) => r.status === 200), `flag OFF mid-call: new start ${fresh.status} ${code(fresh)}; ending the existing call ${endOff.status}; class page ${pages[0].status}, search ${pages[1].status}, checkout ${pages[2].status}`, { ex: [ex("a new call after the switch-off", fresh, disabled(fresh)), ex("ending the existing call after the switch-off", endOff, endOff.status === 200)] });
    mark("40", "on", pOff.json?.data?.featureOn === false && Boolean(overBoth) && /switched off/i.test(overText) && callOf(finalOff)?.status === "ended", `poll featureOn=${pOff.json?.data?.featureOn}; both panels over ${Boolean(overBoth)}: "${overText.replace(/\s+/g, " ").slice(0, 90)}"; final ${callOf(finalOff)?.status}/${callOf(finalOff)?.endReason}`, { ex: [ex("the existing call's poll after the switch-off", pOff, pOff.json?.data?.featureOn === false)], imgs: offShotsLive });
    mark("S5-N2", "on", disabled(fresh) && disabled(tOff) && disabled(iOff) && pOff.status === 200 && endOff.status === 200, `OFF while a call existed: start ${fresh.status}, targets ${tOff.status}, incoming ${iOff.status} (FEATURE_DISABLED); poll ${pOff.status}, end ${endOff.status} still work`);
  } finally {
    await closeCtx(P); await closeCtx(L);
  }
}

/* ── ON: the slow lane, three things that take a minute, together ───── */
async function slowLane() {
  await Promise.all([missed(), connectTimeout(), watcherBackoff()]);
  await micRefused();
}
async function missed() {
  const S = await ctxFor("mentor3");
  try {
    await go(S.page, "/mentor");
    const st = await start("learner3", CLS.pool);
    const id = callOf(st)?.id;
    mark("3", "on", Boolean(id), `Sunil (a member of the pool-formed class) -> Sanjay (the partner the pool recruited): ${st.status} ${callOf(st)?.status ?? reason(st)}`, { ex: [ex("a pool member calls the recruited partner", st, Boolean(id))] });
    if (!id) { mark("24", "on", false, `could not start Sunil -> Sanjay: ${st.status}:${reason(st)}${st.status === 429 ? " (a limit left by an earlier run within the hour)" : ""}`); return; }
    const beat = setInterval(() => void poll("learner3", id).catch(() => {}), 3_000);
    const banner = await S.page.locator("[data-incoming-call-id]").first().waitFor({ timeout: 30_000 }).then(() => true).catch(() => false);
    const ringShots = await bothWidths(S.page, "Sanjay · ringing, not answered");
    const ringing = await poll("learner3", id);
    const done = await until(async () => { const r = await poll("learner3", id); const s = callOf(r)?.status; return s && s !== "requested" && s !== "ringing" ? r : null; }, { timeout: 90_000, every: 3_000 });
    clearInterval(beat);
    await S.page.waitForTimeout(3_000);
    const afterShots = await bothWidths(S.page, "Sanjay · after the ring window");
    const c = callOf(done) ?? {};
    mark("24", "on", banner && callOf(ringing)?.status === "ringing" && c.status === "missed" && c.durationSeconds == null && c.connectedAt == null,
      `banner ${banner}; while ringing ${callOf(ringing)?.status}; after the window ${c.status}/${c.endReason}, durationSeconds ${c.durationSeconds}, connectedAt ${c.connectedAt}`, { ex: [ex("after the ring window", done ?? ringing, c.status === "missed")], imgs: [...ringShots, ...afterShots] });
    const recM = await api("learner3", "GET", "/api/recommendations?limit=12");
    mark("57", "on", same(base0.reads?.recSunil, recM), `Sunil's recommendations after a missed call identical to the OFF baseline: ${same(base0.reads?.recSunil, recM)}`, { ex: [ex("Sunil's recommendations after the missed call", recM, same(base0.reads?.recSunil, recM))] });
    const toOrganiser = await start("learner3", CLS.pool, ME.learner.id);
    mark("3", "on", refused(toOrganiser, "not_eligible"), `Sunil naming the pool's organiser (Ravi, a learner) -> ${toOrganiser.status}:${reason(toOrganiser)}`, { ex: [ex("a member calls the pool's learner-organiser", toOrganiser, refused(toOrganiser, "not_eligible"))] });
  } finally { await closeCtx(S); }
}
async function connectTimeout() {
  const L = await ctxFor("learner");
  try {
    await go(L.page, `/sessions/${CLS.main}`);
    await L.page.locator("[data-in-app-call-button]").first().click().catch(() => {});
    await until(async () => (await phase(L.page)) !== null, { timeout: 30_000 });
    const id = await L.page.locator("[data-call-id]").first().getAttribute("data-call-id").catch(() => null);
    if (!id) { mark("121", "on", false, "the call did not start"); return; }
    await api("dual", "GET", "/api/calls/incoming");
    const acc = await api("dual", "POST", `/api/calls/${id}/respond`, { action: "accept", device: "probe-timeout-001" });
    // The partner "accepted" from a device that never answers, so nothing can connect.
    const over = await until(async () => (await phase(L.page)) === "over", { timeout: 110_000, every: 2_000 });
    const text = await L.page.locator('[data-call-phase="over"]').first().innerText().catch(() => "");
    const shots = await bothWidths(L.page, "Ravi · a call that could not connect");
    const fin = await poll("learner", id);
    await L.page.getByRole("button", { name: /^Close$/ }).click().catch(() => {});
    const retry = await L.page.locator("[data-in-app-call-button]").first().isVisible().catch(() => false);
    const ok = Boolean(over) && /Couldn.t connect/.test(text) && callOf(fin)?.status === "failed" && retry;
    mark("121", "on", ok, `accepted (${acc.json?.data?.claimed}) but never connected -> ${callOf(fin)?.status}/${callOf(fin)?.endReason}; panel "${text.replace(/\s+/g, " ").slice(0, 110)}"; the call button is there to try again: ${retry}`, { ex: [ex("the failed call", fin, callOf(fin)?.status === "failed")], imgs: shots });
    mark("102", "on", ok && callOf(fin)?.endReason === "connect_timeout", `connect timeout: ${callOf(fin)?.endReason} after the 60 s window`);
  } finally { await closeCtx(L); }
}
async function watcherBackoff() {
  const W = await ctxFor("learner2");
  try {
    let mode = 500;
    await W.context.route("**/api/calls/incoming", (route) => route.fulfill(mode === 500
      ? { status: 500, contentType: "application/json", body: JSON.stringify({ ok: false, error: { code: "INTERNAL_ERROR", message: "probe" } }) }
      : { status: 403, contentType: "application/json", body: JSON.stringify({ ok: false, error: { code: "FEATURE_DISABLED", message: "probe" } }) }));
    await go(W.page, "/progress");
    const t0 = Date.now();
    await sleep(45_000);
    const c500 = W.calls.filter((c) => c.p === "/api/calls/incoming").length;
    mode = 403;
    await sleep(30_000);
    const c403 = W.calls.filter((c) => c.p === "/api/calls/incoming").length;
    await sleep(25_000);
    const cEnd = W.calls.filter((c) => c.p === "/api/calls/incoming").length;
    mark("105", "on", c500 <= 4 && cEnd === c403 && c403 - c500 <= 1, `incoming failing with 500 for 45 s: ${c500} requests (at most 4 — it backs off to 20 s); after a 403 it stopped for good (${c403} then ${cEnd} after 25 s more) · ${Math.round((Date.now() - t0) / 1000)} s observed`);
  } finally { await closeCtx(W); }
}
async function micRefused() {
  const L = await ctxFor("learner2");
  try {
    await L.context.addInitScript(() => { window.__denyMic = true; });
    await go(L.page, `/sessions/${CLS.second}`);
    await L.page.locator("[data-in-app-call-button]").first().click().catch(() => {});
    const over = await until(async () => (await phase(L.page)) === "over", { timeout: 30_000 });
    const text = await L.page.locator('[data-call-phase="over"]').first().innerText().catch(() => "");
    const shots = await bothWidths(L.page, "Priya · microphone refused");
    const id = await L.page.locator("[data-call-id]").first().getAttribute("data-call-id").catch(() => null);
    const fin = id ? await poll("learner2", id) : null;
    mark("S5-N13", "on", Boolean(over) && /microphone/i.test(text) && (!fin || ["ended", "failed"].includes(callOf(fin)?.status)), `panel "${text.replace(/\s+/g, " ").slice(0, 110)}"; call ${callOf(fin)?.status ?? "-"}`, { imgs: shots });
    uiHtml.push(["mic refused UI", await callHtml(L.page), "learner2"]);
  } finally { await closeCtx(L); }
}

/* ── ON: the partner's own switch, blocks, cohort rollout ────────────── */
async function availability() {
  // 47 — the switch changes no listing.
  const sOn = await api(null, "GET", `/api/search?q=${encodeURIComponent((ME.dual.name ?? "anita").split(" ")[0])}`);
  await prefSet("dual", false);
  const sOff = await api(null, "GET", `/api/search?q=${encodeURIComponent((ME.dual.name ?? "anita").split(" ")[0])}`);
  const sb = await api(null, "GET", "/api/search?q=bpsc");
  mark("47", "on", same(sOn, sOff) && sb.status === 200, `search for the partner's classes identical with her call switch ON and OFF: ${same(sOn, sOff)} (class times included)`, { ex: [ex("search with the partner's call switch OFF", sOff, same(sOn, sOff))] });
  mark("47", "off", base0.reads ? same(base0.reads.searchAnita, sOn) : null, "and identical to the calls-OFF baseline");
  // 29 / 30 — switch OFF: refused, no button, the Q&A remains.
  const r29 = await start("learner", CLS.main);
  const c = await ctxFor("learner");
  await go(c.page, `/sessions/${CLS.main}`);
  const btn = await c.page.locator("[data-in-app-call-button]").count();
  const qa = await c.page.evaluate(() => /question/i.test(document.querySelector("main")?.innerText ?? "")).catch(() => false);
  const shots = await bothWidths(c.page, "Ravi · the partner has calls switched off");
  await closeCtx(c);
  await prefSet("dual", true);
  const t29 = await targets("learner", CLS.main);
  mark("29", "on", refused(r29, "partner_calls_off") && btn === 0 && t29.json?.data?.eligible === true, `switch OFF: ${r29.status}:${reason(r29)}, buttons ${btn}; switch ON again: eligible ${t29.json?.data?.eligible}`, { ex: [ex("partner's calls switched off", r29, refused(r29, "partner_calls_off"))], imgs: shots });
  mark("30", "on", btn === 0 && qa && /Q&A/.test(r29.json?.error?.message ?? ""), `no call button (${btn}); the class Q&A is on the page (${qa}); the refusal says "${r29.json?.error?.message}"`, { imgs: shots });

  // 10 — Priya blocks Anita, then unblocks.
  const blk = await api("learner2", "POST", "/api/safety/blocks", { userId: ME.dual.id, reason: "probe:owner-calls (removed straight away)" });
  undo.push(() => api("learner2", "DELETE", "/api/safety/blocks", { userId: ME.dual.id }));
  const b1 = await start("learner2", CLS.second);
  const b2 = await targets("dual", CLS.second);
  const b3 = await start("dual", CLS.second, ME.learner2.id);
  const ub = await api("learner2", "DELETE", "/api/safety/blocks", { userId: ME.dual.id });
  undo.pop();
  const b4 = await targets("learner2", CLS.second);
  const listed = (b2.json?.data?.targets ?? []).some((t) => t.userId === ME.learner2.id);
  mark("10", "on", blk.status < 300 && refused(b1, "unavailable") && !listed && refused(b3, "unavailable") && ub.status === 200 && b4.json?.data?.eligible === true,
    `block ${blk.status}; Priya's call ${b1.status}:${reason(b1)}; Anita still offered Priya: ${listed}; Anita -> Priya ${b3.status}:${reason(b3)}; unblock ${ub.status}; eligible again ${b4.json?.data?.eligible}`,
    { ex: [ex("blocked learner tries to call", b1, refused(b1, "unavailable")), ex("the partner tries to call the learner who blocked her", b3, refused(b3, "unavailable"))] });

  // 38 — a named cohort.
  const ov = await api("admin", "GET", `/api/admin/flags?key=${FLAG}`);
  const prior = ov.json?.data?.overrides ?? [];
  const setOv = await api("admin", "POST", "/api/admin/flags", { key: FLAG, identifiers: [ME.learner.id, ME.dual.id], action: "set_on", reason: REASON });
  undo.push(async () => {
    await api("admin", "POST", "/api/admin/flags", { key: FLAG, identifiers: [ME.learner.id, ME.dual.id], action: "clear", reason: REASON });
    for (const o of prior) {
      const uid = o.userId ?? o.user_id;
      if ([ME.learner.id, ME.dual.id].includes(uid)) await api("admin", "POST", "/api/admin/flags", { key: FLAG, identifiers: [uid], action: o.enabled ? "set_on" : "set_off", reason: REASON });
    }
  });
  await patchFlag({ key: FLAG, rollout: "listed" });
  await sleep(SETTLE);
  const inCohort = await targets("learner", CLS.main);
  const outCohort = await start("learner3", CLS.second);
  const k = await ctxFor("learner");
  await go(k.page, `/sessions/${CLS.main}`);
  const kb = await k.page.locator("[data-in-app-call-button]").count();
  const kShots = await bothWidths(k.page, "Ravi · named cohort ('listed')");
  await closeCtx(k);
  const kk = await ctxFor("learner3");
  await go(kk.page, `/sessions/${CLS.second}`);
  const kkb = await kk.page.locator("[data-in-app-call-button], #in-app-call-host").count();
  await closeCtx(kk);
  await undo.pop()();
  await patchFlag({ key: FLAG, rollout: "all" });
  await sleep(SETTLE);
  mark("38", "on", setOv.json?.ok === true && inCohort.json?.data?.enabled === true && kb > 0 && disabled(outCohort) && kkb === 0,
    `overrides set ${setOv.status}; Ravi (listed) targets enabled=${inCohort.json?.data?.enabled}, button ${kb}; Sunil (not listed) start ${outCohort.status} ${code(outCohort)}, call UI ${kkb}; overrides cleared and rollout back to 'all'`,
    { ex: [ex("someone outside the cohort", outCohort, disabled(outCohort))], imgs: kShots });
}

/* ── ON: rate limits, accounts and devices ───────────────────────────── */
async function limits() {
  // 31 / 114 — two devices of one account, six parallel starts.
  const devA = await cookieList("learner3");
  forget(BASE, "learner3");
  const devB = await cookieList("learner3");
  const jar = (c) => c.map((x) => `${x.name}=${x.value}`).join("; ");
  const fire = (c) => fetch(`${BASE}/api/calls`, { method: "POST", headers: { "content-type": "application/json", cookie: jar(c) }, body: JSON.stringify({ sessionId: CLS.second }) })
    .then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) }));
  const par = await Promise.all([fire(devA), fire(devB), fire(devA), fire(devB), fire(devA), fire(devB)]);
  const ids = new Set(par.map((r) => r.json?.data?.call?.id).filter(Boolean));
  const firstId = [...ids][0];
  if (firstId) await end("learner3", firstId);
  const okDev = ids.size === 1 && par.every((r) => r.status === 200 || r.status === 201);
  mark("31", "on", okDev, `six parallel starts from two signed-in devices of Sunil: statuses ${par.map((r) => r.status).join(",")}, distinct call ids ${ids.size}`);
  mark("114", "on", okDev, `devices: six parallel starts from two devices of one account -> ${ids.size} call`);

  // 32 — the pair limit (Priya -> Sanjay).
  const tries = [];
  let limited = null;
  for (let i = 0; i < 8 && !limited; i++) {
    const r = await start("learner2", CLS.pool);
    tries.push(r);
    if (r.status === 429) limited = r;
    else if (callOf(r)?.id) await end("learner2", callOf(r).id);
    else break;
  }
  mark("32", "on", Boolean(limited) && ["pair_limit", "callee_limit"].includes(reason(limited)), `Priya -> Sanjay: ${tries.length} attempts, last ${tries.at(-1)?.status}:${reason(tries.at(-1))}${reason(limited) === "callee_limit" ? " (the per-callee limit held first)" : ""}`, { ex: tries.slice(-2).map((r) => ex("Priya rings Sanjay again", r, r.status === 429)) });
  // A second device of Priya is on the same counters.
  const pA = await cookieList("learner2");
  forget(BASE, "learner2");
  const pB = await cookieList("learner2");
  void pA;
  const second = await fetch(`${BASE}/api/calls`, { method: "POST", headers: { "content-type": "application/json", cookie: jar(pB) }, body: JSON.stringify({ sessionId: CLS.pool }) }).then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) }));
  mark("114", "on", second.status === 429, `Priya's second device: ${second.status}:${second.json?.error?.reason} — the limit is the account's, not the device's`);

  // 114 — more accounts against the same callee.
  const accepted = [];
  let callee = null;
  for (const p of ["learner", "learner3", "learner", "learner3", "learner", "learner3", "learner", "learner3", "learner", "learner3", "learner", "learner3"]) {
    const r = await start(p, CLS.pool);
    if (r.status === 429) {
      if (reason(r) === "callee_limit") { callee = r; break; }
      continue;
    }
    if (callOf(r)?.id) { accepted.push(`${NAME[p]}`); await end(p, callOf(r).id); }
  }
  const fromThisRun = tries.filter((r) => callOf(r)?.id).length + accepted.length;
  mark("114", "on", Boolean(callee), callee
    ? `accounts: after ${fromThisRun} rings to Sanjay from Priya, Ravi and Sunil in this run, the next was refused callee_limit ("${callee.json?.error?.message}") — more accounts do not raise the ceiling`
    : `accounts: ${fromThisRun} rings to Sanjay from three accounts were ALL accepted and no callee_limit came — this server predates 240 (re-run after it is applied)`,
    { ex: callee ? [ex("a further account rings the same partner", callee, true)] : [] });
}

/* ── ON: pre-join questions (the shipped pre-payment channel) ───────── */
async function preJoin() {
  const body = `Probe ${RUN}: will each part come with a practice sheet to work through afterwards?`;
  const settingsBefore = await api("dual", "GET", `/api/sessions/${CLS.prejoin}/questions/settings`);
  const ask = await api("newbie", "POST", `/api/sessions/${CLS.prejoin}/questions/prejoin`, { body });
  const callP = await start("newbie", CLS.prejoin);
  const list = await api("dual", "GET", `/api/sessions/${CLS.prejoin}/questions`);
  const seen = (list.json?.data?.questions ?? []).find((q) => (q.body ?? "").includes(RUN));
  mark("85", "on", ask.status === 201 && Boolean(seen) && refused(callP, "not_eligible"), `Meera (no seat) asks before paying: ${ask.status}; Anita sees it: ${Boolean(seen)}; a call from Meera ${callP.status}:${reason(callP)}`, { ex: [ex("a prospective learner asks before joining", ask, ask.status === 201), ex("the same person tries to call", callP, refused(callP, "not_eligible"))], imgs: await ev.shots("newbie", `/sessions/${CLS.prejoin}#prejoin`, { reuse: true }) });
  const phonesSeen = phoneFindings("partner's question list", list.text, [["Meera", ME.newbie.phone]]);
  mark("90", "on", Boolean(seen) && phonesSeen.length === 0 && !JSON.stringify(seen ?? {}).includes(ME.newbie.id), `the partner's view of the question: no phone (${phonesSeen.join("; ") || "clean"}), no asker id`, { ex: [ex("the partner's view", list, phonesSeen.length === 0)] });
  const withPhone = await api("ishani", "POST", `/api/sessions/${CLS.prejoin}/questions/prejoin`, { body: `Probe ${RUN}: please call me on 9876543210 before I pay for this class` });
  mark("90", "on", withPhone.status >= 400 && /QUESTION_CONTENT_NOT_ALLOWED/.test(withPhone.text), `a question carrying a phone number: ${withPhone.status} ${code(withPhone)}`, { ex: [ex("a number in the request", withPhone, withPhone.status >= 400)] });
  const b2 = `Probe ${RUN}: is there a recording for anyone who misses a part of it?`;
  const dup = await Promise.all([
    api("ishani", "POST", `/api/sessions/${CLS.prejoin}/questions/prejoin`, { body: b2 }),
    api("ishani", "POST", `/api/sessions/${CLS.prejoin}/questions/prejoin`, { body: b2 }),
  ]);
  const list2 = await api("dual", "GET", `/api/sessions/${CLS.prejoin}/questions`);
  const n2 = (list2.json?.data?.questions ?? []).filter((q) => q.body === b2).length;
  mark("88", "on", n2 === 1 && dup.filter((r) => r.status === 201).length === 1, `two simultaneous submissions: ${dup.map((r) => `${r.status}${code(r) ? `:${code(r)}` : ""}`).join(", ")}; questions with that text: ${n2}`, { ex: dup.map((r) => ex("simultaneous submission", r, true)) });
  const late = await api("newbie", "POST", `/api/sessions/${CLS.live}/questions/prejoin`, { body: `Probe ${RUN}: can I still ask about this class before it starts?` });
  mark("89", "on", late.status >= 400 && /SESSION_CLOSED/.test(late.text), `a class that has already started: ${late.status} ${code(late)}`, { ex: [ex("asking about a class that has started", late, /SESSION_CLOSED/.test(late.text))] });
  const close = await api("dual", "PUT", `/api/sessions/${CLS.prejoin}/questions/settings`, { enabled: false });
  undo.push(() => api("dual", "PUT", `/api/sessions/${CLS.prejoin}/questions/settings`, { enabled: settingsBefore.json?.data?.preJoinEnabled !== false }));
  const closed = await api("newbie", "POST", `/api/sessions/${CLS.prejoin}/questions/prejoin`, { body: `Probe ${RUN}: do I need anything installed before the first part?` });
  await undo.pop()();
  const reopened = await api("dual", "GET", `/api/sessions/${CLS.prejoin}/questions/settings`);
  const plain = !/(Anita|Ravi|Meera|Ishani|\+91|\d{10})/.test(closed.json?.error?.message ?? "");
  mark("87", "on", close.status === 200 && closed.status >= 400 && /PREJOIN_QUESTIONS_CLOSED/.test(closed.text) && plain, `the partner closes pre-join questions (${close.status}); the next one: ${closed.status} ${code(closed)} "${closed.json?.error?.message}" (names nobody: ${plain}); re-opened: ${JSON.stringify(reopened.json?.data)}`, { ex: [ex("asking after the partner closed questions", closed, closed.status >= 400)] });
  const p1 = await start("newbie", CLS.prejoin);
  const p2 = await start("dual", CLS.prejoin, ME.newbie.id);
  mark("86", "on", refused(p1, "not_eligible") && refused(p2, "not_eligible"), `before a seat: Meera -> Anita ${p1.status}:${reason(p1)}; Anita -> Meera ${p2.status}:${reason(p2)}`, { ex: [ex("the partner tries to ring a prospective learner", p2, refused(p2, "not_eligible"))] });
  // 34 — a learner at a call limit still reaches the Q&A.
  const q34 = await api("learner2", "POST", `/api/sessions/${CLS.second}/questions`, { body: "x" });
  const g34 = await api("learner2", "GET", `/api/sessions/${CLS.second}/questions`);
  const lim = await start("learner2", CLS.pool);
  mark("34", "on", (q34.status === 422 || q34.status === 400) && g34.status === 200, `Priya (call ${lim.status}:${reason(lim)}) posting to the class Q&A gets ${q34.status} ${code(q34)} (validation, not a limit), reading it ${g34.status}`, { ex: [ex("the Q&A after a call limit", q34, q34.status === 422 || q34.status === 400)], imgs: await ev.shots("learner2", `/sessions/${CLS.second}#qa`, { reuse: true }) });
  // 79 / 2 / 71 / 72 — join without calling, then the unpaid seat.
  const enrol = await api("newbie", "POST", `/api/sessions/${CLS.main}/enrol`);
  const t2 = await targets("newbie", CLS.main);
  mark("79", "on", enrol.status === 201 || /ALREADY|CONFLICT/.test(enrol.text), `Meera enrols with calls ON: ${enrol.status} seat ${enrol.json?.data?.seat ?? code(enrol)}`, { ex: [ex("enrol without calling", enrol, enrol.status === 201)] });
  mark("50", "on", enrol.status === 201 || /ALREADY|CONFLICT/.test(enrol.text), `joining works with calls ON (${enrol.status})`);
  if (t2.json?.data?.side !== "learner") { mark("2", "on", false, `could not arrange a reserved seat for Meera (enrol ${enrol.status} ${enrol.text.slice(0, 120)})`); return; }
  const u = await ctxFor("newbie");
  await go(u.page, `/sessions/${CLS.main}`);
  const ub = await u.page.locator("[data-in-app-call-button]").count();
  const us = await bothWidths(u.page, "Meera · reserved (unpaid) seat: no call button");
  await closeCtx(u);
  const st = await start("newbie", CLS.main);
  const inc = await api("dual", "GET", "/api/calls/incoming");
  mark("2", "on", ub === 0 && refused(st, "seat_not_confirmed") && t2.json?.data?.eligible === false && callOf(inc) === null, `reserved seat: buttons ${ub}; start ${st.status}:${reason(st)}; targets eligible ${t2.json?.data?.eligible} (${t2.json?.data?.reason}); nothing reaches Anita (incoming call ${callOf(inc)})`, { ex: [ex("an unpaid seat tries to call", st, refused(st, "seat_not_confirmed"))], imgs: us });
  mark("36", "on", ub === 0, `Meera (unpaid) sees no call section (${ub})`);
  mark("71", "on", refused(st, "seat_not_confirmed"), "access only after the authoritative paid state: the reserved seat is refused");
  const fake = await api("newbie", "POST", "/api/payments/confirm", { orderId: "00000000-0000-4000-8000-00000000f00d", razorpayOrderId: "order_probe", razorpayPaymentId: "pay_probe", razorpaySignature: "0".repeat(64) });
  const st2 = await start("newbie", CLS.main);
  mark("72", "on", fake.status >= 400 && refused(st2, "seat_not_confirmed"), `a forged browser 'success' -> ${fake.status} ${code(fake)}; still refused a call: ${st2.status}:${reason(st2)}`, { ex: [ex("a forged browser payment callback", fake, fake.status >= 400)] });
}

/* ── ON: 320 px, the iPhone safe area, the learner's bottom bar ──────── */
async function deviceCases() {
  await remember(NAV_FLAG);
  await patchFlag({ key: NAV_FLAG, audience: "mentor", enabled: false });
  await patchFlag({ key: NAV_FLAG, audience: "anonymous", enabled: false });
  await patchFlag({ key: NAV_FLAG, audience: "learner", enabled: true });
  await patchFlag({ key: NAV_FLAG, rollout: "all" });
  await sleep(SETTLE);
  const D = await ctxFor("learner", { width: 320, height: 568, mobile: true });
  const sizes = [];
  try {
    await go(D.page, `/sessions/${CLS.main}`);
    const navOn = await D.page.locator('[data-testid="mobile-bottom-nav"]').isVisible().catch(() => false);
    const cdp = await D.context.newCDPSession(D.page);
    let safe = "unsupported";
    try {
      await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 47, topMax: 47, left: 0, leftMax: 0, bottom: 34, bottomMax: 34, right: 0, rightMax: 0 } });
      safe = "applied";
    } catch (e) { safe = `unsupported (${String(e.message).split("\n")[0].slice(0, 80)})`; }
    const inset = await D.page.evaluate(() => {
      const d = document.createElement("div");
      d.style.cssText = "position:fixed;bottom:0;padding-bottom:env(safe-area-inset-bottom)";
      document.body.appendChild(d);
      const v = parseFloat(getComputedStyle(d).paddingBottom) || 0;
      d.remove();
      return v;
    });
    const g1 = await geometry(D.page, D.page.locator("[data-in-app-call-button]"));
    sizes.push(["call button", g1]);
    const s1 = await shot(D.page, `320px · Ravi · call button, bottom bar ${navOn ? "on" : "off"}, safe area ${safe}`);
    await D.page.locator("[data-in-app-call-button]").first().tap().catch(() => D.page.locator("[data-in-app-call-button]").first().click());
    await until(async () => (await phase(D.page)) !== null, { timeout: 30_000 });
    const gCancel = await geometry(D.page, D.page.getByRole("button", { name: /^Cancel call$/ }), { insetBottom: inset });
    sizes.push(["Cancel", gCancel]);
    const s2 = await shot(D.page, "320px · Ravi · calling dock over the bottom bar");
    uiHtml.push(["320 calling UI", await callHtml(D.page), "learner"]);
    await D.page.getByRole("button", { name: /^Cancel call$/ }).first().tap().catch(() => {});
    await D.page.locator('[data-call-phase="over"]').first().waitFor({ timeout: 15_000 }).catch(() => {});
    const gClose = await geometry(D.page, D.page.getByRole("button", { name: /^Close$/ }), { insetBottom: inset });
    sizes.push(["Close", gClose]);
    await D.page.getByRole("button", { name: /^Close$/ }).first().tap().catch(() => {});
    // The partner rings Ravi: the banner, then the live panel, on the phone.
    const ring = await start("dual", CLS.main, ME.learner.id);
    const rid = callOf(ring)?.id;
    const banner = await D.page.locator("[data-incoming-call-id]").first().waitFor({ timeout: 30_000 }).then(() => true).catch(() => false);
    const gAccept = await geometry(D.page, D.page.getByRole("button", { name: /^Accept call from/ }), { insetBottom: inset });
    const gDecline = await geometry(D.page, D.page.getByRole("button", { name: /^Decline call from/ }), { insetBottom: inset });
    sizes.push(["Accept", gAccept], ["Decline", gDecline]);
    const s3 = await shot(D.page, "320px · Ravi · incoming banner with the bottom bar");
    uiHtml.push(["320 incoming UI", await callHtml(D.page), "learner"]);
    await D.page.getByRole("button", { name: /^Accept call from/ }).first().tap().catch(() => {});
    await until(async () => (await phase(D.page)) === "connecting" || (await phase(D.page)) === "connected", { timeout: 20_000 });
    const gHang = await geometry(D.page, D.page.getByRole("button", { name: /^Hang up$/ }), { insetBottom: inset });
    const gMute = await geometry(D.page, D.page.getByRole("button", { name: /^Mute$/ }), { insetBottom: inset });
    sizes.push(["Hang up", gHang], ["Mute", gMute]);
    const s4 = await shot(D.page, "320px · Ravi · live panel (Mute, Hang up)");
    await D.page.getByRole("button", { name: /^Hang up$/ }).first().tap().catch(() => {});
    await D.page.locator('[data-call-phase="over"]').first().waitFor({ timeout: 15_000 }).catch(() => {});
    if (rid) await end("dual", rid);
    const all = [["call button", g1], ["Cancel", gCancel], ["Accept", gAccept], ["Decline", gDecline], ["Hang up", gHang]];
    mark("115", "on", navOn && all.every(([, g]) => g.present && g.inside && !g.covered && !g.clipped && !g.pageOverflow) && banner,
      `320x568, bottom bar visible ${navOn}: ${all.map(([n, g]) => geoText(n, g)).join(" · ")}`, { imgs: [s1, s2, s3, s4] });
    const dock = [["Cancel", gCancel], ["Accept", gAccept], ["Decline", gDecline], ["Hang up", gHang]];
    mark("116", "on", dock.every(([, g]) => g.present && g.inside && !g.covered), `safe area ${safe}, env(safe-area-inset-bottom) = ${inset}px; every dock action ends above ${568 - inset}px: ${dock.map(([n, g]) => `${n} bottom ${g.bottom}`).join(", ")}${safe.startsWith("unsupported") ? " — the inset could not be emulated; a profile-only check" : ""}`, { imgs: [s3, s4] });
  } finally { await closeCtx(D); }
  mark("117", "on", sizes.length >= 6 && sizes.every(([, g]) => g.present && g.w >= 44 && g.h >= 44), `touch profile 320 px: ${sizes.map(([n, g]) => `${n} ${g.present ? `${g.w}x${g.h}` : "absent"}`).join(", ")} (min 44x44)`);
  await restoreFlag(NAV_FLAG);
  delete flagBefore[NAV_FLAG];
  await sleep(SETTLE);
  await longName();
  await hangupWhileRinging();
  await declined();
}
async function longName() {
  const before = ME.mentor3.name;
  const long = "Sanjay Venkataraghavan Iyer-Subramaniam Krishnamoorthy Raghunathan";
  const set = await api("mentor3", "PATCH", "/api/me", { fullName: long });
  undo.push(() => api("mentor3", "PATCH", "/api/me", { fullName: before }));
  const L1 = await ctxFor("learner3", { width: 390, height: 844, mobile: true });
  const L2 = await ctxFor("learner3");
  try {
    await Promise.all([go(L1.page, "/progress"), go(L2.page, "/progress")]);
    const ring = await start("mentor3", CLS.pool, ME.learner3.id);
    const rid = callOf(ring)?.id;
    const ok1 = await L1.page.locator("[data-incoming-call-id]").first().waitFor({ timeout: 30_000 }).then(() => true).catch(() => false);
    const ok2 = await L2.page.locator("[data-incoming-call-id]").first().waitFor({ timeout: 30_000 }).then(() => true).catch(() => false);
    const measure = (page) => page.evaluate(() => {
      const s = document.querySelector("[data-incoming-call-id]");
      const h = s?.querySelector("h2");
      const se = document.scrollingElement ?? document.documentElement;
      return { text: h?.textContent ?? "", banner: s ? s.scrollWidth <= s.clientWidth + 1 : false, title: h ? h.scrollWidth <= h.clientWidth + 1 : false, page: se.scrollWidth <= window.innerWidth + 1, lines: h ? Math.round(h.getBoundingClientRect().height / parseFloat(getComputedStyle(h).lineHeight || "24")) : 0 };
    });
    const [m1, m2] = [await measure(L1.page), await measure(L2.page)];
    const shots = [await shot(L2.page, "1280px · Sunil · incoming from a 70-character partner name"), await shot(L1.page, "390px · Sunil · incoming from a 70-character partner name")];
    await L2.page.getByRole("button", { name: /^Decline call from/ }).first().click().catch(() => {});
    if (rid) await end("mentor3", rid);
    const ok = set.status === 200 && ok1 && ok2 && [m1, m2].every((m) => m.banner && m.title && m.page && m.text.includes("Krishnamoorthy"));
    mark("119", "on", ok, `name set ${set.status} (restored after); 390px: banner fits ${m1.banner}, title fits ${m1.title} (${m1.lines} lines), page overflow ${!m1.page}; 1280px: banner ${m2.banner}, title ${m2.title}, page ${!m2.page}`, { imgs: shots });
    uiHtml.push(["long-name banner", await callHtml(L1.page), "learner3"]);
  } finally {
    await closeCtx(L1); await closeCtx(L2);
    await undo.pop()();
  }
}
async function hangupWhileRinging() {
  const L = await ctxFor("learner3");
  try {
    await go(L.page, "/progress");
    const r = await start("dual", CLS.second, ME.learner3.id);
    const id = callOf(r)?.id;
    const banner = await L.page.locator("[data-incoming-call-id]").first().waitFor({ timeout: 30_000 }).then(() => true).catch(() => false);
    const before = await shot(L.page, "1280px · Sunil · ringing");
    const e = id ? await end("dual", id) : null;
    const gone = await until(async () => (await L.page.locator("[data-incoming-call-id]").count()) === 0, { timeout: 15_000 });
    const text = await L.page.locator("#in-app-call-host").innerText().catch(() => "");
    const after = await bothWidths(L.page, "Sunil · the caller hung up while it rang");
    const fin = id ? await poll("learner3", id) : null;
    const c = callOf(fin) ?? {};
    mark("S5-N7", "on", banner && Boolean(gone) && c.status === "ended" && c.endReason === "cancelled" && c.durationSeconds == null && /hung up/i.test(text),
      `banner ${banner}; after the caller's hang-up the banner went (${Boolean(gone)}), the host says "${text.replace(/\s+/g, " ").slice(0, 90)}"; ${c.status}/${c.endReason}, duration ${c.durationSeconds}`, { ex: e ? [ex("the caller cancels while it rings", e, callOf(e)?.status === "ended")] : [], imgs: [before, ...after] });
    uiHtml.push(["missed (cancelled) UI", await callHtml(L.page), "learner3"]);
  } finally { await closeCtx(L); }
}
async function declined() {
  const P = await ctxFor("dual");
  try {
    await go(P.page, `/sessions/${CLS.second}`);
    const row = P.page.locator('[data-class-call-section="partner"] li').filter({ hasText: (ME.learner2.name ?? "Priya").split(" ")[0] }).locator("[data-in-app-call-button]").first();
    await row.click().catch(() => {});
    await until(async () => (await phase(P.page)) !== null, { timeout: 30_000 });
    const id = await P.page.locator("[data-call-id]").first().getAttribute("data-call-id").catch(() => null);
    await api("learner2", "GET", "/api/calls/incoming");
    const dec = id ? await api("learner2", "POST", `/api/calls/${id}/respond`, { action: "decline", device: "probe-decline-01" }) : null;
    const over = await until(async () => (await phase(P.page)) === "over", { timeout: 20_000 });
    const text = await P.page.locator('[data-call-phase="over"]').first().innerText().catch(() => "");
    const shots = await bothWidths(P.page, "Anita · Priya declined");
    mark("S5-N8", "on", Boolean(over) && callOf(dec)?.status === "declined" && /can.t talk right now/i.test(text), `declined -> ${callOf(dec)?.status}; Anita's dock: "${text.replace(/\s+/g, " ").slice(0, 100)}"`, { ex: dec ? [ex("the learner declines", dec, callOf(dec)?.status === "declined")] : [], imgs: shots });
    mark("59", "on", same(base0.reads?.recSunil, await api("learner3", "GET", "/api/recommendations?limit=12")), "a declined call leaves recommendations identical (Sunil, vs the calls-OFF baseline)");
    uiHtml.push(["declined UI", await callHtml(P.page), "dual"]);
  } finally { await closeCtx(P); }
}

/* ── ON: 20 open/close cycles through the real UI, heap measured ─────── */
async function soak() {
  let free = os.freemem() / 2 ** 30;
  for (let i = 0; i < 18 && free < 2; i++) { await sleep(10_000); free = os.freemem() / 2 ** 30; }
  const L = await ctxFor("learner");
  try {
    const sid = CLS.main;
    let n = 0;
    const view = (id, status, extra = {}) => ({
      id, sessionId: sid, sessionTitle: "Soak", status, myRole: "caller", mySide: "learner", otherName: "Soak Partner",
      createdAt: new Date().toISOString(), ringExpiresAt: new Date(Date.now() + 45_000).toISOString(), answeredAt: null,
      connectedAt: null, endedAt: status === "ended" ? new Date().toISOString() : null, endReason: status === "ended" ? "cancelled" : null,
      endedByMe: status === "ended" ? true : null, durationSeconds: null, maxCallSeconds: 900, serverNow: new Date().toISOString(), ...extra,
    });
    const json = (data) => ({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, data }) });
    await L.context.route("**/api/calls**", (route) => {
      const u = new URL(route.request().url());
      const m = route.request().method();
      if (u.pathname === "/api/calls" && m === "POST") { n += 1; return route.fulfill({ ...json({ call: view(`50a50000-0000-4000-8000-${String(n).padStart(12, "0")}`, "requested"), existing: false, iceServers: [], turnConfigured: false }), status: 201 }); }
      if (u.pathname === "/api/calls/incoming") return route.fulfill(json({ call: null }));
      if (u.pathname.endsWith("/signal")) return route.fulfill(json({ id: 1 }));
      if (u.pathname.endsWith("/end")) { const id = u.pathname.split("/")[3]; return route.fulfill(json({ call: view(id, "ended"), alreadyEnded: false })); }
      if (u.pathname.startsWith("/api/calls/targets")) return route.continue();
      const id = u.pathname.split("/")[3];
      return route.fulfill(json({ call: view(id, "requested"), signals: [], events: [], featureOn: true }));
    });
    await go(L.page, `/sessions/${sid}`);
    const cdp = await L.context.newCDPSession(L.page);
    await cdp.send("HeapProfiler.enable").catch(() => {});
    const sample = async () => {
      await cdp.send("HeapProfiler.collectGarbage").catch(() => {});
      await L.page.waitForTimeout(300);
      const h = await cdp.send("Runtime.getHeapUsage").catch(() => ({ usedSize: 0 }));
      const d = await cdp.send("Memory.getDOMCounters").catch(() => ({ nodes: 0, jsEventListeners: 0, documents: 0 }));
      return { mb: h.usedSize / 2 ** 20, nodes: d.nodes, listeners: d.jsEventListeners };
    };
    // Which listeners, by event type, on window and document — so a growing
    // count names its source instead of leaving it to be guessed.
    await cdp.send("DOMDebugger.enable").catch(() => {});
    const listenerTypes = async () => {
      const out = {};
      for (const expr of ["window", "document"]) {
        const { result } = await cdp.send("Runtime.evaluate", { expression: expr }).catch(() => ({ result: {} }));
        if (!result?.objectId) continue;
        const { listeners = [] } = await cdp.send("DOMDebugger.getEventListeners", { objectId: result.objectId }).catch(() => ({}));
        for (const l of listeners) out[`${expr}:${l.type}`] = (out[`${expr}:${l.type}`] ?? 0) + 1;
      }
      return out;
    };
    // Every non-node EventTarget (and every media element) the page still
    // holds, by class, with its listener count. Window and document are not
    // the only things that carry listeners: the +21 that failed this case
    // (7 Oct 2026) was four closed RTCPeerConnections with five each, kept
    // alive by the engine's pending ICE-gather wait, and only a census of
    // every EventTarget could name them.
    const targetCensus = async () => {
      const g = "soak-census";
      const out = {};
      try {
        await cdp.send("HeapProfiler.collectGarbage").catch(() => {});
        const { result: proto } = await cdp.send("Runtime.evaluate", { expression: "EventTarget.prototype", objectGroup: g });
        const { objects } = await cdp.send("Runtime.queryObjects", { prototypeObjectId: proto.objectId, objectGroup: g });
        const { result: list } = await cdp.send("Runtime.callFunctionOn", {
          objectId: objects.objectId, objectGroup: g,
          functionDeclaration: "function () { return this.filter((o) => !(o instanceof Node) || o instanceof HTMLMediaElement); }",
        });
        const { result: props = [] } = await cdp.send("Runtime.getProperties", { objectId: list.objectId, ownProperties: true });
        for (const p of props) {
          if (!/^\d+$/.test(p.name) || !p.value?.objectId) continue;
          const cls = p.value.className || p.value.description || "?";
          const { listeners = [] } = await cdp.send("DOMDebugger.getEventListeners", { objectId: p.value.objectId }).catch(() => ({}));
          const row = (out[cls] ??= { n: 0, listeners: 0, types: {} });
          row.n += 1;
          row.listeners += listeners.length;
          for (const l of listeners) row.types[l.type] = (row.types[l.type] ?? 0) + 1;
        }
      } catch (e) {
        out.error = String(e?.message ?? e);
      } finally {
        await cdp.send("Runtime.releaseObjectGroup", { objectGroup: g }).catch(() => {});
      }
      return out;
    };
    /*
     * ⚠️  THE LEAK RULE IS A SLOPE AFTER WARM-UP, NOT "STRICTLY RISING".
     *     Until 10 Oct this failed on "GC'd heap strictly rising over 20
     *     cycles" at +0.31 MB against a 3 MB budget (heap read to 0.1 MB, so
     *     20 samples of a heap still warming its JIT/IC caches rise
     *     monotonically too). A shape over 20 cycles cannot tell warm-up from a
     *     leak, so the rule now measures what a leak IS — growth proportional
     *     to use — after the warm-up is over:
     *       · 10 warm-up cycles, then 30 measured, each sampled after a forced GC;
     *       · the least-squares slope over the measured cycles, projected over
     *         100 more calls, must stay within the 3 MB budget (≤ 30 KB/call);
     *       · the measured window's last-5 mean within 3 MB of its first-5;
     *       · NO resource class (RTCPeerConnection, MediaStream,
     *         MediaStreamTrack, media elements, any EventTarget) may grow by
     *         more than 2 objects across the measured window. This census was
     *         REPORTED before; it is ASSERTED now, which is the stricter half:
     *         it names a retained object, where a heap number only hints.
     */
    const rows = [];
    const WARM = 10;
    const ITER = 40;
    let typesAfterFirst = null;
    let censusAfterFirst = null;
    for (let i = 0; i < ITER; i++) {
      await L.page.locator("[data-in-app-call-button]").first().click();
      await L.page.locator("[data-call-phase]").first().waitFor({ timeout: 15_000 });
      // Wait for THIS cycle's RTCPeerConnection, so every cycle makes and closes one.
      await L.page.waitForFunction((k) => (window.__probe?.made ?? 0) > k, i, { timeout: 8_000 }).catch(() => {});
      await L.page.getByRole("button", { name: /^Cancel call$/ }).first().click();
      await L.page.locator('[data-call-phase="over"]').first().waitFor({ timeout: 15_000 });
      await L.page.getByRole("button", { name: /^Close$/ }).first().click();
      await L.page.waitForFunction(() => document.getElementById("in-app-call-host")?.getAttribute("data-call-host-mode") === "idle", null, { timeout: 15_000 }).catch(() => {});
      rows.push(await sample());
      // The baseline is the END of the warm-up, so what the census and the
      // listener types compare is growth during steady use.
      if (i === WARM - 1) { typesAfterFirst = await listenerTypes(); censusAfterFirst = await targetCensus(); }
    }
    const typesAtEnd = await listenerTypes();
    const censusAtEnd = await targetCensus();
    const signed = (d) => `${d >= 0 ? "+" : ""}${d}`;
    const typeGrowth = Object.entries(typesAtEnd)
      .map(([k, n]) => [k, n - (typesAfterFirst?.[k] ?? 0)])
      .filter(([, d]) => d !== 0)
      .map(([k, d]) => `${k} ${signed(d)}`)
      .join(", ") || "none on window/document";
    const censusFailed = censusAtEnd.error || censusAfterFirst?.error;
    const censusRows = censusFailed ? [] : [...new Set([...Object.keys(censusAfterFirst ?? {}), ...Object.keys(censusAtEnd)])]
      .map((k) => {
        const a = censusAfterFirst?.[k] ?? { n: 0, listeners: 0 };
        const b = censusAtEnd[k] ?? { n: 0, listeners: 0 };
        return [k, b.n - a.n, b.listeners - a.listeners];
      })
      .filter(([, dn, dl]) => dn !== 0 || dl !== 0);
    const censusGrowth = censusFailed ? `census failed: ${censusFailed}`
      : censusRows.map(([k, dn, dl]) => `${k} ${signed(dn)} (listeners ${signed(dl)})`).join(", ") || "no change";
    const retained = censusRows.filter(([, dn]) => dn > 2).map(([k, dn]) => `${k} ${signed(dn)}`);
    const info = await pcInfo(L.page);
    const measured = rows.slice(WARM);
    const mbs = measured.map((r) => r.mb);
    const mean = (xs) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
    const growth = mean(mbs.slice(-5)) - mean(mbs.slice(0, 5));
    // Least-squares slope, MB per call, over the measured cycles.
    const xs = mbs.map((_, i) => i), mx = mean(xs), my = mean(mbs);
    const slope = xs.reduce((a, x, i) => a + (x - mx) * (mbs[i] - my), 0) / Math.max(1e-9, xs.reduce((a, x) => a + (x - mx) ** 2, 0));
    const projected = slope * 100;
    const nodesGrow = measured.at(-1).nodes - measured[0].nodes;
    const listenersGrow = measured.at(-1).listeners - measured[0].listeners;
    const ok = !censusFailed && growth <= 3 && projected <= 3 && retained.length === 0 && info?.open === 0 && info?.tracksLive === 0 && listenersGrow <= 20;
    const img = await shot(L.page, `1280px · after ${ITER} open/close cycles`);
    mark("S5-N10", "on", ok, `free RAM ${free.toFixed(1)} GB; ${WARM} warm-up + ${ITER - WARM} measured cycles (call API intercepted, real CallController/CallEngine/RTCPeerConnection, ${info?.made} peer connections made, ${info?.open} still open, live mic tracks ${info?.tracksLive}); heap MB (all) ${rows.map((r) => r.mb.toFixed(2)).join(" ")}; measured slope ${(slope * 1024).toFixed(1)} KB/call → ${projected.toFixed(2)} MB over 100 calls (limit 3); last-5 minus first-5 of the measured window = ${growth.toFixed(2)} MB (limit 3); resource classes grown by > 2 objects: ${retained.join(", ") || "none"}; DOM nodes ${signed(nodesGrow)}, listeners ${signed(listenersGrow)} (per sample ${measured.map((r) => r.listeners).join(" ")}; window/document by type, cycle ${WARM} → ${ITER}: ${typeGrowth}; every EventTarget by class, cycle ${WARM} → ${ITER}: ${censusGrowth}; peer connections still in memory after GC: ${info?.states?.length ?? "?"})`, { imgs: [img] });
  } finally { await closeCtx(L); }
}

/* ── after the calls: number and secret scans ────────────────────────── */
async function scans() {
  /*
   * The leak class behind the first 11/14 failure (6 Oct 2026). A POST to an
   * /api/calls path fell through to the HTML 404 page, and that page carried
   * the caller's OWN phone and email, because the root layout serialised them
   * into the RSC payload of every page. The scans below strip the viewer's
   * own number, because it is not another person's, so this checks for it
   * directly: on a page, on the 404 page, and on an /api/calls path that does
   * not exist, which must now answer JSON.
   */
  const ownHtml = [];
  const ownChecked = [];
  for (const p of ["learner", "dual"]) {
    const mine = [ME[p]?.phone?.replace(/\D/g, "").slice(-10), ME[p]?.email].filter((x) => x && x.length >= 6);
    for (const path of ["/", "/no-such-page-s5", "/api/calls/00000000-0000-4000-8000-000000000000/no-such-action"]) {
      const r = await api(p, path.startsWith("/api/") ? "POST" : "GET", path, path.startsWith("/api/") ? {} : undefined);
      const ctype = r.status ? String(r.json ? "application/json" : "text/html") : "unreachable";
      ownChecked.push(`${path} ${r.status} ${ctype}`);
      if (!r.status) ownHtml.push(`${p} ${path}: unreachable`);
      if (mine.some((x) => String(r.text ?? "").includes(x))) ownHtml.push(`${NAME[p]} ${path} [${r.status} ${ctype}]: carries the viewer's own phone or email`);
      if (path.startsWith("/api/") && !(r.status === 404 && r.json?.ok === false)) ownHtml.push(`${path}: answered ${r.status} ${ctype}, not a JSON 404`);
    }
  }
  const phones = Object.entries(ME).map(([p, m]) => [NAME[p], m.phone]).filter(([, x]) => x);
  const csv = join(ROOT, "mock-data", "profiles.csv");
  if (driver !== "supabase" && existsSync(csv)) {
    const [h, ...ls] = readFileSync(csv, "utf8").split(/\r?\n/).filter(Boolean);
    const at = h.split(",").indexOf("phone");
    for (const l of ls) { const d = (l.split(",")[at] ?? "").replace(/\D/g, ""); if (d.length >= 10) phones.push(["seeded person", d.slice(-10)]); }
  }
  const learnerPhones = ["learner", "learner2", "learner3", "newbie"].map((p) => [NAME[p], ME[p].phone]).filter(([, x]) => x);
  const partnerPhones = ["dual", "mentor3"].map((p) => [NAME[p], ME[p].phone]).filter(([, x]) => x);
  const seenBy = (personas) => apiLog.filter((r) => personas.includes(String(r.persona ?? "").replace(/#.*$/, "")));
  const f11 = seenBy(["dual", "mentor3"]).flatMap((r) => phoneFindings(`${r.method} ${r.path} [${r.status} ${r.ctype ?? "json"}] (${r.persona})`, String(r.text ?? "").split(ME[String(r.persona).replace(/#.*$/, "")]?.phone?.slice(-10) ?? "\u0000").join(""), learnerPhones));
  const f11ui = uiHtml.filter(([, , p]) => ["dual", "mentor3"].includes(p)).flatMap(([l, h]) => phoneFindings(l, h, learnerPhones));
  mark("11", "on", apiLog.length > 0 && f11.length + f11ui.length === 0, `${seenBy(["dual", "mentor3"]).length} call responses and ${uiHtml.filter(([, , p]) => ["dual", "mentor3"].includes(p)).length} UI snapshots on the partners' side, scanned for the learners' numbers: ${[...f11, ...f11ui].slice(0, 3).join(" | ") || "none found"}`);
  const f12 = seenBy(["learner", "learner2", "learner3", "newbie"]).flatMap((r) => phoneFindings(`${r.method} ${r.path} (${r.persona})`, r.text, partnerPhones));
  const f12ui = uiHtml.filter(([, , p]) => !["dual", "mentor3"].includes(p)).flatMap(([l, h]) => phoneFindings(l, h, partnerPhones));
  mark("12", "on", f12.length + f12ui.length === 0, `${seenBy(["learner", "learner2", "learner3", "newbie"]).length} call responses and ${uiHtml.length - f11ui.length} UI snapshots on the learners' side, scanned for the partners' numbers: ${[...f12, ...f12ui].slice(0, 3).join(" | ") || "none found"}`);
  const f13 = uiHtml.flatMap(([l, h]) => phoneFindings(l, h, phones));
  mark("13", "on", uiHtml.length >= 6 && f13.length === 0, `${uiHtml.length} call UI snapshots (${uiHtml.map(([l]) => l).join(", ")}): ${f13.slice(0, 3).join(" | ") || "no number"}`);
  const own = (r) => ME[String(r.persona ?? "").replace(/#.*$/, "")]?.phone?.slice(-10);
  const notOwn = (r, list) => list.filter(([, ph]) => !own(r) || !ph || ph.slice(-10) !== own(r));
  const f14 = apiLog.flatMap((r) => phoneFindings(`${r.method} ${r.path} [${r.status} ${r.ctype ?? "json"}] to ${r.persona}`, own(r) ? String(r.text ?? "").split(own(r)).join("") : r.text, notOwn(r, phones)));
  mark("14", "on", apiLog.length >= 20 && f14.length === 0 && ownHtml.length === 0, `${apiLog.length} /api/calls responses scanned against ${phones.length} stored numbers: ${f14.slice(0, 3).join(" | ") || "none found"}; the viewer's OWN phone and email on ${ownChecked.length} fall-through responses (Ravi, Anita: ${[...new Set(ownChecked)].join(", ")}): ${ownHtml.slice(0, 3).join(" | ") || "absent, and the unknown /api/calls path answers a JSON 404"}`);
  const env = envLocal();
  const secrets = ["SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SERVICE_ROLE_KEY_QA", "CRON_SECRET", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET", "OTP_HASH_SECRET", "SESSION_ACTIVITY_SECRET", "E2E_ARRANGE_SECRET", "SALES_LOGIN_PASSWORD_SCRYPT", "TEST_LOGIN_PASSWORD_SCRYPT"]
    .map((k) => [k, env[k]]).filter(([, v]) => v && v.length >= 12);
  const hay = [...apiLog.map((r) => r.text ?? ""), ...uiHtml.map(([, h]) => h)].join("\n");
  const leaked = secrets.filter(([, v]) => hay.includes(v)).map(([k]) => k);
  mark("111", "on", leaked.length === 0, `${secrets.length} configured secrets compared (values never printed) against ${apiLog.length} call responses and ${uiHtml.length} call UI snapshots: ${leaked.join(", ") || "none present"}`);
}

/* ── static guarantees (code, not runtime) ───────────────────────────── */
function staticCases() {
  const code = CALL_CODE();
  const logs = code.flatMap((f) => [...stripComments(readFileSync(f, "utf8")).matchAll(/console\.(log|info|debug|error|warn)\(([^)]*)/g)].map((m) => `${relp(f)}: console.${m[1]}(${m[2].slice(0, 40)}`));
  const allowedLogs = logs.filter((l) => !/iceConfig\.ts: console\.warn\(`\[calls\] \$\{w\}`/.test(l));
  const sql = CALL_SQL().map((f) => [relp(f), stripComments(readFileSync(f, "utf8"))]);
  // A column read, not a word in a comment or a string (the flag description says "phone number").
  const phoneSql = sql.filter(([, s]) => /\bphone\b/i.test(s.replace(/'(?:[^']|'')*'/g, "''"))).map(([f]) => f);
  mark("15", "on", allowedLogs.length === 0 && phoneSql.length === 0, `console calls in call code other than the ICE warning: ${allowedLogs.join("; ") || "none"}; call SQL reading a phone column: ${phoneSql.join(", ") || "none"}`);
  const files = [...walk(join(ROOT, "src")), ...walk(join(ROOT, "supabase", "migrations"))];
  const leaks = files.filter((f) => !OWN.some((re) => re.test(relp(f))) && CALL_TABLES.test(readFileSync(f, "utf8"))).map(relp);
  mark("60", "on", leaks.length === 0, `files outside the call feature naming a call table: ${leaks.join(", ") || "none"}`);
  mark("62", "on", leaks.length === 0, "calls are stored only in their own five tables, which no other code names");
  const imports = code.filter((f) => /from\s+["']@\/lib\/(recommendations|search|leadops|payments|discovery|sales)\b/.test(readFileSync(f, "utf8"))).map(relp);
  mark("62", "on", imports.length === 0, `call code importing LeadOps/sales/payments/search: ${imports.join(", ") || "none"}`);
  mark("67", "on", imports.length === 0 && leaks.length === 0, "calls never read LeadOps suppression and LeadOps never reads calls");
  mark("68", "on", leaks.length === 0, "no CRM/LeadOps code names a call table");
  const envs = [...new Set(code.flatMap((f) => [...readFileSync(f, "utf8").matchAll(/process\.env\.([A-Z0-9_]+)/g)].map((m) => m[1])))];
  const badEnv = envs.filter((e) => !/^(CALL_TURN_URL|CALL_TURN_USERNAME|CALL_TURN_CREDENTIAL|CRON_SECRET)$/.test(e));
  mark("76", "on", badEnv.length === 0, `environment read by call code: ${envs.join(", ") || "none via process.env (iceConfig takes an env object)"}; anything else: ${badEnv.join(", ") || "none"}`);
  const client = walk(join(ROOT, "src", "components", "calls")).filter((f) => !/\.test\./.test(f));
  const recorder = client.filter((f) => /MediaRecorder|captureStream|video:\s*true/.test(stripComments(readFileSync(f, "utf8")))).map(relp);
  const audioOnly = readFileSync(join(ROOT, "src", "components", "calls", "callEngine.ts"), "utf8").includes("getUserMedia({ audio: true, video: false })");
  mark("91", "on", recorder.length === 0 && audioOnly, `recorder APIs in the call client: ${recorder.join(", ") || "none"}; microphone asked for audio only: ${audioOnly}`);
  const admin = [...walk(join(ROOT, "src", "app", "admin")), ...walk(join(ROOT, "src", "app", "api", "admin"))]
    .filter((f) => CALL_TABLES.test(readFileSync(f, "utf8")) || /@\/lib\/calls\b/.test(readFileSync(f, "utf8"))).map(relp);
  mark("18", "on", admin.length === 0, `admin pages/routes reaching calls: ${admin.join(", ") || "none"}`);
  const createTables = sql.flatMap(([, s]) => [...s.matchAll(/create table public\.(call_\w+|partner_call_preferences)\s*\(([\s\S]*?)\n\);/g)].map((m) => [m[1], m[2]]));
  const phoneCols = createTables.filter(([, b]) => /\b(phone|mobile|msisdn)\w*\s+(text|varchar)/i.test(b)).map(([t]) => t);
  mark("17", "on", createTables.length >= 5 && phoneCols.length === 0, `call tables created in 229: ${createTables.map(([t]) => t).join(", ")}; with a phone-like column: ${phoneCols.join(", ") || "none"}`);
  const schemas = readFileSync(join(ROOT, "src", "lib", "calls", "validation.ts"), "utf8");
  mark("92", "on", /\.strict\(\)/.test(schemas) && /MAX_SIGNAL_BYTES/.test(schemas), "signals accept only closed SDP/ICE shapes and are size-capped (validation.ts) — no audio can be stored");
}

/* ── cards and rows ──────────────────────────────────────────────────── */
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "case";
function catalogueTitles() {
  const p = join(ROOT, "tests", "owner-cases", "cases.json");
  const map = new Map();
  if (!existsSync(p)) return map;
  for (const c of JSON.parse(readFileSync(p, "utf8"))) if (c.suite === SUITE) map.set(String(c.id), c.title);
  return map;
}
function pglitePhase(c) { const pg = pgliteFor(c); return pg ? { ok: pg.ok, lines: pg.lines } : null; }
const NO_GENERIC_OFF = new Set(["41", "42", "43", "44", "45", "46", "47", "48", "49", "50", "51", "52", "53", "54", "61", "69", "70", "75", "77", "78", "80", "81", "82", "83", "84", "85", "87", "88", "89", "90", "99", "100", "4", "S5-N3", "S5-N12"]);
async function writeAll() {
  const titles = catalogueTitles();
  const rows = [];
  let k = 0;
  const previous = existsSync(ROWS) ? JSON.parse(readFileSync(ROWS, "utf8")) : [];
  for (const c of CASES) {
    const isN = c.id.startsWith("S5-");
    if (isN) k += 1;
    const title = isN ? c.title : (titles.get(c.id) ?? c.title ?? c.id);
    const r = R.get(c.id);
    const pg = pglitePhase(c);
    if (["not-applicable", "removed", "owned-elsewhere"].includes(c.result)) {
      rows.push({ suite: SUITE, id: c.id, title, check: c.check, statusOff: "n/a", statusOn: "n/a", result: c.result, note: c.note });
      continue;
    }
    if (!r && !pg) {
      const old = previous.find((x) => x.id === c.id);
      if (old && ONLY.length) { rows.push(old); continue; }
      // Not executed in this run: no row (a skipped case is not a failure).
      continue;
    }
    if ((r ? r.off === null : Boolean(pg)) && !NO_GENERIC_OFF.has(c.id) && base0.generic) mark(c.id, "off", base0.generic.ok, base0.generic.detail);
    const rr = R.get(c.id) ?? { off: null, on: null, offD: [], onD: [], ex: [], imgs: [] };
    let on = rr.on;
    if (pg) on = on === "FAIL" || !pg.ok ? "FAIL" : "PASS";
    const off = rr.off ?? "n/a";
    const statusOn = on ?? "n/a";
    const failed = off === "FAIL" || statusOn === "FAIL";
    const executed = statusOn !== "n/a" || off !== "n/a";
    const firstFail = [...rr.offD, ...rr.onD, ...(pg?.lines ?? [])].find((d) => d.startsWith("✗"));
    const result = !executed ? "fail" : failed ? "fail" : c.result;
    const note = !executed ? "NOT EXECUTED: no check ran for this case in this run." : failed ? `FAILED: ${firstFail ?? "a check failed"}` : c.note;
    rows.push({ suite: SUITE, id: c.id, title, check: c.check, statusOff: off, statusOn, result, note });
    if (!ev) continue;
    const n = isN ? 450 + k : 300 + Number(c.id);
    const details = [
      `check: ${c.check}`, ...(c.note ? [`in-app wording: ${c.note}`] : []),
      `calls OFF: ${off}`, ...rr.offD, `calls ON: ${statusOn}`, ...rr.onD,
      ...(pg ? [`PGlite evidence (vitest, ${vitest.at ?? "time unknown"}):`, ...pg.lines] : []),
    ];
    await ev.runCase(n, c.id, slug(title), title, async () => ({ pass: !failed && executed, details, exchanges: rr.ex.slice(0, 6), imgs: rr.imgs.slice(0, 8) }));
  }
  mkdirSync(join(ROOT, "reports", "owner-suites", "fragments"), { recursive: true });
  writeFileSync(ROWS, `${JSON.stringify(rows, null, 2)}\n`);
  writeFileSync(FRAGMENT, `${JSON.stringify(rows.map((x) => ({ ...x, statusOff: x.statusOff.toLowerCase(), statusOn: x.statusOn.toLowerCase() })), null, 2)}\n`);
  return rows;
}

/* ── run ─────────────────────────────────────────────────────────────── */
const started = Date.now();
let blocked = null;
process.on("SIGINT", async () => { console.log("\n  interrupted — restoring…"); await restoreAll().catch(() => {}); process.exit(2); });
try {
  await main();
} catch (e) {
  blocked = e?.stack ?? String(e);
  console.error(`\n  probe stopped: ${blocked}`);
} finally {
  await restoreAll().catch((e) => console.error(`  !! restore failed: ${e.message}`));
  for (const c of openCtx) await c.context.close().catch(() => {});
  await mediaBrowser?.close().catch(() => {});
}
let rows = [];
try {
  rows = await writeAll();
} catch (e) {
  console.error(`  could not write cards/rows: ${e.stack ?? e}`);
}
if (ev) {
  await ev.close();
  if (existsSync(join(OUT, "summary.json"))) copyFileSync(join(OUT, "summary.json"), join(OUT, "summary-s5-calls.json"));
}
const count = (pred) => rows.filter(pred).length;
console.log(`\n  rows: ${rows.length} · pass ${count((r) => r.result === "pass")} · updated ${count((r) => r.result === "updated")} · not-applicable ${count((r) => r.result === "not-applicable")} · removed ${count((r) => r.result === "removed")} · fail ${count((r) => r.result === "fail")} · ${Math.round((Date.now() - started) / 1000)} s`);
console.log(`  rows: ${relp(ROWS)} · cards: ${relp(OUT)}\n`);
process.exit(blocked ? 2 : count((r) => r.result === "fail") > 0 ? 1 : 0);
