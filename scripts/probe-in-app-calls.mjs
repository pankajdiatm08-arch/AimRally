#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  PROBE — IN-APP VOICE CALLS (migration 229), END TO END, ON A LOCAL SERVER
 * ═══════════════════════════════════════════════════════════════════════
 *  Establishes a REAL WebRTC call between two Chromium contexts (fake
 *  microphone, fake permission prompt), through the real UI, the real API
 *  and the real database driver the server booted — and checks every rule
 *  the owner set around it. One screenshot (at least) per case, under
 *  screenshots/new-features/in-app-calls/NN-<slug>--<pass|fail>.png.
 *
 *    node scripts/probe-in-app-calls.mjs [baseUrl]      default http://127.0.0.1:3000
 *    npm run probe:in-app-calls -- http://127.0.0.1:3200
 *
 *  ⚠️  LOCAL DRIVERS ONLY. Refuses `driver=supabase` (read from /api/health):
 *      it signs in through /api/dev/mock-signin and flips a real flag.
 *
 *  ⚠️  IT CHANGES TWO THINGS AND PUTS BOTH BACK, EVEN ON FAILURE:
 *        · `enableInAppCalls` — rollout AND the learner/mentor audiences,
 *          through the real admin API as `admin`;
 *        · the partner's own "allow in-app calls" switch.
 *      It also gives `rahul` a RESERVED (unpaid) seat in the main class via
 *      the real enrol API, to have an unpaid learner to refuse. That hold
 *      expires on its own (15 minutes) and is idempotent across runs.
 *
 *  ⚠️  RATE LIMITS ARE REAL. Per pair per hour (6) and per caller per day
 *      (30). Each case uses its own pair so the probe can be re-run a few
 *      times an hour; a case that hits a limit left by an EARLIER run is
 *      reported BLOCKED (not FAIL), and case 32 counts an immediate 429 as
 *      the limit holding.
 *
 *  Exit: 0 every automated case passed · 1 a case failed · 2 blocked
 *  (server unreachable, wrong driver, Playwright missing, or a case could
 *  not be arranged).
 *
 *  Personas (mock-data): partner `dual` (Anita) runs the paid class
 *  …0009, where `learner` (Ravi) holds a CONFIRMED, paid seat. `learner2`
 *  (Priya) and `learner3` (Sunil) are confirmed in Anita's …0014. Ravi's
 *  seat in …0002 was released (withdrawn) and his …0004 order refunded.
 *  `ishani` has no relationship to any of Anita's classes.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const BASE = (process.argv[2] ?? process.env.BASE_URL ?? "http://127.0.0.1:3000").replace(/\/+$/, "");
const OUT = join(process.cwd(), "screenshots", "new-features", "in-app-calls");
const FLAG = "enableInAppCalls";
const REASON = "probe:in-app-calls";

const CLASS_MAIN = "11111111-1111-4111-8111-000000000009"; // Anita's paid class; Ravi confirmed + paid
const CLASS_SECOND = "11111111-1111-4111-8111-000000000014"; // Anita's; Priya and Sunil confirmed
const CLASS_WITHDRAWN = "11111111-1111-4111-8111-000000000002"; // Ravi's seat released
const CLASS_REFUNDED = "11111111-1111-4111-8111-000000000004"; // cancelled; Ravi's order refunded

const FLAG_SETTLE_MS = 6_500; // the flag cache is 5s per module instance (src/lib/config/flags.ts)
const NAV_TIMEOUT = 90_000; // a cold dev server compiles a route on first visit

/* ── results ─────────────────────────────────────────────────────────── */

/** @typedef {"PASS"|"FAIL"|"BLOCKED"|"NOT_AUTOMATED"} Status */
const results = [];
const pendingShots = []; // { n, slug, part, buffer }

function record(n, slug, title, status, detail) {
  results.push({ n, slug, title, status, detail });
  const mark = { PASS: "PASS", FAIL: "FAIL", BLOCKED: "BLOCKED", NOT_AUTOMATED: "N/A " }[status];
  console.log(`  [${mark}] ${String(n).padStart(2, "0")} ${title}${detail ? `\n          ${detail}` : ""}`);
}

function shot(n, slug, part, buffer) {
  if (buffer) pendingShots.push({ n, slug, part, buffer });
}

/* ── HTTP ────────────────────────────────────────────────────────────── */

const personas = new Map(); // name -> { cookie, cookies, userId }
const apiLog = []; // every call-API response body seen, for the phone scan

async function signIn(as) {
  if (personas.has(as)) return personas.get(as);
  const res = await fetch(`${BASE}/api/dev/mock-signin`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ as }),
  });
  if (!res.ok) throw new Error(`mock-signin as ${as}: HTTP ${res.status}`);
  const json = await res.json();
  const cookies = (res.headers.getSetCookie?.() ?? []).map((line) => {
    const [pair] = line.split(";");
    const eq = pair.indexOf("=");
    return { name: pair.slice(0, eq).trim(), value: pair.slice(eq + 1).trim() };
  });
  // Both readers need the PAIR — mock_uid alone reads as signed out (bootId.ts).
  if (!cookies.some((c) => c.name === "mock_uid") || !cookies.some((c) => c.name === "mock_boot")) {
    throw new Error(`mock-signin as ${as} did not set mock_uid + mock_boot`);
  }
  const p = { cookies, cookie: cookies.map((c) => `${c.name}=${c.value}`).join("; "), userId: json?.data?.userId };
  personas.set(as, p);
  return p;
}

async function api(as, method, path, body) {
  const headers = { "content-type": "application/json" };
  if (as) headers.cookie = (await signIn(as)).cookie;
  const started = Date.now();
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  const out = { method, path, as: as ?? "anonymous", body, status: res.status, json, text, ms: Date.now() - started };
  if (path.startsWith("/api/calls")) apiLog.push(out);
  return out;
}

const reasonOf = (r) => r?.json?.error?.reason ?? null;
const codeOf = (r) => r?.json?.error?.code ?? null;
const callOf = (r) => r?.json?.data?.call ?? null;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(fn, { timeout = 30_000, every = 500 } = {}) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    last = await fn().catch(() => undefined);
    if (last) return last;
    await sleep(every);
  }
  return last;
}

