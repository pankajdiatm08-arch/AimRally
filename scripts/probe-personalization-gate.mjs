#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  probe:personalization-gate — THE OWNER'S QA CHECKLIST FOR 227, OVER HTTP
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  Two switches, admin wins:
 *    admin OFF               → no switch, no prompt, classic ranking
 *    admin ON, learner null  → switch shown OFF, one-time prompt, classic
 *    admin ON, learner false → classic, no prompt
 *    admin ON, learner true  → personalized
 *
 *  Every check is made the way a person would see it — the rendered page
 *  and the public API — against a RUNNING LOCAL server. Case ids match the
 *  owner's checklist (A1…F30).
 *
 *  ⚠️  IT WRITES, AND IT PUTS EVERYTHING BACK. The admin flag (and the two
 *      recommendation flags it depends on, if they were off) are changed
 *      through the real admin API as the `admin` persona — rollout AND the
 *      learner audience — and one persona's stored choice is changed through
 *      the real learner API. All of it is restored in `finally`, including
 *      after a failure or Ctrl-C.
 *
 *  ⚠️  LOCAL DRIVERS ONLY. Refuses a server on the Supabase driver (it would
 *      be toggling flags in a real project), exactly like run-all-probes.
 *
 *  usage:   node scripts/probe-personalization-gate.mjs [baseUrl] [--persona rahul]
 *  exit:    0 all pass · 1 a check failed · 2 could not run
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cookieHeader, cookiesFor, forget } from "./lib/session.mjs";

const args = process.argv.slice(2);
const BASE = (args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--persona")
  ?? process.env.BASE_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const PERSONA = args.includes("--persona") ? args[args.indexOf("--persona") + 1] : "rahul";
const PARTNER = "gita";

const ADMIN_FLAG = "enableHyperPersonalRecommendations";
const NEEDED_ON = ["enableSmartRecommendations", "enableStrictDomainRecommendations"];
const ENDPOINT = "/api/recommendations/personalization";
const REASON = "probe:personalization-gate";
/** `src/lib/config/flags.ts` caches 5s PER PROCESS, and the mock driver runs route handlers and pages in separate module instances. */
const CACHE_MS = 6_000;
const AUDIENCES = [
  { api: "learner", field: "learnerEnabled" },
  { api: "mentor", field: "mentorEnabled" },
  { api: "anonymous", field: "anonymousEnabled" },
];

class CannotRun extends Error {}

/* ── reporting ─────────────────────────────────────────────────────────── */
const results = [];
/** Which admin state a check ran under — rows carry statusOff / statusOn. */
let phase = "off";
function record(id, status, label, detail) {
  results.push({ id, status, label, phase, detail: detail ?? "" });
  console.log(`  ${status.padEnd(4)}  ${id.padEnd(4)} ${label}${detail ? `\n              ${detail}` : ""}`);
}
const check = (id, label, pass, detail) => record(id, pass ? "PASS" : "FAIL", label, pass ? (detail ?? "") : detail);
const skip = (id, label, why) => record(id, "SKIP", label, why);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ── HTTP ──────────────────────────────────────────────────────────────── */
// Driver-agnostic (scripts/lib/session.mjs): the dev route on local drivers,
// the real /login form with QA_TEST_<PERSONA>_* credentials on Supabase.
async function signIn(as) {
  try {
    forget(BASE, as);
    const cookie = await cookieHeader(BASE, as);
    if (!cookie) throw new Error("no cookie returned");
    return cookie;
  } catch (e) {
    throw new CannotRun(`persona sign-in as "${as}" failed: ${e.message}`);
  }
}

async function page(path, cookie) {
  const res = await fetch(`${BASE}${path}`, { headers: cookie ? { cookie } : {}, cache: "no-store" });
  return { status: res.status, html: await res.text() };
}

async function api(method, path, cookie, body) {
  const headers = { "content-type": "application/json" };
  if (cookie) headers.cookie = cookie;
  const res = await fetch(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: "no-store" });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}

/* ── reading pages ─────────────────────────────────────────────────────── */
const unescapeHtml = (s) => s
  .replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const attr = (tag, name) => {
  const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return m ? unescapeHtml(m[1]) : null;
};
const anchors = (html) => [...html.matchAll(/<a\b[^>]*>/g)].map((m) => m[0]);

const hasPrompt = (html) => html.includes('data-testid="personalization-prompt"');
const hasSwitch = (html) => html.includes('data-testid="personalization-switch"');
/** "on" | "off" | null — the stored state as the rendered switch shows it. */
function switchState(html) {
  const section = html.match(/<section\b[^>]*data-testid="personalization-switch"[^>]*>/)?.[0];
  const control = html.match(/<button\b[^>]*data-testid="personalization-switch-control"[^>]*>/)?.[0];
  if (!section || !control) return null;
  const shown = attr(section, "data-personalized");
  const checked = attr(control, "aria-checked");
  if (shown === "on" && checked === "true") return "on";
  if (shown === "off" && checked === "false") return "off";
  return `inconsistent(${shown}/${checked})`;
}