/* ── the flag and the partner's switch ───────────────────────────────── */

let flagBefore = null;
let flagTouched = false;
let prefBefore = null;

async function readFlag() {
  const r = await api("admin", "GET", "/api/admin/flags");
  const rows = r.json?.data?.flags ?? [];
  return rows.find((f) => f.key === FLAG) ?? null;
}

async function patchFlag(body) {
  const r = await api("admin", "PATCH", "/api/admin/flags", { ...body, reason: REASON });
  if (r.json?.ok !== true) throw new Error(`PATCH /api/admin/flags ${JSON.stringify(body)} -> ${r.status} ${r.text.slice(0, 200)}`);
}

async function flagOn() {
  flagTouched = true;
  // Audiences first, so the moment the master goes on it reaches exactly
  // learners and partners — never signed-out visitors.
  await patchFlag({ key: FLAG, audience: "learner", enabled: true });
  await patchFlag({ key: FLAG, audience: "mentor", enabled: true });
  await patchFlag({ key: FLAG, audience: "anonymous", enabled: false });
  await patchFlag({ key: FLAG, rollout: "all" });
  await sleep(FLAG_SETTLE_MS);
}

async function flagOff() {
  flagTouched = true;
  await patchFlag({ key: FLAG, rollout: "none" });
  await sleep(FLAG_SETTLE_MS);
}

async function restoreFlag() {
  if (!flagTouched || !flagBefore) return;
  try {
    // The master first (back to its old rollout), then the audiences, so the
    // flag is never briefly on for an audience it was not on for.
    await patchFlag({ key: FLAG, rollout: flagBefore.rollout ?? (flagBefore.enabled ? "all" : "none") });
    for (const [audience, field] of [["learner", "learnerEnabled"], ["mentor", "mentorEnabled"], ["anonymous", "anonymousEnabled"]]) {
      const value = flagBefore[field];
      await patchFlag({ key: FLAG, audience, enabled: typeof value === "boolean" ? value : null });
    }
    console.log(`\n  restored ${FLAG}: rollout=${flagBefore.rollout} learner=${flagBefore.learnerEnabled} mentor=${flagBefore.mentorEnabled} anonymous=${flagBefore.anonymousEnabled}`);
  } catch (e) {
    console.error(`\n  !! could not restore ${FLAG}: ${e.message} — restore it from /admin/flags`);
  }
}

async function restorePreference() {
  if (prefBefore === null) return;
  const r = await api("dual", "PUT", "/api/calls/preference", { allowLearnerCalls: prefBefore });
  if (r.json?.ok !== true) console.error(`  !! could not restore the partner's call switch (${r.status})`);
}

/* ── evidence ────────────────────────────────────────────────────────── */

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/** A small rendered card of request/response pairs, for API-only cases. */
async function card(cardPage, title, exchanges, verdict) {
  if (!cardPage) return null;
  const rows = exchanges.map((x) => `
    <div class="x">
      <div class="req"><b>${esc(x.method)}</b> ${esc(x.path)} <span class="as">as ${esc(x.as)}</span></div>
      ${x.body !== undefined ? `<pre class="body">${esc(JSON.stringify(x.body))}</pre>` : ""}
      <div class="res s${String(x.status)[0]}">HTTP ${x.status}</div>
      <pre>${esc((x.text ?? "").slice(0, 700))}</pre>
    </div>`).join("");
  await cardPage.setContent(`<!doctype html><html><head><style>
    body{font:14px system-ui,sans-serif;margin:24px;color:#0f172a;background:#fff}
    h1{font-size:18px;margin:0 0 4px} .v{font-weight:700;margin-bottom:16px}
    .v.pass{color:#15803d} .v.fail{color:#b91c1c}
    .x{border:1px solid #cbd5e1;border-radius:10px;padding:10px 12px;margin:10px 0}
    .req{font-family:ui-monospace,monospace} .as{color:#64748b}
    .res{font-weight:700;margin-top:6px} .s2{color:#15803d} .s4{color:#b45309} .s5{color:#b91c1c}
    pre{white-space:pre-wrap;word-break:break-all;background:#f8fafc;padding:8px;border-radius:6px;margin:6px 0 0;font-size:12px}
    .body{background:#eef2ff}
  </style></head><body><h1>${esc(title)}</h1>
  <div class="v ${verdict ? "pass" : "fail"}">${verdict ? "PASS" : "FAIL"}</div>${rows}</body></html>`);
  return cardPage.screenshot({ fullPage: true });
}

/* ── the phone-number scan (cases 11-14) ─────────────────────────────── */

function knownPhones() {
  const path = join(process.cwd(), "mock-data", "profiles.csv");
  if (!existsSync(path)) return [];
  const [header, ...lines] = readFileSync(path, "utf8").split(/\r?\n/).filter(Boolean);
  const at = header.split(",").indexOf("phone");
  if (at < 0) return [];
  return lines
    .map((l) => (l.split(",")[at] ?? "").replace(/\D/g, ""))
    .filter((d) => d.length >= 10)
    .map((d) => d.slice(-10));
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const ISO = /\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:?\d{2})?/g;
const INDIAN_MOBILE = /(?<!\d)(?:\+?91[\s-]?)?[6-9]\d{9}(?!\d)/;

/** Strip what legitimately looks numeric: ids, instants, and the browsers' own SDP. */
function scrub(text) {
  let value = text;
  try {
    const json = JSON.parse(text);
    for (const s of json?.data?.signals ?? []) delete s.payload; // opaque browser SDP/ICE, not ours
    value = JSON.stringify(json);
  } catch { /* not JSON */ }
  return value.replace(UUID, "").replace(ISO, "");
}

function phoneFindings(label, text, phones) {
  const found = [];
  for (const p of phones) if (text.includes(p)) found.push(`${label}: contains a stored phone number (…${p.slice(-4)})`);
  if (INDIAN_MOBILE.test(scrub(text))) found.push(`${label}: contains a phone-shaped number`);
  if (/"phone[A-Za-z]*"\s*:/.test(text)) found.push(`${label}: has a phone field`);
  return found;
}

/* ── browser helpers ─────────────────────────────────────────────────── */