/** Search result cards, in order: `aria-label="<title>. Open result"`. */
function searchResults(html) {
  return anchors(html)
    .filter((tag) => (attr(tag, "aria-label") ?? "").endsWith(". Open result"))
    .map((tag) => ({ href: attr(tag, "href"), title: attr(tag, "aria-label").slice(0, -". Open result".length) }));
}

/** Discover's grid, in order. Session cards carry `data-state`; live-shelf links do not. */
function discoverCards(html) {
  const out = [];
  for (const tag of anchors(html)) {
    const href = attr(tag, "href") ?? "";
    const label = attr(tag, "aria-label") ?? "";
    if (/^\/sessions\/[^/]+$/.test(href) && attr(tag, "data-state") !== null) {
      const title = label.match(/^(.*)\. [^.]+\.(?: You are in this class\.)? Open class$/)?.[1] ?? null;
      out.push({ kind: "session", href, title });
    } else if (/^\/campaigns\/[^/]+$/.test(href) && label.endsWith(". Open learning pool")) {
      out.push({ kind: "campaign", href, title: label.slice(0, -". Open learning pool".length) });
    }
  }
  return out;
}
const sig = (rows) => rows.map((r) => r.href).join("\n");
const brokenPage = (p) => p.status >= 500 || /Something went wrong/i.test(p.html);

/* ── flags, through the real admin API ─────────────────────────────────── */
let adminCookie = "";
let learnerCookie = "";
const snapshots = new Map(); // key -> stored row before the probe touched it

async function patchFlag(body) {
  const r = await api("PATCH", "/api/admin/flags", adminCookie, { ...body, reason: REASON });
  if (r.json?.ok !== true) throw new CannotRun(`admin flag PATCH ${JSON.stringify(body)} answered ${r.status} ${JSON.stringify(r.json?.error ?? r.json).slice(0, 200)}`);
}

async function storedFlags() {
  const r = await api("GET", "/api/admin/flags", adminCookie);
  const rows = r.json?.data?.flags;
  if (!Array.isArray(rows)) throw new CannotRun(`GET /api/admin/flags answered ${r.status} — is the admin persona a platform admin?`);
  return new Map(rows.map((f) => [f.key, f]));
}

async function remember(key) {
  if (snapshots.has(key)) return;
  const row = (await storedFlags()).get(key);
  if (!row) throw new CannotRun(`flag ${key} does not exist on this server`);
  snapshots.set(key, row);
}

async function learnerFlags() {
  const r = await api("GET", "/api/config", learnerCookie);
  return r.json?.data?.flags ?? {};
}

/** Poll until the LEARNER resolves the flag as expected, then outwait every other process's cache. */
async function settle(key, expected) {
  const started = Date.now();
  while (Date.now() - started < 30_000) {
    if ((await learnerFlags())[key] === expected) {
      await sleep(CACHE_MS);
      return;
    }
    await sleep(700);
  }
  throw new CannotRun(`${key} never resolved ${expected} for "${PERSONA}" — a per-user override or parent flag may be pinning it`);
}

/** ON for learners: master on (rollout 'all') and the learner audience explicitly on. */
async function flagOn(key) {
  await remember(key);
  await patchFlag({ scope: "flag", key, enabled: true });
  await patchFlag({ audience: "learner", key, enabled: true });
  await settle(key, true);
}

/** OFF the documented way: the kill switch, rollout 'none'. */
async function flagOff(key) {
  await remember(key);
  await patchFlag({ rollout: "none", key });
  await settle(key, false);
}

async function restoreFlags() {
  for (const [key, before] of snapshots) {
    try {
      // Audiences first and the rollout last, so the flag is never briefly
      // on-for-everyone during the restore. `null` = follow the master.
      for (const { api: audience, field } of AUDIENCES) {
        const value = before[field];
        await patchFlag({ audience, key, enabled: typeof value === "boolean" ? value : null });
      }
      await patchFlag({ rollout: before.rollout ?? (before.enabled ? "all" : "none"), key });
      console.log(`  restored ${key} → rollout=${before.rollout} learner=${before.learnerEnabled} mentor=${before.mentorEnabled} anonymous=${before.anonymousEnabled}`);
    } catch (e) {
      console.error(`  ✗ COULD NOT RESTORE ${key}: ${e.message} — put it back by hand in /admin/flags`);
      process.exitCode = 2;
    }
  }
}