const MEDIA_ARGS = [
  "--use-fake-ui-for-media-stream",
  "--use-fake-device-for-media-stream",
  "--allow-loopback-in-peer-connection",
  "--disable-features=WebRtcHideLocalIpsWithMdns",
  "--autoplay-policy=no-user-gesture-required",
];

async function contextFor(browser, persona, viewport = { width: 1280, height: 860 }) {
  const context = await browser.newContext({ viewport, permissions: ["microphone"] });
  if (persona) {
    const p = await signIn(persona);
    await context.addCookies(p.cookies.map((c) => ({ ...c, url: BASE })));
  }
  // Record every RTCPeerConnection the page makes, so the probe can ask the
  // BROWSER (not our UI) whether the call really connected.
  await context.addInitScript(() => {
    const Native = window.RTCPeerConnection;
    if (!Native || window.__probePcs) return;
    window.__probePcs = [];
    window.RTCPeerConnection = class extends Native {
      constructor(...args) {
        super(...args);
        window.__probePcs.push(this);
      }
    };
  });
  const page = await context.newPage();
  const callRequests = [];
  page.on("request", (req) => {
    try {
      if (new URL(req.url()).pathname.startsWith("/api/calls")) callRequests.push(`${req.method()} ${new URL(req.url()).pathname}`);
    } catch { /* ignore */ }
  });
  page.on("response", async (res) => {
    try {
      if (new URL(res.url()).pathname.startsWith("/api/calls")) {
        apiLog.push({ method: res.request().method(), path: new URL(res.url()).pathname, as: persona, status: res.status(), text: await res.text() });
      }
    } catch { /* body unavailable */ }
  });
  return { context, page, callRequests, persona };
}

async function goto(page, path) {
  const res = await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
  return res;
}

const pcStates = (page) => page.evaluate(() => (window.__probePcs ?? []).map((pc) => pc.connectionState)).catch(() => []);

async function bothConnected(a, b) {
  const [sa, sb] = [await pcStates(a), await pcStates(b)];
  return sa.includes("connected") && sb.includes("connected") ? { a: sa, b: sb } : null;
}

async function snap(page, { full = false } = {}) {
  return page.screenshot({ fullPage: full }).catch(() => null);
}

/** Desktop and phone width, for UI states the owner wants seen at both. */
async function snapBothWidths(n, slug, label, page) {
  shot(n, slug, `${label}-1280`, await snap(page));
  const before = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await sleep(400);
  shot(n, slug, `${label}-390`, await snap(page));
  if (before) await page.setViewportSize(before);
}

async function callHtml(page) {
  return page.evaluate(() => {
    const host = document.getElementById("in-app-call-host")?.outerHTML ?? "";
    const section = [...document.querySelectorAll("[data-class-call-section]")].map((e) => e.outerHTML).join("");
    return host + section;
  }).catch(() => "");
}

/* ── main ────────────────────────────────────────────────────────────── */

async function main() {
  console.log(`\n  in-app calls probe against ${BASE}\n`);

  // Preflight: reachable, and NOT a real Supabase project.
  let health;
  try {
    health = await fetch(`${BASE}/api/health`, { cache: "no-store" }).then((r) => r.json());
  } catch (e) {
    console.error(`  BLOCKED: ${BASE} is not reachable (${e.message}). Start a local server first.`);
    return 2;
  }
  const driver = health?.data?.driver;
  if (driver === "supabase" || !driver) {
    console.error(`  BLOCKED: refusing to run against driver=${driver ?? "unknown"} — local drivers only (mock or pglite).`);
    return 2;
  }
  console.log(`  driver: ${driver}\n`);

  let chromium;
  try {
    ({ chromium } = await import("@playwright/test"));
  } catch {
    console.error("  BLOCKED: @playwright/test is not installed (npm install; npm run e2e:install).");
    return 2;
  }

  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });

  let browser;
  try {
    browser = await chromium.launch({ args: MEDIA_ARGS });
  } catch (e) {
    console.error(`  BLOCKED: Chromium did not launch (${e.message.split("\n")[0]}). Run npm run e2e:install.`);
    return 2;
  }

  const phones = knownPhones();
  const contexts = [];
  const open = async (persona, viewport) => {
    const c = await contextFor(browser, persona, viewport);
    contexts.push(c);
    return c;
  };

  try {
    // Who is who — ids come from the server, never assumed.
    const [anita, ravi, , ishani] = await Promise.all(
      ["dual", "learner", "rahul", "ishani", "learner2", "learner3"].map((p) => signIn(p)));
    await signIn("admin");

    flagBefore = await readFlag();
    if (!flagBefore) {
      console.error(`  BLOCKED: ${FLAG} is not in /api/admin/flags — is migration 229 applied / the mock seed current?`);
      return 2;
    }
    console.log(`  ${FLAG} before: rollout=${flagBefore.rollout} learner=${flagBefore.learnerEnabled} mentor=${flagBefore.mentorEnabled} anonymous=${flagBefore.anonymousEnabled}\n`);

    const cards = await open(null, { width: 900, height: 700 });

    /* ── 35. Flag OFF: no button, no watcher, API refuses ─────────────── */
    {
      const n = 35, slug = "flag-off-no-button-no-polling";
      await flagOff();
      const L = await open("learner");
      L.callRequests.length = 0;
      const nav = await goto(L.page, `/sessions/${CLASS_MAIN}`);
      await sleep(7_000); // longer than one watcher interval: a mounted watcher would have polled
      const button = await L.page.locator("[data-in-app-call-button]").count();
      const host = await L.page.locator("#in-app-call-host").count();
      const polled = [...L.callRequests];
      const start = await api("learner", "POST", "/api/calls", { sessionId: CLASS_MAIN });
      const incoming = await api("dual", "GET", "/api/calls/incoming");
      const ok = (nav?.status() ?? 0) < 400 && button === 0 && host === 0 && polled.length === 0
        && start.status === 403 && codeOf(start) === "FEATURE_DISABLED" && incoming.status === 403;
      record(n, slug, "Flag OFF: no call button, no watcher polling, API refuses", ok ? "PASS" : "FAIL",
        `button=${button} host=${host} /api/calls requests during load=${polled.length} start=${start.status} ${codeOf(start)} incoming=${incoming.status}`);
      shot(n, slug, "learner-class-page-1280", await snap(L.page, { full: true }));
      shot(n, slug, "api", await card(cards.page, "35 — flag OFF: the API refuses", [start, incoming], ok));
      await L.context.close();
    }

    await flagOn();

    // The partner allows calls (restored at the end).
    const prefNow = await api("dual", "GET", "/api/calls/preference");
    prefBefore = prefNow.json?.data?.allowLearnerCalls === true;
    const prefSet = await api("dual", "PUT", "/api/calls/preference", { allowLearnerCalls: true });
    if (prefSet.json?.data?.allowLearnerCalls !== true) {
      console.error(`  BLOCKED: could not switch the partner's calls on (${prefSet.status} ${prefSet.text.slice(0, 160)})`);
      return 2;
    }

    /* ── 4. Anonymous ─────────────────────────────────────────────────── */
    {
      const n = 4, slug = "anonymous-cannot-call";
      const start = await api(null, "POST", "/api/calls", { sessionId: CLASS_MAIN });
      const incoming = await api(null, "GET", "/api/calls/incoming");
      const targets = await api(null, "GET", `/api/calls/targets?sessionId=${CLASS_MAIN}`);
      const ok = start.status === 401 && incoming.status === 401 && targets.status === 401;
      record(n, slug, "Anonymous visitor cannot call", ok ? "PASS" : "FAIL", `start=${start.status} incoming=${incoming.status} targets=${targets.status}`);
      shot(n, slug, "api", await card(cards.page, "04 — anonymous cannot call", [start, incoming, targets], ok));
    }

    /* ── 5. Unrelated signed-in user ──────────────────────────────────── */
    {
      const n = 5, slug = "unrelated-user-refused";
      const start = await api("ishani", "POST", "/api/calls", { sessionId: CLASS_MAIN });
      const named = await api("ishani", "POST", "/api/calls", { sessionId: CLASS_MAIN, calleeId: anita.userId });
      const targets = await api("ishani", "GET", `/api/calls/targets?sessionId=${CLASS_MAIN}`);
      const ok = start.status === 403 && reasonOf(start) === "not_eligible" && named.status === 403
        && targets.json?.data?.side === null && (targets.json?.data?.targets ?? []).length === 0;
      record(n, slug, "Unrelated signed-in user is refused", ok ? "PASS" : "FAIL",
        `start=${start.status} ${reasonOf(start)} named=${named.status} ${reasonOf(named)} targets.side=${targets.json?.data?.side}`);
      shot(n, slug, "api", await card(cards.page, "05 — an unrelated user learns nothing", [start, named, targets], ok));
    }

    /* ── 7. IDOR ──────────────────────────────────────────────────────── */
    {
      const n = 7, slug = "idor-arbitrary-target-refused";
      const notPartner = await api("learner", "POST", "/api/calls", { sessionId: CLASS_MAIN, calleeId: ishani.userId });
      const nobody = await api("learner", "POST", "/api/calls", { sessionId: CLASS_MAIN, calleeId: "7d0a3f0e-0000-4000-8000-0000000c0de7" });
      const partnerToStranger = await api("dual", "POST", "/api/calls", { sessionId: CLASS_MAIN, calleeId: ishani.userId });
      const ok = [notPartner, nobody, partnerToStranger].every((r) => r.status === 403 && reasonOf(r) === "not_eligible");
      record(n, slug, "An arbitrary target id is refused (IDOR), in both directions", ok ? "PASS" : "FAIL",
        [notPartner, nobody, partnerToStranger].map((r) => `${r.status}:${reasonOf(r)}`).join(" "));
      shot(n, slug, "api", await card(cards.page, "07 — arbitrary target ids are refused", [notPartner, nobody, partnerToStranger], ok));
    }

    /* ── 9. Withdrawn / refunded ──────────────────────────────────────── */
    {
      const n = 9, slug = "withdrawn-and-refunded-refused";
      const withdrawn = await api("learner", "POST", "/api/calls", { sessionId: CLASS_WITHDRAWN });
      const refunded = await api("learner", "POST", "/api/calls", { sessionId: CLASS_REFUNDED });
      const ok = withdrawn.status === 403 && reasonOf(withdrawn) === "seat_not_confirmed" && refunded.status === 403;
      record(n, slug, "Withdrawn (released seat) and refunded learners are refused", ok ? "PASS" : "FAIL",
        `withdrawn=${withdrawn.status}:${reasonOf(withdrawn)} refunded+cancelled=${refunded.status}:${reasonOf(refunded)}` +
        " · a CONFIRMED seat with a refunded order (seat_refunded) is covered by src/lib/db/pglite/inAppCalls.test.ts");
      shot(n, slug, "api", await card(cards.page, "09 — withdrawn and refunded learners are refused", [withdrawn, refunded], ok));
    }

    /* ── 2. Unpaid (reserved) learner ─────────────────────────────────── */
    {
      const n = 2, slug = "unpaid-learner-no-button-403";
      const enrol = await api("rahul", "POST", `/api/sessions/${CLASS_MAIN}/enrol`);
      const targets = await api("rahul", "GET", `/api/calls/targets?sessionId=${CLASS_MAIN}`);
      if (targets.json?.data?.side !== "learner") {
        record(n, slug, "Unpaid learner cannot call", "BLOCKED",
          `could not arrange a reserved seat for rahul (enrol=${enrol.status} ${enrol.text.slice(0, 120)})`);
      } else {
        const U = await open("rahul");
        await goto(U.page, `/sessions/${CLASS_MAIN}`);
        const button = await U.page.locator("[data-in-app-call-button]").count();
        const start = await api("rahul", "POST", "/api/calls", { sessionId: CLASS_MAIN });
        const ok = button === 0 && start.status === 403 && reasonOf(start) === "seat_not_confirmed"
          && targets.json?.data?.eligible === false;
        record(n, slug, "Unpaid learner: no button, API 403", ok ? "PASS" : "FAIL",
          `button=${button} start=${start.status}:${reasonOf(start)} targets.reason=${targets.json?.data?.reason}`);
        shot(n, slug, "unpaid-class-page-1280", await snap(U.page, { full: true }));
        shot(n, slug, "api", await card(cards.page, "02 — an unpaid (reserved) seat cannot call", [enrol, targets, start], ok));
        await U.context.close();
      }
    }

    /* ── 1, 19-24, 17, 27, 60, 11-14: the real call ───────────────────── */
    const P = await open("dual");
    const L = await open("learner");
    let csvBefore = null;
    let mainCallId = null;
    {
      const n = 1, slug = "eligible-learner-calls-partner";
      await goto(P.page, `/sessions/${CLASS_MAIN}`);
      await goto(L.page, `/sessions/${CLASS_MAIN}`);
      const button = L.page.locator("[data-in-app-call-button]").first();
      const visible = await button.isVisible().catch(() => false);
      const label = visible ? (await button.innerText()).trim() : "";
      shot(n, slug, "learner-class-page-button-1280", await snap(L.page));
      shot(n, slug, "partner-class-page-1280", await snap(P.page));

      if (!visible) {
        record(n, slug, "Eligible paid learner can call the partner (real WebRTC)", "FAIL", "no 'Call in app' button for the confirmed learner");
      } else {
        // Counted with both pages already loaded, so only the call itself sits between before and after.
        csvBefore = driver === "mock" ? recommendationCsvCounts() : null;
        await button.click();
        const calling = await until(async () => (await L.page.locator("[data-call-phase]").first().getAttribute("data-call-phase")) ?? null, { timeout: 30_000 });
        mainCallId = await L.page.locator("[data-call-id]").first().getAttribute("data-call-id").catch(() => null);
        const banner = await P.page.locator("[data-incoming-call-id]").first().waitFor({ timeout: 30_000 }).then(() => true).catch(() => false);
        shot(n, slug, "learner-calling-1280", await snap(L.page));
        shot(n, slug, "partner-incoming-banner-1280", await snap(P.page));
        shot(n, slug, "partner-incoming-banner-390", await (async () => {
          const before = P.page.viewportSize();
          await P.page.setViewportSize({ width: 390, height: 844 });
          await sleep(300);
          const b = await snap(P.page);
          if (before) await P.page.setViewportSize(before);
          return b;
        })());

        let connected = null;
        if (banner) {
          await P.page.getByRole("button", { name: /^Accept call from/ }).click();
          connected = await until(() => bothConnected(L.page, P.page), { timeout: 45_000, every: 750 });
        }
        const uiConnected = connected
          ? await until(async () => {
              const [a, b] = await Promise.all([
                L.page.locator('[data-call-phase="connected"]').count(),
                P.page.locator('[data-call-phase="connected"]').count(),
              ]);
              return a > 0 && b > 0;
            }, { timeout: 15_000 })
          : false;
        if (connected) {
          await sleep(3_000); // let the timer run, so the recorded duration is real
          await snapBothWidths(n, slug, "learner-connected", L.page);
          await snapBothWidths(n, slug, "partner-connected", P.page);
        }

        /* ── 17. A third person, while the call is LIVE ─────────────────── */
        {
          const t = 17, tslug = "third-user-cannot-read-call";
          if (!mainCallId) {
            record(t, tslug, "A third user cannot read the call or its signals", "BLOCKED", "no call id to probe");
          } else {
            const read = await api("ishani", "GET", `/api/calls/${mainCallId}?since=0`);
            const sig = await api("ishani", "POST", `/api/calls/${mainCallId}/signal`, { kind: "ice", payload: { candidate: "" } });
            const endIt = await api("ishani", "POST", `/api/calls/${mainCallId}/end`, { reason: "hangup" });
            const answer = await api("ishani", "POST", `/api/calls/${mainCallId}/respond`, { action: "accept", device: "probe-third-0001" });
            const ok = [read, sig, endIt, answer].every((r) => r.status === 404);
            record(t, tslug, "A third user cannot read, signal, answer or end the call", ok ? "PASS" : "FAIL",
              [read, sig, endIt, answer].map((r) => r.status).join(" "));
            shot(t, tslug, "api", await card(cards.page, "17 — a third user reads nothing", [read, sig, endIt, answer], ok));
          }
        }

        // Phone scan of the call UI while it is up (11-14 collects below).
        uiHtml.push(["learner call UI", await callHtml(L.page)], ["partner call UI", await callHtml(P.page)]);
        fullHtml.push(["learner page", await L.page.content(), anita.userId], ["partner page", await P.page.content(), ravi.userId]);

        // Hang up from the learner's side.
        if (connected) await L.page.getByRole("button", { name: /^Hang up$/ }).click().catch(() => undefined);
        const overL = await L.page.locator('[data-call-phase="over"]').first().waitFor({ timeout: 20_000 }).then(() => true).catch(() => false);
        const overP = await P.page.locator('[data-call-phase="over"]').first().waitFor({ timeout: 20_000 }).then(() => true).catch(() => false);
        shot(n, slug, "learner-ended-1280", await snap(L.page));
        shot(n, slug, "partner-ended-1280", await snap(P.page));

        const ok = visible && /Call in app/.test(label) && !!calling && banner && !!connected && uiConnected && overL && overP;
        record(n, slug, "Eligible paid learner calls the partner — real WebRTC connects both ways", ok ? "PASS" : "FAIL",
          `button="${label}" banner=${banner} rtc learner=${JSON.stringify(connected?.a ?? [])} partner=${JSON.stringify(connected?.b ?? [])} ui-connected=${uiConnected} ended=${overL}/${overP}`);

        /* ── 19-24. Lifecycle, and 27. duplicate hang-up ───────────────── */
        {
          const t = 19, tslug = "lifecycle-requested-ringing-connected-ended";
          const final = mainCallId ? await api("learner", "GET", `/api/calls/${mainCallId}?since=0`) : null;
          const events = (final?.json?.data?.events ?? []).map((e) => e.to);
          const call = final?.json?.data?.call;
          const lifecycle = ["requested", "ringing", "accepted", "connected", "ended"];
          const inOrder = lifecycle.every((s, i) => events[i] === s);
          const ok2 = !!final && final.status === 200 && inOrder && call?.status === "ended" && Number(call?.durationSeconds) >= 1;
          record(t, tslug, "Lifecycle requested → ringing → accepted → connected → ended, with a duration", ok2 ? "PASS" : "FAIL",
            `events=${events.join(">")} status=${call?.status} duration=${call?.durationSeconds}s endReason=${call?.endReason}`);
          shot(t, tslug, "api", await card(cards.page, "19-23 — the whole lifecycle, as recorded", final ? [final] : [], ok2));

          const d = 27, dslug = "duplicate-hangup-idempotent";
          const again1 = mainCallId ? await api("learner", "POST", `/api/calls/${mainCallId}/end`, { reason: "hangup" }) : null;
          const again2 = mainCallId ? await api("dual", "POST", `/api/calls/${mainCallId}/end`, { reason: "hangup" }) : null;
          const ok3 = [again1, again2].every((r) => r?.status === 200 && r?.json?.data?.alreadyEnded === true && callOf(r)?.status === "ended");
          record(d, dslug, "A duplicate hang-up is harmless (200, alreadyEnded)", ok3 ? "PASS" : "FAIL",
            `${again1?.status}:${again1?.json?.data?.alreadyEnded} ${again2?.status}:${again2?.json?.data?.alreadyEnded}`);
          shot(d, dslug, "api", await card(cards.page, "27 — hanging up twice", [again1, again2].filter(Boolean), ok3));
        }
      }
    }

    /* ── 60. Recommendation / search / LeadOps / payment tables ───────── */
    {
      const n = 60, slug = "recommendation-tables-untouched";
      const staticFindings = staticIsolationScan();
      if (driver === "mock") {
        const after = recommendationCsvCounts();
        const changed = Object.keys(after).filter((k) => after[k] !== csvBefore?.[k]);
        const ok = changed.length === 0 && staticFindings.length === 0;
        record(n, slug, "A call leaves recommendation, search, LeadOps and payment rows untouched", ok ? "PASS" : "FAIL",
          `live row counts (mock CSVs) changed: ${changed.join(", ") || "none"} · static: ${staticFindings.join("; ") || "clean"}`);
        shot(n, slug, "evidence", await card(cards.page, "60 — row counts across a real call",
          [{ method: "COUNT", path: "mock-data/*.csv", as: "probe", status: ok ? 200 : 500, text: JSON.stringify({ before: csvBefore, after }, null, 1) }], ok));
      } else {
        record(n, slug, "A call leaves recommendation, search, LeadOps and payment rows untouched",
          staticFindings.length === 0 ? "NOT_AUTOMATED" : "FAIL",
          `on ${driver} the database lives inside the server process, so live row counts are not reachable over HTTP; ` +
          `asserted in-process by src/lib/db/pglite/inAppCalls.test.ts ("calls feed nothing else") and in-chain by migration 229 · static: ${staticFindings.join("; ") || "clean"}`);
        shot(n, slug, "evidence", await card(cards.page, "60 — isolation (static scan; live counts are in-process)",
          [{ method: "SCAN", path: "src/lib/calls src/components/calls src/app/api/calls 229_*.sql", as: "probe", status: staticFindings.length ? 500 : 200, text: staticFindings.join("\n") || "no reference to recommendation, search, LeadOps or payment-write paths" }], staticFindings.length === 0));
      }
    }

    /* ── 6. The partner calls a learner ───────────────────────────────── */
    {
      const n = 6, slug = "partner-calls-eligible-learner";
      // A finished call's summary sits in the dock for a while; clear it.
      for (const page of [P.page, L.page]) await page.getByRole("button", { name: /^Close$/ }).click().catch(() => undefined);
      await goto(P.page, `/sessions/${CLASS_MAIN}`);
      await goto(L.page, `/progress`);
      const row = P.page.locator('[data-class-call-section="partner"] [data-in-app-call-button]').first();
      const hasRow = await row.isVisible().catch(() => false);
      shot(n, slug, "partner-learner-list-1280", await snap(P.page));
      let connected = null;
      let banner = false;
      if (hasRow) {
        await row.click();
        banner = await L.page.locator("[data-incoming-call-id]").first().waitFor({ timeout: 30_000 }).then(() => true).catch(() => false);
        shot(n, slug, "learner-incoming-banner-1280", await snap(L.page));
        shot(n, slug, "partner-calling-1280", await snap(P.page));
        if (banner) {
          await L.page.getByRole("button", { name: /^Accept call from/ }).click();
          connected = await until(() => bothConnected(L.page, P.page), { timeout: 45_000, every: 750 });
          await sleep(1_500);
          shot(n, slug, "partner-connected-1280", await snap(P.page));
          shot(n, slug, "learner-connected-1280", await snap(L.page));
          await P.page.getByRole("button", { name: /^Hang up$/ }).click().catch(() => undefined);
          await P.page.locator('[data-call-phase="over"]').first().waitFor({ timeout: 20_000 }).catch(() => undefined);
        }
      }
      const ok = hasRow && banner && !!connected;
      record(n, slug, "The partner calls an eligible learner — real WebRTC connects", ok ? "PASS" : "FAIL",
        `learner row=${hasRow} banner=${banner} rtc=${JSON.stringify(connected ?? {})}`);
      shot(n, slug, "partner-ended-1280", await snap(P.page));
      uiHtml.push(["partner list UI", await callHtml(P.page)]);
    }

    /* ── 31. A rapid double tap is one call ───────────────────────────── */
    let doubleTapId = null;
    {
      const n = 31, slug = "double-tap-one-call";
      const [a, b] = await Promise.all([
        api("learner3", "POST", "/api/calls", { sessionId: CLASS_SECOND }),
        api("learner3", "POST", "/api/calls", { sessionId: CLASS_SECOND }),
      ]);
      const limited = [a, b].some((r) => r.status === 429);
      const ids = [callOf(a)?.id, callOf(b)?.id];
      doubleTapId = ids[0] ?? null;
      const ok = !!ids[0] && ids[0] === ids[1] && [a, b].filter((r) => r.json?.data?.existing === true).length === 1;
      if (limited) {
        record(n, slug, "A rapid double tap starts one call", "BLOCKED", "rate-limited by an earlier run (Sunil → Anita); re-run after an hour");
      } else {
        record(n, slug, "A rapid double tap starts one call", ok ? "PASS" : "FAIL",
          `statuses=${a.status},${b.status} ids equal=${ids[0] === ids[1]} existing=${a.json?.data?.existing},${b.json?.data?.existing}`);
      }
      shot(n, slug, "api", await card(cards.page, "31 — two taps, one call", [a, b], ok && !limited));
      if (doubleTapId) await api("learner3", "POST", `/api/calls/${doubleTapId}/end`, { reason: "hangup" });
    }

    /* ── 24. Unanswered → missed (the partner's app is open) ──────────── */
    {
      const n = 24, slug = "unanswered-call-is-missed";
      for (const page of [P.page]) await page.getByRole("button", { name: /^Close$/ }).click().catch(() => undefined);
      await goto(P.page, "/progress");
      const start = await api("learner3", "POST", "/api/calls", { sessionId: CLASS_SECOND });
      const id = callOf(start)?.id;
      if (!id) {
        record(n, slug, "An unanswered call becomes missed", start.status === 429 ? "BLOCKED" : "FAIL",
          `could not start (${start.status}:${reasonOf(start)})`);
      } else {
        // The caller is the probe, not a browser — so it has to keep polling
        // like a caller's tab would, or the call reads as abandoned (25s).
        const heartbeat = setInterval(() => void api("learner3", "GET", `/api/calls/${id}?since=0`).catch(() => undefined), 3_000);
        const banner = await P.page.locator("[data-incoming-call-id]").first().waitFor({ timeout: 30_000 }).then(() => true).catch(() => false);
        shot(n, slug, "partner-ringing-not-answered-1280", await snap(P.page));
        const ringing = await api("learner3", "GET", `/api/calls/${id}?since=0`);
        // Nobody answers. The ring window is 45s; poll past it.
        const missed = await until(async () => {
          const r = await api("learner3", "GET", `/api/calls/${id}?since=0`);
          return callOf(r)?.status && callOf(r).status !== "requested" && callOf(r).status !== "ringing" ? r : null;
        }, { timeout: 90_000, every: 3_000 });
        clearInterval(heartbeat);
        await sleep(2_500);
        shot(n, slug, "partner-after-window-1280", await snap(P.page));
        const ok = banner && callOf(ringing)?.status === "ringing" && callOf(missed)?.status === "missed";
        record(n, slug, "An unanswered call (callee's app open) rings, then becomes missed", ok ? "PASS" : "FAIL",
          `banner=${banner} while-ringing=${callOf(ringing)?.status} after-window=${callOf(missed)?.status}`);
        shot(n, slug, "api", await card(cards.page, "24 — not answered within the window", [start, ringing, missed].filter(Boolean), ok));
      }
    }

    /* ── 32. Rate limit ───────────────────────────────────────────────── */
    {
      const n = 32, slug = "rate-limit-per-pair";
      const tries = [];
      let limited = null;
      for (let i = 0; i < 9 && !limited; i++) {
        const r = await api("learner2", "POST", "/api/calls", { sessionId: CLASS_SECOND });
        tries.push(r);
        if (r.status === 429) limited = r;
        else if (callOf(r)?.id) await api("learner2", "POST", `/api/calls/${callOf(r).id}/end`, { reason: "hangup" });
        else break;
      }
      const ok = !!limited && codeOf(limited) === "RATE_LIMITED" && ["pair_limit", "daily_limit"].includes(reasonOf(limited));
      record(n, slug, "Calls are rate-limited (per pair per hour, per caller per day)", ok ? "PASS" : "FAIL",
        `attempts=${tries.length} last=${tries.at(-1)?.status}:${reasonOf(tries.at(-1))}`);
      shot(n, slug, "api", await card(cards.page, "32 — the rate limit holds", tries.slice(-3), ok));
    }

    /* ── 39. Flag off mid-way ─────────────────────────────────────────── */
    {
      const n = 39, slug = "flag-off-midway";
      const live = await api("learner", "POST", "/api/calls", { sessionId: CLASS_MAIN });
      const id = callOf(live)?.id;
      await flagOff();
      const fresh = await api("learner", "POST", "/api/calls", { sessionId: CLASS_MAIN });
      const watcher = await api("dual", "GET", "/api/calls/incoming");
      const ended = id ? await api("learner", "POST", `/api/calls/${id}/end`, { reason: "hangup" }) : null;
      await flagOn();
      const ok = !!id && fresh.status === 403 && codeOf(fresh) === "FEATURE_DISABLED" && watcher.status === 403
        && ended?.status === 200 && callOf(ended)?.status === "ended";
      record(n, slug, "Flag switched off mid-way: new calls refused, ending the existing call still works",
        !id && live.status === 429 ? "BLOCKED" : ok ? "PASS" : "FAIL",
        `before=${live.status} new=${fresh.status}:${codeOf(fresh)} watcher=${watcher.status} end=${ended?.status}:${callOf(ended)?.status}`);
      shot(n, slug, "api", await card(cards.page, "39 — switched off mid-way", [live, fresh, watcher, ended].filter(Boolean), ok));
    }

    /* ── 41. Search and discover carry no call UI ─────────────────────── */
    {
      const n = 41, slug = "search-discover-unaffected";
      const S = await open("learner");
      const out = [];
      for (const path of ["/search", "/discover"]) {
        S.callRequests.length = 0;
        const res = await goto(S.page, path);
        await sleep(7_000);
        out.push({ path, status: res?.status() ?? 0, requests: S.callRequests.length, ui: await S.page.locator("#in-app-call-host [data-incoming-call-id], [data-class-call-section]").count() });
        shot(n, slug, `${path.slice(1)}-1280`, await snap(S.page));
      }
      const ok = out.every((o) => o.status < 400 && o.requests === 0 && o.ui === 0);
      record(n, slug, "Search and discover show no call UI and make no call requests", ok ? "PASS" : "FAIL",
        `${out.map((o) => `${o.path}=${o.status}, ${o.requests} call requests`).join("; ")} · the golden comparison (node scripts/probe-search-discover-golden.mjs) is run by the owner, not here`);
      await S.context.close();
    }

    /* ── 69/75. Checkout still renders ────────────────────────────────── */
    {
      const n = 69, slug = "checkout-still-renders";
      const C = await open("rahul");
      C.callRequests.length = 0;
      const res = await goto(C.page, `/sessions/${CLASS_MAIN}/checkout`);
      await sleep(7_000);
      const status = res?.status() ?? 0;
      const text = (await C.page.locator("main").innerText().catch(() => "")).trim();
      const ui = await C.page.locator("[data-incoming-call-id], [data-class-call-section]").count();
      const ok = status > 0 && status < 400 && text.length > 20 && C.callRequests.length === 0 && ui === 0;
      record(n, slug, "Checkout still renders, with no call UI and no call polling", ok ? "PASS" : "FAIL",
        `status=${status} main text=${text.length} chars, call requests=${C.callRequests.length}, call UI=${ui}`);
      shot(n, slug, "checkout-1280", await snap(C.page, { full: true }));
      await C.context.close();
    }

    /* ── 11-14. No phone number anywhere ──────────────────────────────── */
    {
      const n = 11, slug = "no-phone-numbers";
      const findings = [];
      for (const r of apiLog) findings.push(...phoneFindings(`${r.method} ${r.path} (${r.as})`, r.text ?? "", phones));
      for (const [label, html] of uiHtml) findings.push(...phoneFindings(label, html, phones));
      // The OTHER person's number must not be anywhere in the page at all.
      // (A page may carry the viewer's own number — that is theirs.)
      const phoneOf = readPhonesById();
      for (const [label, html, otherId] of fullHtml) {
        const other = phoneOf.get(otherId);
        if (other && html.includes(other)) findings.push(`${label}: contains the other party's phone number`);
      }
      const ok = findings.length === 0 && apiLog.length > 0;
      record(n, slug, "No phone number in any call API response or call UI (11-14)", ok ? "PASS" : "FAIL",
        `${apiLog.length} call API responses and ${uiHtml.length} UI snapshots scanned against ${phones.length} stored numbers` +
        (findings.length ? ` · ${findings.slice(0, 4).join(" | ")}` : ""));
      shot(n, slug, "evidence", await card(cards.page, "11-14 — no phone number anywhere",
        [{ method: "SCAN", path: `${apiLog.length} responses, ${uiHtml.length} UI snapshots`, as: "probe", status: ok ? 200 : 500, text: findings.join("\n") || "clean" }], ok));
    }

    return 0;
  } catch (e) {
    console.error(`\n  probe aborted: ${e.stack ?? e.message}`);
    record(0, "probe-aborted", "The probe could not finish", "BLOCKED", String(e.message ?? e));
    return 2;
  } finally {
    await restorePreference().catch(() => undefined);
    await restoreFlag();
    for (const c of contexts) await c.context.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
    writeEvidence();
  }
}