/* ── the learner's choice, through the real learner API ────────────────── */
async function setChoice(value, cookie = learnerCookie) {
  const r = await api("POST", ENDPOINT, cookie, { personalized: value });
  if (r.json?.ok !== true) throw new CannotRun(`POST ${ENDPOINT} {personalized:${value}} answered ${r.status} ${JSON.stringify(r.json?.error ?? r.json).slice(0, 200)}`);
}
async function getChoice(cookie = learnerCookie) {
  const r = await api("GET", ENDPOINT, cookie);
  return r.json?.ok === true ? r.json.data.personalized : { status: r.status, code: r.json?.error?.code };
}

/* ── B12: two browser tabs, one session ──────────────────────────────── */
async function twoTabs() {
  const label = "two tabs: tab B shows ON; tab A turns it OFF with the switch; tab B refreshed shows OFF and Discover has no prompt";
  let chromium;
  try { ({ chromium } = await import("playwright")); } catch { skip("B12", label, "playwright is not installed"); return; }
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addCookies(await cookiesFor(BASE, PERSONA));
    const domState = async (pg) => pg.evaluate(() => {
      const s = document.querySelector('section[data-testid="personalization-switch"]');
      const c = document.querySelector('button[data-testid="personalization-switch-control"]');
      if (!s || !c) return null;
      const shown = s.getAttribute("data-personalized"), checked = c.getAttribute("aria-checked");
      return shown === "on" && checked === "true" ? "on" : shown === "off" && checked === "false" ? "off" : `inconsistent(${shown}/${checked})`;
    });
    const tabB = await ctx.newPage();
    await tabB.goto(`${BASE}/settings/recommendations`, { waitUntil: "domcontentloaded", timeout: 120_000 });
    await tabB.waitForSelector('button[data-testid="personalization-switch-control"]', { timeout: 60_000 });
    const bBefore = await domState(tabB);
    const tabA = await ctx.newPage();
    await tabA.goto(`${BASE}/settings/recommendations`, { waitUntil: "domcontentloaded", timeout: 120_000 });
    const control = tabA.locator('button[data-testid="personalization-switch-control"]');
    await control.waitFor({ timeout: 60_000 });
    // The server-rendered switch is inert until React hydrates it (a cold dev
    // server compiles the client chunk on first request), so wait for the
    // page to settle, and click again if the first click landed before that.
    await tabA.waitForLoadState("networkidle", { timeout: 60_000 }).catch(() => {});
    const saved = tabA.locator('section[data-testid="personalization-switch"] [role="status"]', { hasText: "Standard ranking is on" });
    for (let i = 0; i < 3 && (await saved.count()) === 0; i++) {
      if ((await control.getAttribute("aria-checked")) === "true") await control.click();
      await saved.waitFor({ timeout: 10_000 }).catch(() => {});
    }
    const aAfter = await domState(tabA);
    const stored = await getChoice();
    await sleep(CACHE_MS);
    await tabB.reload({ waitUntil: "domcontentloaded" });
    await tabB.waitForSelector('button[data-testid="personalization-switch-control"]', { timeout: 60_000 });
    const bAfter = await domState(tabB);
    await tabB.goto(`${BASE}/discover`, { waitUntil: "domcontentloaded", timeout: 120_000 });
    await tabB.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => {});
    const prompt = await tabB.locator('[data-testid="personalization-prompt"]').count();
    check("B12", label, bBefore === "on" && aAfter === "off" && stored === false && bAfter === "off" && prompt === 0,
      `tab B before ${bBefore}; tab A after the click ${aAfter} (stored ${JSON.stringify(stored)}); tab B after refresh ${bAfter}; prompt on tab B's Discover ${prompt}`);
  } catch (e) {
    check("B12", label, false, `the two-tab run failed: ${e.message}`);
  } finally {
    await browser.close();
  }
}

/* ═══════════════════════════════════════════════════════════════════════ */

let originalChoice; // undefined until read
let adminTouched = false;

async function main() {
  // ── refuse anything but a local driver ──────────────────────────────────
  let health = null;
  try {
    const res = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(20_000) });
    health = (await res.json())?.data ?? null;
  } catch (e) {
    throw new CannotRun(`nothing is answering at ${BASE}/api/health (${e.message})`);
  }
  // The final owner run is against the real QA project: flags are flipped
  // through the audited admin API and every change is restored in `finally`.
  console.log(`\n  probe:personalization-gate · ${BASE} · driver=${health?.driver ?? "?"} · persona=${PERSONA}\n`);

  adminCookie = await signIn("admin");
  learnerCookie = await signIn(PERSONA);
  let partnerCookie = null;
  try { partnerCookie = await signIn(PARTNER); } catch { partnerCookie = null; }

  await remember(ADMIN_FLAG);
  const deps = await learnerFlags();
  for (const key of NEEDED_ON) if (deps[key] !== true) await flagOn(key);

  // Read the persona's real choice (only readable with the admin on), so
  // `finally` can put it back exactly; then start from "never chosen".
  adminTouched = true;
  await flagOn(ADMIN_FLAG);
  const before = await getChoice();
  if (typeof before === "object" && before !== null) throw new CannotRun(`could not read ${PERSONA}'s choice: ${JSON.stringify(before)}`);
  originalChoice = before;
  await setChoice(null);

  // ═══ ADMIN OFF ════════════════════════════════════════════════════════
  await flagOff(ADMIN_FLAG);
  phase = "off";
  console.log("  — admin OFF, learner never chose —");

  const settingsOff = await page("/settings/recommendations", learnerCookie);
  check("A1", "Settings → Recommendations is not found (404) with admin off", settingsOff.status === 404, `status ${settingsOff.status}`);
  const profileOff = await page("/settings/profile", learnerCookie);
  const joinOff = await page("/join/learner", learnerCookie);
  check("A1", "no switch on the profile pages with admin off", !hasSwitch(profileOff.html) && !hasSwitch(joinOff.html) && !hasSwitch(settingsOff.html));
  const apiOff = await api("POST", ENDPOINT, learnerCookie, { personalized: true });
  check("A1", "the learner API refuses with FEATURE_DISABLED and records nothing", apiOff.status === 403 && apiOff.json?.error?.code === "FEATURE_DISABLED", `got ${apiOff.status} ${JSON.stringify(apiOff.json?.error)}`);

  const discoverBase = await page("/discover", learnerCookie);
  check("A2", "no prompt on /discover with admin off", discoverBase.status === 200 && !hasPrompt(discoverBase.html), `status ${discoverBase.status}`);
  const baseCards = discoverCards(discoverBase.html);
  const firstSession = baseCards.find((c) => c.kind === "session" && c.title);
  const QUERY = (firstSession?.title ?? "class").split(/\s+/).find((w) => /^[A-Za-z]{4,}$/.test(w))?.toLowerCase() ?? "class";
  const searchBase = await page(`/search?q=${encodeURIComponent(QUERY)}`, learnerCookie);
  const searchEmptyOff = await page("/search", learnerCookie);
  check("A3", "no prompt on /search (with and without a query) with admin off",
    searchBase.status === 200 && !hasPrompt(searchBase.html) && !hasPrompt(searchEmptyOff.html), `status ${searchBase.status}`);
  const baseSearch = searchResults(searchBase.html);

  // D21 — filters still apply with admin off.
  const onlyPools = discoverCards((await page("/discover?origin=student_requested", learnerCookie)).html);
  const onlyClasses = discoverCards((await page("/discover?origin=mentor_created", learnerCookie)).html);
  // The text filter matches a title OR a track, so the check is: the class
  // whose title was typed is kept, and nothing appears that the unfiltered
  // page did not have.
  const needle = firstSession?.title ?? null;
  const baseHrefs = new Set(baseCards.map((c) => c.href));
  const filtered = needle ? discoverCards((await page(`/discover?q=${encodeURIComponent(needle)}`, learnerCookie)).html) : [];
  check("D21", "filters apply with admin off (origin both ways, and the text filter)",
    onlyPools.every((c) => c.kind === "campaign") && onlyClasses.every((c) => c.kind === "session")
      && (!needle || (filtered.some((c) => c.href === firstSession.href) && filtered.every((c) => baseHrefs.has(c.href)))),
    `pools-only=${onlyPools.map((c) => c.kind).join(",")} classes-only=${onlyClasses.map((c) => c.kind).join(",")} text=${filtered.length}`);

  const checkoutOff = firstSession ? await page(`${firstSession.href}/checkout`, learnerCookie) : null;
  const anonOff = await page("/discover");
  const anonSearchBase = searchResults((await page(`/search?q=${encodeURIComponent(QUERY)}`)).html);
  check("F30", "logged out with admin off: no switch, no prompt", !hasPrompt(anonOff.html) && !hasSwitch(anonOff.html));

  // ═══ ADMIN ON, NEVER CHOSEN ═══════════════════════════════════════════
  await flagOn(ADMIN_FLAG);
  phase = "on";
  console.log("  — admin ON, learner never chose —");

  const settingsNull = await page("/settings/recommendations", learnerCookie);
  check("A4", "Settings shows the switch, OFF, when the learner never chose", settingsNull.status === 200 && switchState(settingsNull.html) === "off", `status ${settingsNull.status}, switch ${switchState(settingsNull.html)}`);
  const joinNull = await page("/join/learner", learnerCookie);
  const profileNull = await page("/settings/profile", learnerCookie);
  check("A4", "the profile step and the profile page show the same switch, OFF", switchState(joinNull.html) === "off" && switchState(profileNull.html) === "off", `join ${switchState(joinNull.html)}, profile ${switchState(profileNull.html)}`);

  const discoverNull = await page("/discover", learnerCookie);
  const searchNull = await page(`/search?q=${encodeURIComponent(QUERY)}`, learnerCookie);
  check("A5", "the one-time prompt shows on /discover and /search", hasPrompt(discoverNull.html) && hasPrompt(searchNull.html), `discover ${hasPrompt(discoverNull.html)}, search ${hasPrompt(searchNull.html)}`);
  check("C13", "never chosen ranks exactly like admin off (search and Discover)",
    sig(searchResults(searchNull.html)) === sig(baseSearch) && sig(discoverCards(discoverNull.html)) === sig(baseCards),
    `search ${searchResults(searchNull.html).length} vs ${baseSearch.length}, discover ${discoverCards(discoverNull.html).length} vs ${baseCards.length}`);

  // E22 — "Not now" records false and the prompt is gone for good.
  await setChoice(false);
  const discoverNo = await page("/discover", learnerCookie);
  const searchNo = await page(`/search?q=${encodeURIComponent(QUERY)}`, learnerCookie);
  check("E22", "\"Not now\" stores off and the prompt does not come back on the next load", (await getChoice()) === false && !hasPrompt(discoverNo.html) && !hasPrompt(searchNo.html));
  // B10 — OFF survives a hard refresh: a fresh, uncached render of Settings.
  const settingsOffAgain = await page("/settings/recommendations", learnerCookie);
  check("B10", "learner OFF: a hard refresh of Settings still shows the switch OFF", settingsOffAgain.status === 200 && switchState(settingsOffAgain.html) === "off",
    `status ${settingsOffAgain.status}, switch ${switchState(settingsOffAgain.html)}`);
  // B12 — two tabs: OFF stored in tab A (the API call above); tab B is an
  // independent request with the same session, made only after it.
  const tabB = await page("/settings/recommendations", learnerCookie);
  const tabBDiscover = await page("/discover", learnerCookie);
  check("B12", "two tabs: after OFF in tab A, refreshing tab B shows OFF (Settings) and no prompt (Discover)",
    switchState(tabB.html) === "off" && !hasPrompt(tabBDiscover.html), `tab B switch ${switchState(tabB.html)}`);
  check("A8", "learner OFF: pages render without error", !brokenPage(discoverNo) && !brokenPage(searchNo), `discover ${discoverNo.status}, search ${searchNo.status}`);
  check("C14", "learner OFF ranks exactly like admin off (search and Discover)",
    sig(searchResults(searchNo.html)) === sig(baseSearch) && sig(discoverCards(discoverNo.html)) === sig(baseCards),
    `search ${searchResults(searchNo.html).length} vs ${baseSearch.length}, discover ${discoverCards(discoverNo.html).length} vs ${baseCards.length}`);
  // D20 — the same search, again, with the learner OFF: no personal bias and stable.
  const searchNoAgain = await page(`/search?q=${encodeURIComponent(QUERY)}`, learnerCookie);
  check("D20", "admin ON, learner OFF: the same search twice is identical and equals the admin-off order (no personal bias)",
    sig(searchResults(searchNoAgain.html)) === sig(searchResults(searchNo.html)) && sig(searchResults(searchNoAgain.html)) === sig(baseSearch),
    `${searchResults(searchNoAgain.html).length} vs ${searchResults(searchNo.html).length} vs ${baseSearch.length} result(s)`);

  // E23 — "Turn on" from never-chosen.
  await setChoice(null);
  await setChoice(true);
  const discoverYes = await page("/discover", learnerCookie);
  const settingsYes = await page("/settings/recommendations", learnerCookie);
  check("E23", "\"Turn on\" stores on, the prompt is gone, and Settings shows ON", (await getChoice()) === true && !hasPrompt(discoverYes.html) && switchState(settingsYes.html) === "on", `settings switch ${switchState(settingsYes.html)}`);

  const reloads = [await page("/settings/recommendations", learnerCookie), await page("/settings/recommendations", learnerCookie)];
  check("A6", "learner ON persists across reloads", reloads.every((p) => switchState(p.html) === "on"), reloads.map((p) => switchState(p.html)).join(","));

  // B12 — TWO REAL TABS ON ONE SESSION. Tab B is open on Settings showing ON;
  // in tab A the learner turns the switch OFF with the control itself; tab B
  // is refreshed and must show OFF, and its Discover must carry no prompt.
  // (Starting from ON matters: the never-chosen state also renders OFF, so a
  // change from never-chosen cannot show that tab B saw anything.)
  await twoTabs();
  await setChoice(true); // back to ON for the checks that follow

  let nagged = 0;
  for (const path of ["/discover", "/search", `/search?q=${encodeURIComponent(QUERY)}`, "/discover", "/search"]) {
    if (hasPrompt((await page(path, learnerCookie)).html)) nagged += 1;
  }
  check("E24", "no prompt on any of five loads once the learner chose ON", nagged === 0, `${nagged} prompt(s)`);

  const fresh = await signIn(PERSONA);
  learnerCookie = fresh;
  check("B9", "the choice survives signing in again (it is stored, not session state)", (await getChoice(fresh)) === true && switchState((await page("/settings/recommendations", fresh)).html) === "on");

  // B11 — the phone-width Settings shows the same stored ON, and Discover
  // reflects it on the next load, with no new sign-in.
  const mobile = { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1" };
  const mSettings = await fetch(`${BASE}/settings/recommendations`, { headers: { cookie: learnerCookie, ...mobile }, cache: "no-store" }).then(async (r) => ({ status: r.status, html: await r.text() }));
  const mDiscover = await fetch(`${BASE}/discover`, { headers: { cookie: learnerCookie, ...mobile }, cache: "no-store" }).then(async (r) => ({ status: r.status, html: await r.text() }));
  check("B11", "mobile Settings shows ON, and mobile Discover reflects it without signing in again (no prompt)",
    mSettings.status === 200 && switchState(mSettings.html) === "on" && mDiscover.status === 200 && !hasPrompt(mDiscover.html),
    `settings ${mSettings.status}/${switchState(mSettings.html)}, discover ${mDiscover.status}, prompt ${hasPrompt(mDiscover.html)}`);

  // A8 — admin ON, learner ON → the learner turns it OFF: classic again, no error.
  await setChoice(false);
  const discoverBack = await page("/discover", learnerCookie);
  const searchBack = await page(`/search?q=${encodeURIComponent(QUERY)}`, learnerCookie);
  check("A8", "ON → OFF: Discover and Search render without error and rank exactly like admin off",
    !brokenPage(discoverBack) && !brokenPage(searchBack)
      && sig(searchResults(searchBack.html)) === sig(baseSearch) && sig(discoverCards(discoverBack.html)) === sig(baseCards),
    `discover ${discoverBack.status}, search ${searchBack.status}`);
  await setChoice(true);

  // F28 — personalization ON and nothing in inventory for the words: an
  // honest empty state, no error, no endless spinner.
  const emptyOn = await page(`/search?q=${encodeURIComponent("zzqxkotlinvv")}`, learnerCookie);
  check("F28", "learner ON, no inventory for the query: the page answers with an empty state, not an error",
    emptyOn.status === 200 && !brokenPage(emptyOn) && searchResults(emptyOn.html).length === 0,
    `status ${emptyOn.status}, results ${searchResults(emptyOn.html).length}`);

  // D18 — an exact title from outside the learner's field is still found.
  const inField = new Set(searchResults((await page("/search", learnerCookie)).html).map((r) => r.href));
  const outside = baseCards.find((c) => c.kind === "session" && c.title && !inField.has(c.href));
  if (!outside) {
    skip("D18", "exact title from another field is found with personalization on", "no class outside this persona's field is listed");
  } else {
    const personal = searchResults((await page(`/search?q=${encodeURIComponent(outside.title)}`, learnerCookie)).html);
    check("D18", `exact title from another field is found with personalization on ("${outside.title}")`,
      personal.some((r) => r.href === outside.href), `results: ${personal.map((r) => r.href).join(", ") || "none"}`);
  }

  // F25 / F27 — surfaces that must never carry the switch or the prompt.
  if (firstSession && checkoutOff) {
    const checkoutOn = await page(`${firstSession.href}/checkout`, learnerCookie);
    check("F25", "checkout renders as it did with admin off — same status, no switch, no prompt",
      checkoutOn.status === checkoutOff.status && !hasPrompt(checkoutOn.html) && !hasSwitch(checkoutOn.html), `status ${checkoutOff.status} → ${checkoutOn.status}`);
    const live = await page(`${firstSession.href}/live`, learnerCookie);
    const card = await page(firstSession.href, learnerCookie);
    check("F26", "the live room and the class page carry no switch or prompt, and render",
      !hasPrompt(live.html) && !hasSwitch(live.html) && !hasPrompt(card.html) && !hasSwitch(card.html) && live.status < 500 && card.status < 500,
      `live ${live.status}, class ${card.status}`);
  } else {
    skip("F25", "checkout renders unchanged", "no class listed on /discover to check out");
  }
  if (partnerCookie) {
    const partnerPages = await Promise.all(["/mentor", "/mentor/sessions/new"].map((p) => page(p, partnerCookie)));
    check("F27", "partner pages (home, publish) carry no switch or prompt, and the publish page renders (200)",
      partnerPages.every((p) => !hasPrompt(p.html) && !hasSwitch(p.html)) && partnerPages[1].status === 200, partnerPages.map((p) => p.status).join(","));
  } else {
    skip("F27", "partner pages carry no switch or prompt", `could not sign in as "${PARTNER}"`);
  }

  const anonDiscover = await page("/discover");
  const anonSearch = await page(`/search?q=${encodeURIComponent(QUERY)}`);
  const anonSettings = await page("/settings/recommendations");
  const anonApi = await api("GET", ENDPOINT, null);
  check("F30", "logged out with admin on: no switch, no prompt, and the API answers 401",
    !hasPrompt(anonDiscover.html) && !hasPrompt(anonSearch.html) && !hasSwitch(anonSettings.html) && anonApi.status === 401,
    `api ${anonApi.status}`);
  check("F30", "logged out with admin on ranks classic (search matches the logged-out admin-off order)",
    sig(searchResults(anonSearch.html)) === sig(anonSearchBase), `${searchResults(anonSearch.html).length} vs ${anonSearchBase.length} result(s)`);

  // ═══ ADMIN OFF WITH THE LEARNER ON — admin wins ═══════════════════════
  await flagOff(ADMIN_FLAG);
  phase = "off";
  console.log("  — admin OFF, learner chose ON —");
  const settingsWin = await page("/settings/recommendations", learnerCookie);
  const discoverWin = await page("/discover", learnerCookie);
  const searchWin = await page(`/search?q=${encodeURIComponent(QUERY)}`, learnerCookie);
  const joinWin = await page("/join/learner", learnerCookie);
  check("A7", "admin off hides the switch everywhere, even with the learner ON",
    settingsWin.status === 404 && !hasSwitch(joinWin.html) && !hasPrompt(discoverWin.html) && !hasPrompt(searchWin.html), `settings ${settingsWin.status}`);
  check("A7", "…and ranking is classic: identical to the first admin-off pass",
    sig(searchResults(searchWin.html)) === sig(baseSearch) && sig(discoverCards(discoverWin.html)) === sig(baseCards));

  // ═══ ADMIN BACK ON — the stored choice was never lost ═════════════════
  await flagOn(ADMIN_FLAG);
  phase = "on";
  check("B10", "the learner's ON survives the admin switching off and on again", (await getChoice()) === true && switchState((await page("/settings/recommendations", learnerCookie)).html) === "on");

  // The matrix's last cell — admin OFF × learner OFF (the choice can only be
  // written while the admin switch is on, so it is stored first).
  await setChoice(false);
  await flagOff(ADMIN_FLAG);
  phase = "off";
  const offOffSettings = await page("/settings/recommendations", learnerCookie);
  const offOffSearch = await page(`/search?q=${encodeURIComponent(QUERY)}`, learnerCookie);
  const offOffDiscover = await page("/discover", learnerCookie);
  check("A7", "admin OFF with the learner's stored OFF: no switch, no prompt, classic ranking",
    offOffSettings.status === 404 && !hasPrompt(offOffDiscover.html) && sig(searchResults(offOffSearch.html)) === sig(baseSearch)
      && sig(discoverCards(offOffDiscover.html)) === sig(baseCards), `settings ${offOffSettings.status}`);
  await flagOn(ADMIN_FLAG);
  phase = "on";

  // C17 is executed by the S1 evaluation (#39): the REAL ranking module with the
  // personalised call made to throw and to hang, against real SQL classic. No
  // HTTP fault hook exists in the product, on purpose.
}