/* ── evidence written once, with the verdict in every file name ──────── */

const uiHtml = [];
const fullHtml = [];

function writeEvidence() {
  const statusOf = (n) => results.find((r) => r.n === n)?.status ?? "BLOCKED";
  for (const s of pendingShots) {
    const verdict = statusOf(s.n) === "PASS" ? "pass" : statusOf(s.n) === "FAIL" ? "fail" : statusOf(s.n).toLowerCase();
    const name = `${String(s.n).padStart(2, "0")}-${s.slug}-${s.part}--${verdict}.png`;
    writeFileSync(join(OUT, name), s.buffer);
  }
  writeFileSync(join(OUT, "summary.json"), JSON.stringify({
    base: BASE, at: new Date().toISOString(),
    results: results.sort((a, b) => a.n - b.n),
    screenshots: readdirSync(OUT).filter((f) => f.endsWith(".png")),
  }, null, 2));
}

/* ── static and CSV helpers ──────────────────────────────────────────── */

function recommendationCsvCounts() {
  const tables = [
    "product_events", "learner_search_signals", "recommendation_feedback", "recommendation_digest_items",
    "recommendation_digest_state", "recommendation_preferences", "payment_orders", "payment_events", "refunds",
  ];
  const out = {};
  for (const t of tables) {
    const path = join(process.cwd(), "mock-data", `${t}.csv`);
    out[t] = existsSync(path) ? readFileSync(path, "utf8").split(/\r?\n/).filter(Boolean).length - 1 : 0;
  }
  return out;
}