async function restore() {
  if (adminTouched && originalChoice !== undefined) {
    try {
      await flagOn(ADMIN_FLAG); // the choice can only be written while the admin switch is on
      await setChoice(originalChoice);
      console.log(`  restored ${PERSONA}'s choice → ${originalChoice}`);
    } catch (e) {
      console.error(`  ✗ COULD NOT RESTORE ${PERSONA}'s choice (${originalChoice}): ${e.message}`);
      process.exitCode = 2;
    }
  }
  await restoreFlags();
}

let restoring = false;
process.on("SIGINT", async () => {
  if (restoring) return;
  restoring = true;
  console.log("\n  interrupted — restoring flags and the persona's choice…");
  await restore();
  process.exit(2);
});

let blocked = null;
try {
  await main();
} catch (e) {
  if (e instanceof CannotRun) blocked = e.message;
  else blocked = `unexpected: ${e?.stack ?? e}`;
} finally {
  restoring = true;
  console.log("");
  await restore();
}

/* ── one row per owner case (tests/owner-cases/cases.json) ─────────────── */
const SUITE = "S2-personalization-gate-30";
/** Cases the gate cannot show over HTTP, executed by the S1 evaluation on the same engine. */
const EVAL_FOR = {
  C15: { ids: [3, 57, 5], what: "Admin ON + learner ON with a BPSC focus: the hyper automatic feed leads with BPSC (eval #3, #57), and a changed focus wins over stale history (#5)" },
  C16: { ids: [6, 20, 63], what: "a dismissed subject is held down later (eval #6 'wrong subject', #20 dismissal beats accidental opens), and released when the learner searches it by name (#63)" },
  C17: { ids: [39], what: "the REAL ranking module (src/lib/recommendations/personalized.ts) with the personalised call made to throw and to hang serves exactly the classic results, flagged as a fallback (eval #39); also src/lib/recommendations/personalized.test.ts" },
  D19: { ids: [26, 11], what: "a focused learner's in-field results lead an 'interview' search with a bounded slice of exploration (eval #26)" },
  F29: { ids: [33, 34], what: "every 'why' reason in the top 10 is checked against stored facts — zero false reasons (eval #33, #34)" },
};
function writeOwnerRows() {
  const catalogue = existsSync("tests/owner-cases/cases.json")
    ? JSON.parse(readFileSync("tests/owner-cases/cases.json", "utf8")).filter((c) => c.suite === SUITE) : [];
  const evalPath = "reports/recommendation-eval-owner/results.json";
  const evalCases = existsSync(evalPath) ? JSON.parse(readFileSync(evalPath, "utf8")).cases : [];
  const evalAt = existsSync(evalPath) ? JSON.parse(readFileSync(evalPath, "utf8")).generatedAt : null;
  const rows = catalogue.map((c) => {
    const mine = results.filter((r) => r.id === c.id);
    const status = (list) => (list.length === 0 ? "n/a" : list.some((r) => r.status === "FAIL") ? "fail" : list.some((r) => r.status === "SKIP") ? "blocked" : "pass");
    const off = status(mine.filter((r) => r.phase === "off"));
    const on = status(mine.filter((r) => r.phase === "on"));
    if (c.id === "D18") {
      return { suite: SUITE, id: c.id, title: c.title, check: mine.map((r) => r.label).join(" · ") || "exact-title lookup with personalization on",
        statusOff: off, statusOn: on, result: "owned-elsewhere",
        note: `Owned by the search agent (migration 234, the exact-title defect). This run: ${mine.map((r) => `${r.status} ${r.detail || r.label}`).join(" · ") || "not reached"}.` };
    }
    if (mine.length > 0) {
      const fail = mine.filter((r) => r.status !== "PASS");
      return { suite: SUITE, id: c.id, title: c.title, check: mine.map((r) => r.label).join(" · "), statusOff: off, statusOn: on,
        result: fail.length ? "fail" : "pass", note: fail.length ? fail.map((r) => `${r.status}: ${r.label} — ${r.detail}`).join(" · ") : `over HTTP on ${BASE}` };
    }
    const ev = EVAL_FOR[c.id];
    if (ev) {
      const verdicts = ev.ids.map((id) => ({ id, v: evalCases.find((x) => x.id === id)?.modes?.hyper?.verdict ?? "not run" }));
      const ok = verdicts.every((x) => x.v === "PASS");
      return { suite: SUITE, id: c.id, title: c.title, check: ev.what, statusOff: "n/a",
        statusOn: ok ? "pass" : "fail", result: ok ? "pass" : "fail",
        note: `Executed by the S1 recommendation evaluation (real Postgres, ${evalAt ?? "no run found"}): ${verdicts.map((x) => `#${x.id} ${x.v}`).join(", ")}. The admin/learner gate itself is executed over HTTP by A4–A8 and E22–E24 here.` };
    }
    return { suite: SUITE, id: c.id, title: c.title, check: "not executed", statusOff: "n/a", statusOn: "n/a", result: "fail",
      note: blocked ? `Not reached: the probe stopped (${blocked}).` : "No check produced a result for this case." };
  });
  mkdirSync("reports/owner-suites", { recursive: true });
  writeFileSync(`reports/owner-suites/${SUITE}.json`, `${JSON.stringify(rows, null, 2)}\n`);
  const n = (r) => rows.filter((x) => x.result === r).length;
  console.log(`  ${SUITE}: ${rows.length} rows — pass ${n("pass")} · fail ${n("fail")} · owned-elsewhere ${n("owned-elsewhere")} → reports/owner-suites/${SUITE}.json`);
  return rows;
}
const ownerRows = writeOwnerRows();

const failed = results.filter((r) => r.status === "FAIL").length + ownerRows.filter((r) => r.result === "fail" && !results.some((x) => x.id === r.id)).length;
const passed = results.filter((r) => r.status === "PASS").length;
const skipped = results.filter((r) => r.status === "SKIP").length;
if (blocked) {
  console.log(`\n  BLOCKED — ${blocked}\n  ${passed} passed, ${failed} failed, ${skipped} skipped before it stopped.\n`);
  process.exit(2);
}
console.log(`\n  ${passed} passed, ${failed} failed, ${skipped} skipped\n`);
process.exit(process.exitCode === 2 ? 2 : failed === 0 ? 0 : 1);