function staticIsolationScan() {
  const roots = ["src/lib/calls", "src/components/calls", "src/app/api/calls"];
  const files = [];
  const walk = (dir) => {
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, name.name);
      if (name.isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(name.name) && !/\.test\./.test(name.name)) files.push(full);
    }
  };
  for (const r of roots) walk(join(process.cwd(), r));
  const migration = readdirSync(join(process.cwd(), "supabase", "migrations")).find((f) => f.startsWith("229_"));
  if (migration) files.push(join(process.cwd(), "supabase", "migrations", migration));
  const findings = [];
  for (const f of files) {
    const text = readFileSync(f, "utf8");
    if (/from\s+["']@\/lib\/(recommendations|search|leadops|payments)\b/.test(text)) findings.push(`${f}: imports a recommendation/search/LeadOps/payment module`);
    if (/(insert\s+into|update|delete\s+from)\s+public\.(payment|refund|payout|invoice|recommend|product_events|learner_search|lead_|crm_)/i.test(text)) findings.push(`${f}: writes a forbidden table`);
  }
  return findings;
}

function readPhonesById() {
  const map = new Map();
  const path = join(process.cwd(), "mock-data", "profiles.csv");
  if (!existsSync(path)) return map;
  const [header, ...lines] = readFileSync(path, "utf8").split(/\r?\n/).filter(Boolean);
  const cols = header.split(",");
  const iId = cols.indexOf("id"), iPhone = cols.indexOf("phone");
  for (const l of lines) {
    const c = l.split(",");
    const digits = (c[iPhone] ?? "").replace(/\D/g, "");
    if (digits.length >= 10) map.set(c[iId], digits.slice(-10));
  }
  return map;
}

/* ── run ─────────────────────────────────────────────────────────────── */

const started = Date.now();
const early = await main();
const failed = results.filter((r) => r.status === "FAIL").length;
const blocked = results.filter((r) => r.status === "BLOCKED").length;
const passed = results.filter((r) => r.status === "PASS").length;
const na = results.filter((r) => r.status === "NOT_AUTOMATED").length;
console.log(`\n  ${passed} passed · ${failed} failed · ${blocked} blocked · ${na} not automated · ${Math.round((Date.now() - started) / 1000)}s`);
console.log(`  screenshots: ${OUT}\n`);
process.exit(failed > 0 ? 1 : early === 2 || blocked > 0 ? 2 : 0);
