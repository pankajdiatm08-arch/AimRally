#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  probe:promote-channels — THE OWNER'S CHECKLIST FOR 228 (PROMOTE)
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  Drives a RUNNING LOCAL server the way people would: the admin curates
 *  places through the real staff API and console, an organiser works the
 *  "Promote this pool" panel in a real browser, a second organiser and an
 *  ordinary learner try what they must not be able to do, and a visitor
 *  arrives through a `?src=` link and then joins through the EXISTING
 *  invite flow. Case ids match the owner's checklist (A1…H36).
 *
 *  Every case writes one PNG to
 *      screenshots/new-features/promote-channels/NN-<slug>--<pass|fail>.png
 *  UI cases show the page at 390px and 1280px side by side; API-only cases
 *  show the request and the response.
 *
 *  ⚠️  IT WRITES, AND IT PUTS THE SWITCH BACK. `enablePromoteChannels` is
 *      turned on through the real admin API as the `admin` persona —
 *      rollout AND all three audiences — and restored to exactly what it
 *      was in `finally`, including after a failure or Ctrl-C. The places it
 *      creates are switched off at the end and the channels it adds are
 *      removed. Its pools are reused across runs (found by title), so
 *      repeated runs do not pile up pools.
 *
 *  ⚠️  LOCAL DRIVERS ONLY. Refuses a server on the Supabase driver: it would
 *      be toggling a flag and writing rows in a real project.
 *
 *  ⚠️  TEN SUGGESTIONS A DAY PER PERSON is a product rule (228), and each run
 *      makes one as the organiser and one as the other organiser. Past ten
 *      runs in a day E23/A4 fail with RATE_LIMITED — pass `--organiser` and
 *      `--other` to use different personas rather than loosening the rule.
 *
 *  usage:  node scripts/probe-promote-channels.mjs [baseUrl] [--organiser rahul]
 *          (default base http://127.0.0.1:3000)
 *  exit:   0 every case passed · 1 a case failed · 2 could not run
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const argv = process.argv.slice(2);
const flagValue = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
const BASE = (argv.find((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--")) ?? process.env.BASE_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const ORGANISER = flagValue("--organiser") ?? "rahul";
const OTHER_ORGANISER = flagValue("--other") ?? "learner";
const VISITOR = flagValue("--visitor") ?? "learner2";
const ADMIN = "admin";

const FLAG = "enablePromoteChannels";
const REASON = "probe:promote-channels";
const TRACK = "bpsc";
/** `getConfig` caches 5s per process, and route handlers and pages are separate processes' worth of modules. */
const CACHE_MS = 6_000;
const RUN = Date.now().toString(36);
const OUT = resolve("screenshots", "new-features", "promote-channels");
const AUDIENCES = [
  { api: "learner", field: "learnerEnabled" },
  { api: "mentor", field: "mentorEnabled" },
  { api: "anonymous", field: "anonymousEnabled" },
];
const FORBIDDEN_ACTIONS = /import|scrape|crawl|auto[- ]?post|schedule (a )?post|sync contacts|contact list|member list|connect (your )?account|log ?in (to|with)|sign in (to|with) (reddit|telegram|facebook|whatsapp|discord|linkedin)|password|api key|access token|bulk message|message (all|everyone)/i;

class CannotRun extends Error {}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ── results ───────────────────────────────────────────────────────────── */
const results = [];

/* ── HTTP ──────────────────────────────────────────────────────────────── */
const sessions = new Map(); // persona -> { cookie, userId, cookies[] }

async function signIn(as) {
  if (sessions.has(as)) return sessions.get(as);
  let res;
  try {
    res = await fetch(`${BASE}/api/dev/mock-signin`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ as }),
    });
  } catch (e) {
    throw new CannotRun(`persona sign-in as "${as}" failed: ${e.message}`);
  }
  if (!res.ok) throw new CannotRun(`persona sign-in as "${as}" answered ${res.status}`);
  const json = await res.json().catch(() => ({}));
  const lines = res.headers.getSetCookie?.() ?? [];
  const cookies = lines.map((line) => {
    const [pair] = line.split(";");
    const eq = pair.indexOf("=");
    return { name: pair.slice(0, eq).trim(), value: pair.slice(eq + 1).trim(), url: BASE };
  });
  const cookie = cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  // Both readers require the PAIR; `mock_uid` alone reads as signed in and then 401s.
  if (!/mock_uid=/.test(cookie) || !/mock_boot=/.test(cookie)) {
    throw new CannotRun(`persona sign-in as "${as}" did not set the mock_uid + mock_boot pair`);
  }
  const session = { cookie, cookies, userId: json?.data?.userId ?? null };
  sessions.set(as, session);
  return session;
}

async function api(method, path, persona, body) {
  const headers = { "content-type": "application/json" };
  if (persona) headers.cookie = (await signIn(persona)).cookie;
  const res = await fetch(`${BASE}${path}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: "no-store",
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json, request: `${method} ${path} as ${persona ?? "signed out"}${body === undefined ? "" : `\n${JSON.stringify(body, null, 2)}`}` };
}

const exchange = (label, r, ok) => ({
  label,
  request: r.request,
  response: `${r.status}\n${JSON.stringify(r.json, null, 2).slice(0, 1800)}`,
  ok,
});

async function board(campaignId, all = false, persona = ORGANISER) {
  const r = await api("GET", `/api/promote/campaigns/${campaignId}?all=${all ? 1 : 0}`, persona);
  if (r.json?.ok !== true) return { error: r.json?.error?.code ?? `HTTP ${r.status}`, status: r.status, raw: r };
  return { board: r.json.data.board, raw: r };
}
const refsOf = (b) => (b?.channels ?? []).map((c) => c.ref);

/* ── flags, through the real admin API ─────────────────────────────────── */
let snapshot = null;
let flagTouched = false;

async function patchFlag(body) {
  const r = await api("PATCH", "/api/admin/flags", ADMIN, { ...body, reason: REASON });
  if (r.json?.ok !== true) throw new CannotRun(`admin flag PATCH ${JSON.stringify(body)} answered ${r.status} ${JSON.stringify(r.json?.error ?? r.json).slice(0, 200)}`);
}

async function storedFlag() {
  const r = await api("GET", "/api/admin/flags", ADMIN);
  const rows = r.json?.data?.flags;
  if (!Array.isArray(rows)) throw new CannotRun(`GET /api/admin/flags answered ${r.status} — is the admin persona a platform admin?`);
  const row = rows.find((f) => f.key === FLAG);
  if (!row) throw new CannotRun(`flag ${FLAG} does not exist on this server — has migration 228 / the mock seed loaded?`);
  return row;
}

async function resolvedFor(persona) {
  const r = await api("GET", "/api/config", persona);
  return r.json?.data?.flags?.[FLAG];
}

/** Poll until every persona that matters resolves the flag as expected, then outwait every cache. */
async function settle(expected) {
  const started = Date.now();
  while (Date.now() - started < 45_000) {
    const states = await Promise.all([ORGANISER, OTHER_ORGANISER, VISITOR, null].map(resolvedFor));
    if (states.every((s) => s === expected)) {
      await sleep(CACHE_MS);
      return;
    }
    await sleep(700);
  }
  throw new CannotRun(`${FLAG} never resolved ${expected} for every persona — a per-user override or a parent flag may be pinning it`);
}

async function flagOn() {
  snapshot ??= await storedFlag();
  flagTouched = true;
  await patchFlag({ rollout: "all", key: FLAG });
  for (const { api: audience } of AUDIENCES) await patchFlag({ audience, key: FLAG, enabled: true });
  await settle(true);
}

async function flagOff() {
  snapshot ??= await storedFlag();
  flagTouched = true;
  await patchFlag({ rollout: "none", key: FLAG });
  await settle(false);
}

async function restoreFlag() {
  if (!flagTouched || !snapshot) return;
  try {
    // Audiences first and the rollout last, so the flag is never briefly
    // on-for-everyone during the restore. `null` = follow the master.
    for (const { api: audience, field } of AUDIENCES) {
      const value = snapshot[field];
      await patchFlag({ audience, key: FLAG, enabled: typeof value === "boolean" ? value : null });
    }
    await patchFlag({ rollout: snapshot.rollout ?? (snapshot.enabled ? "all" : "none"), key: FLAG });
    console.log(`  restored ${FLAG} → rollout=${snapshot.rollout} learner=${snapshot.learnerEnabled} mentor=${snapshot.mentorEnabled} anonymous=${snapshot.anonymousEnabled}`);
  } catch (e) {
    console.error(`  ✗ COULD NOT RESTORE ${FLAG}: ${e.message} — put it back by hand in /admin/flags`);
    process.exitCode = 2;
  }
}

/* ── the browser ───────────────────────────────────────────────────────── */
let chromium;
let browser;
let cardPage;
const contexts = new Map();

async function context(persona, width) {
  const key = `${persona ?? "anon"}@${width}`;
  if (contexts.has(key)) return contexts.get(key);
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE }).catch(() => {});
  if (persona) await ctx.addCookies((await signIn(persona)).cookies);
  contexts.set(key, ctx);
  return ctx;
}

async function openPage(persona, width, path, { waitFor = null, responseWait = null } = {}) {
  const ctx = await context(persona, width);
  // ⚠️  RE-ADD THE SESSION BEFORE EVERY PAGE. A context's cookies live in
  //     Chromium's network service, and when the machine suspends network IO
  //     (net::ERR_NETWORK_IO_SUSPENDED, 4 Oct 2026, both runs that day) that
  //     service restarts and an off-the-record context loses them. Every
  //     organiser page after it rendered SIGNED OUT — h1 present, no panel —
  //     so twelve cases timed out waiting for a panel nobody could see, and
  //     the signed-out cases passed for the wrong reason. Re-adding is
  //     idempotent and costs nothing.
  if (persona) await ctx.addCookies((await signIn(persona)).cookies);
  const page = await ctx.newPage();
  const pending = responseWait ? page.waitForResponse(responseWait, { timeout: 60_000 }).catch(() => null) : null;
  try {
    await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  } catch (e) {
    if (!/ERR_NETWORK_IO_SUSPENDED|ERR_NETWORK_CHANGED/.test(String(e?.message))) throw e;
    // The network came back; one retry, with the session re-added.
    await page.waitForTimeout(5_000);
    if (persona) await ctx.addCookies((await signIn(persona)).cookies);
    await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  }
  await page.waitForLoadState("load", { timeout: 60_000 }).catch(() => {});
  if (waitFor) await page.waitForSelector(waitFor, { timeout: 90_000 });
  // Give React a beat to hydrate before anything is clicked.
  await page.waitForTimeout(900);
  return { page, response: pending };
}

async function capture(page, selector) {
  const loc = selector ? page.locator(selector).first() : null;
  if (loc && (await loc.count()) > 0) {
    await loc.scrollIntoViewIfNeeded().catch(() => {});
    const box = await loc.boundingBox();
    if (box && box.height <= 2400) return loc.screenshot({ animations: "disabled" });
    if (box) {
      const scrollY = await page.evaluate(() => window.scrollY);
      return page.screenshot({
        fullPage: true, animations: "disabled",
        clip: { x: Math.max(0, box.x), y: box.y + scrollY, width: Math.max(1, box.width), height: 2400 },
      });
    }
  }
  return page.screenshot({ fullPage: false, animations: "disabled" });
}

/**
 * The same page at 390px and 1280px. `act` runs at each width before the
 * shot (clicks that only change what the browser shows — copying, toggling);
 * anything that writes is done once, before this is called.
 */
async function shots(persona, path, { target = '[data-testid="promote-panel"]', waitFor = target, act = null } = {}) {
  const out = [];
  for (const width of [390, 1280]) {
    const { page } = await openPage(persona, width, path, { waitFor });
    try {
      if (act) await act(page, width);
      out.push({ label: `${width}px · ${persona ?? "signed out"}`, buf: await capture(page, target), width: width === 390 ? 390 : 860 });
    } finally {
      await page.close();
    }
  }
  return out;
}

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

async function writeCard({ n, slug, id, title, pass, details, imgs, exchanges }) {
  const verdict = pass ? "pass" : "fail";
  const file = join(OUT, `${String(n).padStart(2, "0")}-${slug}--${verdict}.png`);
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
    <header class="${verdict}"><h1>${esc(id)} · ${esc(title)} — ${verdict.toUpperCase()}</h1><p>${esc(BASE)} · run ${esc(RUN)} · ${esc(new Date().toISOString())}</p></header>
    ${details.length ? `<ul class="d">${details.map((d) => `<li>${esc(d)}</li>`).join("")}</ul>` : ""}
    ${exchanges.map((e) => `<section class="ex"><h3>${esc(e.label)}</h3><pre>${esc(e.request)}</pre><pre class="${e.ok ? "ok" : "bad"}">${esc(e.response)}</pre></section>`).join("")}
    <div class="shots">${imgs.map((s) => `<figure><figcaption>${esc(s.label)}</figcaption><img src="data:image/png;base64,${s.buf.toString("base64")}" style="width:${s.width}px"></figure>`).join("")}</div>
  </body></html>`;
  try {
    await cardPage.setContent(html, { waitUntil: "load" });
    await cardPage.screenshot({ path: file, fullPage: true });
  } catch (e) {
    writeFileSync(file.replace(/\.png$/, ".html"), html);
    console.error(`      (could not render the evidence card: ${e.message}; wrote the HTML instead)`);
  }
}

/**
 * Run one case. `body` returns { pass, details, imgs, exchanges } and may
 * throw — a throw is a FAIL with the error as the detail, never a crash of
 * the whole probe (a CannotRun still stops everything).
 */
async function runCase(n, id, slug, title, body) {
  let outcome;
  try {
    outcome = await body();
  } catch (e) {
    if (e instanceof CannotRun) throw e;
    outcome = { pass: false, details: [`threw: ${e?.stack ?? e}`.slice(0, 900)], imgs: [], exchanges: [] };
  }
  const details = outcome.details ?? [];
  results.push({ id, title, pass: outcome.pass, details });
  console.log(`  ${outcome.pass ? "PASS" : "FAIL"}  ${id.padEnd(4)} ${title}${outcome.pass || details.length === 0 ? "" : `\n              ${details.join("\n              ")}`}`);
  await writeCard({ n, slug, id, title, pass: outcome.pass, details, imgs: outcome.imgs ?? [], exchanges: outcome.exchanges ?? [] });
}

/**
 * Wait for a condition in the page; retry a click if hydration had not
 * attached its handler yet.
 *
 * ⚠️  NOT FOR A TOGGLE THAT DID FLIP. Retrying after 6s turned "All languages"
 *     back OFF on a loaded machine (C19, 4 Oct 2026): the first click had
 *     worked and the re-render was merely slow, so the second click undid
 *     it and the card never appeared. A toggle whose pressed/checked state
 *     changed has a handler — wait longer for the render instead.
 */
async function clickUntil(page, locator, predicate, attempts = 4) {
  const stateOf = () => locator.evaluate((el) =>
    el.getAttribute("aria-pressed") ?? el.getAttribute("aria-checked") ?? ("checked" in el ? String(el.checked) : null)).catch(() => null);
  for (let i = 0; i < attempts; i++) {
    const before = await stateOf();
    await locator.click({ timeout: 15_000 });
    const deadline = Date.now() + 6_000;
    while (Date.now() < deadline) {
      if (await predicate()) return true;
      await page.waitForTimeout(250);
    }
    const after = await stateOf();
    if (before !== null && after !== before) {
      const longer = Date.now() + 30_000;
      while (Date.now() < longer) {
        if (await predicate()) return true;
        await page.waitForTimeout(500);
      }
      return predicate();
    }
  }
  return predicate();
}

const card = (ref) => `[data-testid="promote-place"][data-ref="${ref}"]`;

/* ═══════════════════════════════════════════════════════════════════════ */

const state = { pools: {}, channels: {}, suggested: null, rejected: null, mine: null, theirs: null };

async function ensurePool(persona, title, verticalKey) {
  const session = await signIn(persona);
  const mine = await api("GET", "/api/campaigns?scope=mine", persona);
  const list = mine.json?.data?.campaigns ?? [];
  const found = list.find((c) => c.title === title && c.originatorId === session.userId && c.status === "gathering_learners");
  if (found) return found;
  const created = await api("POST", "/api/campaigns", persona, {
    title, verticalKey, description: "A probe pool for the Promote checklist. Safe to ignore.",
    perLearnerPaise: 9900, viabilityPaise: 990000, floorLearners: 50, expiresInDays: 60,
  });
  if (created.json?.ok !== true) throw new CannotRun(`could not create the pool "${title}" as ${persona}: ${created.status} ${JSON.stringify(created.json?.error ?? created.json).slice(0, 200)}`);
  return created.json.data.campaign;
}

async function setLanguage(poolId, language, persona = ORGANISER) {
  const r = await api("PUT", `/api/promote/campaigns/${poolId}/language`, persona, { language });
  if (r.json?.ok !== true) throw new CannotRun(`could not set the language of ${poolId}: ${r.status} ${JSON.stringify(r.json?.error ?? r.json)}`);
}

async function createChannel(key, body) {
  const r = await api("POST", "/api/promote/admin/channels", ADMIN, { reason: REASON, ...body });
  if (r.json?.ok !== true) throw new CannotRun(`could not create place ${key}: ${r.status} ${JSON.stringify(r.json?.error ?? r.json).slice(0, 300)}`);
  state.channels[key] = r.json.data.channel;
  return r;
}

const ref = (key) => `ch_${state.channels[key].id}`;

async function main() {
  // ── refuse anything but a local driver ──────────────────────────────────
  let health = null;
  try {
    const res = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(30_000) });
    health = (await res.json())?.data ?? null;
  } catch (e) {
    throw new CannotRun(`nothing is answering at ${BASE}/api/health (${e.message})`);
  }
  if (!health || health.driver === "supabase") {
    throw new CannotRun(`${BASE} runs the ${health?.driver ?? "unknown"} driver — this probe toggles a flag and writes data; run it on dev:pglite or the mock driver`);
  }
  console.log(`\n  probe:promote-channels · ${BASE} · driver=${health.driver} · organiser=${ORGANISER} · run ${RUN}\n`);

  try {
    ({ chromium } = await import("@playwright/test"));
  } catch (e) {
    throw new CannotRun(`@playwright/test is not installed (${e.message}) — npm run e2e:install`);
  }
  mkdirSync(OUT, { recursive: true });
  for (const f of readdirSync(OUT)) if (/^\d\d-.*--(pass|fail)\.(png|html)$/.test(f)) rmSync(join(OUT, f));
  browser = await chromium.launch();
  cardPage = await (await browser.newContext({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 1 })).newPage();

  for (const persona of [ADMIN, ORGANISER, OTHER_ORGANISER, VISITOR]) await signIn(persona);
  await flagOn();

  // ── arrange: pools (reused by title) and this run's places ──────────────
  const config = (await api("GET", "/api/config", ORGANISER)).json?.data ?? {};
  const liveTracks = (config.verticals ?? []).map((v) => v.key);
  if (!liveTracks.includes(TRACK)) throw new CannotRun(`the ${TRACK} track is not live on this server`);

  state.pools.hi = await ensurePool(ORGANISER, "Promote probe · BPSC pool taught in Hindi", TRACK);
  state.pools.en = await ensurePool(ORGANISER, "Promote probe · BPSC pool taught in English", TRACK);
  state.pools.other = await ensurePool(OTHER_ORGANISER, "Promote probe · another organiser's BPSC pool", TRACK);
  await setLanguage(state.pools.hi.id, "hi");
  await setLanguage(state.pools.en.id, "en");
  await setLanguage(state.pools.other.id, "hi", OTHER_ORGANISER);

  const hiPath = `/campaigns/${state.pools.hi.id}`;
  const enPath = `/campaigns/${state.pools.en.id}`;
  /** Each post version starts with a marker, so the copied text proves which version was used. */
  const t = (marker) => `${marker} {{title}} — {{price}} per person. Join: {{url}}`;

  // A1 is the first of these; the rest are fixtures for the B–H cases.
  const a1 = await createChannel("hi", {
    name: `Probe BPSC Hindi Telegram ${RUN}`, kind: "telegram", url: `https://t.me/probe_bpsc_hindi_${RUN}`,
    verticalTags: [TRACK], languages: ["hi"], joinMode: "request",
    joinInstructions: "Send a join request; the moderators approve within a day.",
    postingNotes: "One study-group post per week. No paid ads.",
    postTemplates: { hi: t("HINDI-TEMPLATE"), en: t("ENGLISH-TEMPLATE") }, sortWeight: 900, isActive: true,
  });
  await createChannel("en", {
    name: `Probe BPSC English subreddit ${RUN}`, kind: "reddit", url: `https://www.reddit.com/r/probe_bpsc_en_${RUN}`,
    verticalTags: [TRACK], languages: ["en"], joinMode: "open", postTemplates: { en: t("ENGLISH-ONLY") }, sortWeight: 500,
  });
  await createChannel("multi", {
    name: `Probe BPSC bilingual forum ${RUN}`, kind: "forum", url: `https://forum.example.org/probe-bpsc-${RUN}`,
    verticalTags: [TRACK], languages: ["en", "hi"], joinMode: "open",
    postTemplates: { hi: t("HINDI-MULTI"), en: t("ENGLISH-MULTI") }, sortWeight: 700,
  });
  await createChannel("any", {
    name: `Probe BPSC any-language site ${RUN}`, kind: "website", url: `https://probe-bpsc-${RUN}.example.org/`,
    verticalTags: [TRACK], languages: [], joinMode: "open", sortWeight: 300,
  });
  await createChannel("cuet", {
    name: `Probe CUET channel ${RUN}`, kind: "youtube", url: `https://www.youtube.com/@probe_cuet_${RUN}`,
    verticalTags: ["cuet"], languages: [], joinMode: "open", sortWeight: 999,
  });
  await createChannel("inactive", {
    name: `Probe switched-off place ${RUN}`, kind: "discord", url: `https://discord.com/invite/probe${RUN}`,
    verticalTags: [TRACK], languages: ["hi"], joinMode: "invite_only", isActive: false,
  });
  await createChannel("edit", {
    name: `Probe place to re-tag ${RUN}`, kind: "linkedin", url: `https://www.linkedin.com/groups/probe${RUN}`,
    verticalTags: ["cuet"], languages: ["en"], joinMode: "request",
  });

  // ═══ A · staff curate ════════════════════════════════════════════════
  await runCase(1, "A1", "admin-creates-channel", "Admin creates a place; it is approved and listed in the console", async () => {
    const ch = state.channels.hi;
    const imgs = await shots(ADMIN, `/admin/promotion-channels?vertical=${TRACK}`, {
      target: `[data-testid="promote-admin-channel"][data-id="${ch.id}"]`,
    });
    const pass = a1.status === 201 && ch.state === "approved" && ch.isActive === true;
    return { pass, details: [`created ${ch.id} state=${ch.state} active=${ch.isActive}`], imgs, exchanges: [exchange("create", a1, pass)] };
  });

  await runCase(2, "A2", "inactive-hidden", "A switched-off place is never shown to an organiser", async () => {
    const all = await board(state.pools.hi.id, true);
    const hidden = !refsOf(all.board).includes(ref("inactive"));
    const imgs = await shots(ORGANISER, hiPath);
    const pageHasIt = await (async () => {
      const { page } = await openPage(ORGANISER, 1280, hiPath, { waitFor: '[data-testid="promote-panel"]' });
      try { return (await page.locator(card(ref("inactive"))).count()) > 0; } finally { await page.close(); }
    })();
    const pass = hidden && !pageHasIt;
    return { pass, details: [`board (all languages) includes it: ${!hidden}`, `page shows it: ${pageHasIt}`], imgs, exchanges: [exchange("board, all languages", all.raw, hidden)] };
  });

  // E23 → E24 → A3/E25, and A4, are ordered so the suggestion exists first.
  const suggestion = { name: `Probe suggested BPSC group ${RUN}`, url: `https://t.me/probe_suggested_${RUN}` };
  await runCase(23, "E23", "suggestion-pending", "An organiser's suggestion waits for review and is not listed", async () => {
    const before = await board(state.pools.hi.id, true);
    const { page } = await openPage(ORGANISER, 1280, hiPath, { waitFor: '[data-testid="promote-suggest"]' });
    let shown = false;
    try {
      await page.fill("#promote-suggest-name", suggestion.name);
      await page.fill("#promote-suggest-url", suggestion.url);
      await page.selectOption("#promote-suggest-join", "request");
      await page.fill("#promote-suggest-note", "Most BPSC aspirants in Patna are in this group.");
      shown = await clickUntil(page, page.getByRole("button", { name: "Suggest this place" }),
        async () => (await page.locator('[data-testid="promote-suggestions"] li', { hasText: suggestion.name }).count()) > 0, 2);
    } finally { await page.close(); }
    const after = await board(state.pools.hi.id, true);
    const mine = (after.board?.suggestions ?? []).find((s) => s.name === suggestion.name);
    state.suggested = mine?.id ?? null;
    const notListed = !(after.board?.channels ?? []).some((c) => c.name === suggestion.name);
    const imgs = await shots(ORGANISER, hiPath, { target: '[data-testid="promote-suggestions"]', waitFor: '[data-testid="promote-panel"]' });
    const pass = shown && mine?.state === "pending" && notListed && Boolean(before.board);
    return { pass, details: [`suggestion ${mine?.id ?? "missing"} state=${mine?.state}`, `listed as a place: ${!notListed}`], imgs, exchanges: [exchange("board after suggesting", after.raw, pass)] };
  });

  await runCase(24, "E24", "other-organiser-cannot-see-pending", "Another organiser cannot see a pending suggestion", async () => {
    const other = await board(state.pools.other.id, true, OTHER_ORGANISER);
    const sees = (other.board?.channels ?? []).some((c) => c.id === state.suggested)
      || (other.board?.suggestions ?? []).some((s) => s.id === state.suggested);
    const queue = await api("GET", "/api/promote/admin/channels?state=pending", ADMIN);
    const inQueue = (queue.json?.data?.channels ?? []).some((c) => c.id === state.suggested);
    const imgs = await shots(OTHER_ORGANISER, `/campaigns/${state.pools.other.id}`);
    const pass = Boolean(state.suggested) && !sees && inQueue;
    return { pass, details: [`visible to the other organiser: ${sees}`, `in the staff queue: ${inQueue}`], imgs, exchanges: [exchange("other organiser's board", other.raw, !sees)] };
  });

  await runCase(3, "A3", "approve-suggestion", "Admin approves the suggestion in the console", async () => {
    const id = state.suggested;
    if (!id) return { pass: false, details: ["no suggestion to approve (E23 failed)"] };
    const { page } = await openPage(ADMIN, 1280, "/admin/promotion-channels?state=pending", { waitFor: `[data-testid="promote-admin-channel"][data-id="${id}"]` });
    try {
      const row = page.locator(`[data-testid="promote-admin-channel"][data-id="${id}"]`);
      await clickUntil(page, row.getByRole("button", { name: "Approve" }), async () => {
        const r = await api("GET", "/api/promote/admin/channels?state=approved", ADMIN);
        return (r.json?.data?.channels ?? []).some((c) => c.id === id);
      }, 2);
    } finally { await page.close(); }
    const approved = await api("GET", "/api/promote/admin/channels?state=approved", ADMIN);
    const row = (approved.json?.data?.channels ?? []).find((c) => c.id === id);
    const imgs = await shots(ADMIN, "/admin/promotion-channels?state=approved", { target: `[data-testid="promote-admin-channel"][data-id="${id}"]` });
    const pass = row?.state === "approved";
    return { pass, details: [`state after approve: ${row?.state ?? "missing"}`, `approved by: ${row?.approvedByName ?? "?"}`], imgs, exchanges: [exchange("staff list, approved", approved, pass)] };
  });

  await runCase(25, "E25", "visible-after-approve", "The approved suggestion now shows for the organiser's pool", async () => {
    const all = await board(state.pools.hi.id, false);
    const shown = (all.board?.channels ?? []).some((c) => c.id === state.suggested);
    const imgs = await shots(ORGANISER, hiPath, { target: state.suggested ? card(`ch_${state.suggested}`) : undefined, waitFor: '[data-testid="promote-panel"]' });
    return { pass: shown, details: [`in the Hindi pool's board: ${shown}`], imgs, exchanges: [exchange("board", all.raw, shown)] };
  });

  // Suggested by the OTHER organiser, so one organiser's ten-a-day limit is
  // spent at one suggestion per run (E23), not two.
  await runCase(4, "A4", "reject-not-listed", "A rejected suggestion is not listed, and its suggester sees why", async () => {
    const s = await api("POST", "/api/promote/suggestions", OTHER_ORGANISER, {
      name: `Probe rejected place ${RUN}`, kind: "website", url: `https://probe-rejected-${RUN}.example.org/`,
      verticalTags: [TRACK], languages: [], joinMode: "open", note: "Paid coaching ads",
    });
    const id = s.json?.data?.suggestion?.id;
    state.rejected = id ?? null;
    if (!id) return { pass: false, details: [`suggestion failed: ${s.status}`], exchanges: [exchange("suggest", s, false)] };
    const { page } = await openPage(ADMIN, 1280, "/admin/promotion-channels?state=pending", { waitFor: `[data-testid="promote-admin-channel"][data-id="${id}"]` });
    try {
      await page.fill(`#pc-reason-${id}`, "Advertises paid coaching, not a study community");
      await clickUntil(page, page.locator(`[data-testid="promote-admin-channel"][data-id="${id}"]`).getByRole("button", { name: "Reject" }), async () => {
        const r = await api("GET", "/api/promote/admin/channels?state=rejected", ADMIN);
        return (r.json?.data?.channels ?? []).some((c) => c.id === id);
      }, 2);
    } finally { await page.close(); }
    const organisers = await board(state.pools.hi.id, true);
    const listed = (organisers.board?.channels ?? []).some((c) => c.id === id);
    const suggester = await board(state.pools.other.id, true, OTHER_ORGANISER);
    const theirs = (suggester.board?.suggestions ?? []).find((x) => x.id === id);
    const imgs = await shots(OTHER_ORGANISER, `/campaigns/${state.pools.other.id}`, { target: '[data-testid="promote-suggestions"]', waitFor: '[data-testid="promote-panel"]' });
    const pass = !listed && theirs?.state === "rejected" && Boolean(theirs?.rejectedReason);
    return { pass, details: [`listed for an organiser: ${listed}`, `suggester sees: ${theirs?.state} — ${theirs?.rejectedReason ?? ""}`], imgs, exchanges: [exchange("suggester's board after reject", suggester.raw, pass)] };
  });

  await runCase(5, "A5", "edit-reflected", "Editing a place's track and language is reflected for organisers", async () => {
    const before = await board(state.pools.hi.id, false);
    const wasShown = refsOf(before.board).includes(ref("edit"));
    const ch = state.channels.edit;
    const patch = await api("PATCH", `/api/promote/admin/channels/${ch.id}`, ADMIN, {
      name: ch.name, kind: ch.kind, url: ch.url, verticalTags: [TRACK], languages: ["hi"], joinMode: ch.joinMode,
      postTemplates: { hi: "HINDI-EDITED {{title}} {{url}}" }, isActive: true, sortWeight: 100, reason: "Probe: now a BPSC Hindi group",
    });
    const after = await board(state.pools.hi.id, false);
    const nowShown = refsOf(after.board).includes(ref("edit"));
    const imgs = await shots(ORGANISER, hiPath, { target: card(ref("edit")), waitFor: '[data-testid="promote-panel"]' });
    const pass = patch.json?.ok === true && !wasShown && nowShown;
    return { pass, details: [`shown before the edit: ${wasShown}`, `shown after: ${nowShown}`], imgs, exchanges: [exchange("edit", patch, patch.json?.ok === true)] };
  });

  await runCase(6, "A6", "non-https-refused", "A non-https address is refused for staff, organisers and suggestions", async () => {
    const staff = await api("POST", "/api/promote/admin/channels", ADMIN, {
      name: "Plain web forum", kind: "forum", url: "http://forum.example.org/plain", verticalTags: [TRACK], reason: REASON,
    });
    const mine = await api("POST", "/api/promote/my-channels", ORGANISER, { label: "Plain group", url: "http://t.me/plain", kind: "telegram" });
    const sugg = await api("POST", "/api/promote/suggestions", ORGANISER, { name: "Plain place", url: "http://plain.example.org/", kind: "website", verticalTags: [TRACK] });
    const refused = [staff, mine, sugg].every((r) => r.status === 422 && r.json?.ok === false);
    return {
      pass: refused,
      details: [`statuses: ${staff.status}, ${mine.status}, ${sugg.status}`],
      exchanges: [exchange("staff create", staff, staff.status === 422), exchange("organiser's own channel", mine, mine.status === 422), exchange("suggestion", sugg, sugg.status === 422)],
    };
  });

  // ═══ B · what a pool is shown ══════════════════════════════════════════
  await runCase(7, "B7", "hindi-bpsc-shows-matches", "A Hindi BPSC pool shows Hindi, bilingual and any-language BPSC places", async () => {
    const b = await board(state.pools.hi.id, false);
    const refs = refsOf(b.board);
    const want = [ref("hi"), ref("multi"), ref("any")];
    const ok = want.every((r) => refs.includes(r)) && b.board?.language === "hi";
    const imgs = await shots(ORGANISER, hiPath);
    return { pass: ok, details: [`language ${b.board?.language}`, `shown: ${want.map((r) => `${r.slice(0, 11)}=${refs.includes(r)}`).join(" ")}`], imgs, exchanges: [exchange("board", b.raw, ok)] };
  });

  await runCase(8, "B8", "english-only-hidden-unless-all", "An English-only place is hidden from a Hindi pool unless All languages is on", async () => {
    const narrow = await board(state.pools.hi.id, false);
    const wide = await board(state.pools.hi.id, true);
    const hiddenNarrow = !refsOf(narrow.board).includes(ref("en"));
    const shownWide = refsOf(wide.board).includes(ref("en"));
    let uiWide = false;
    const imgs = await shots(ORGANISER, hiPath, {
      act: async (page) => {
        uiWide = await clickUntil(page, page.getByTestId("promote-all-languages"),
          async () => (await page.locator(card(ref("en"))).count()) > 0, 2);
      },
    });
    const pass = hiddenNarrow && shownWide && uiWide;
    return { pass, details: [`hidden in Hindi: ${hiddenNarrow}`, `shown with all languages: ${shownWide}`, `the toggle shows it in the page: ${uiWide}`], imgs, exchanges: [exchange("all languages", wide.raw, shownWide)] };
  });

  await runCase(9, "B9", "language-filter", "Changing the pool's language changes the places shown", async () => {
    const { page } = await openPage(ORGANISER, 1280, hiPath, { waitFor: '[data-testid="promote-panel"]' });
    let switched = false;
    let english = { en: false, hi: true };
    try {
      await page.selectOption("#promote-language", "en");
      await page.waitForSelector('[data-testid="promote-panel"][data-language="en"]', { timeout: 20_000 });
      switched = true;
      english = { en: (await page.locator(card(ref("en"))).count()) > 0, hi: (await page.locator(card(ref("hi"))).count()) > 0 };
    } finally { await page.close(); }
    const imgs = await shots(ORGANISER, hiPath);
    await setLanguage(state.pools.hi.id, "hi"); // put the pool back
    const back = await board(state.pools.hi.id, false);
    const pass = switched && english.en && !english.hi && back.board?.language === "hi";
    return { pass, details: [`switched to English: ${switched}`, `English place shown: ${english.en}`, `Hindi-only place shown: ${english.hi}`, `restored to: ${back.board?.language}`], imgs };
  });

  await runCase(10, "B10", "unrelated-track-hidden", "A place for another track is never shown", async () => {
    const narrow = await board(state.pools.hi.id, false);
    const wide = await board(state.pools.hi.id, true);
    const absent = !refsOf(narrow.board).includes(ref("cuet")) && !refsOf(wide.board).includes(ref("cuet"));
    const imgs = await shots(ORGANISER, hiPath);
    return { pass: absent, details: [`CUET place absent in both views: ${absent}`], imgs, exchanges: [exchange("all languages", wide.raw, absent)] };
  });

  await runCase(11, "B11", "open-link-safe", "Open goes to the real address, in a new tab, with a safe rel and the hostname shown", async () => {
    const ch = state.channels.hi;
    const { page } = await openPage(ORGANISER, 1280, hiPath, { waitFor: card(ref("hi")) });
    let link = {};
    try {
      link = await page.locator(`${card(ref("hi"))} [data-testid="promote-open"]`).evaluate((a) => ({
        href: a.getAttribute("href"), target: a.getAttribute("target"), rel: a.getAttribute("rel"), text: a.textContent,
      }));
    } finally { await page.close(); }
    const rel = (link.rel ?? "").split(/\s+/);
    const host = new URL(ch.url).hostname;
    const pass = link.href === ch.url && link.target === "_blank" && ["noopener", "noreferrer", "nofollow"].every((r) => rel.includes(r)) && (link.text ?? "").includes(host);
    const imgs = await shots(ORGANISER, hiPath, { target: card(ref("hi")) });
    return { pass, details: [`href ${link.href}`, `target ${link.target} · rel ${link.rel}`, `label "${(link.text ?? "").trim()}"`], imgs };
  });

  await runCase(12, "B12", "empty-state-and-suggest", "With nothing listed, the panel says so honestly and offers the suggest form", async () => {
    const admin = await api("GET", "/api/promote/admin/channels?state=active", ADMIN);
    const used = new Set((admin.json?.data?.channels ?? []).flatMap((c) => c.verticalTags));
    const empty = liveTracks.find((k) => !used.has(k) && k !== TRACK);
    if (!empty) return { pass: false, details: ["every live track already has a listed place — cannot show an empty state"] };
    const pool = await ensurePool(ORGANISER, `Promote probe · empty ${empty} pool`, empty);
    await setLanguage(pool.id, "hi");
    const b = await board(pool.id, true);
    const path = `/campaigns/${pool.id}`;
    const { page } = await openPage(ORGANISER, 1280, path, { waitFor: '[data-testid="promote-panel"]' });
    let ui = {};
    try {
      ui = { empty: (await page.getByTestId("promote-empty").count()) > 0, form: (await page.getByTestId("promote-suggest").count()) > 0 };
    } finally { await page.close(); }
    const imgs = await shots(ORGANISER, path);
    const pass = (b.board?.channels ?? []).length === 0 && ui.empty && ui.form;
    return { pass, details: [`track ${empty}`, `places: ${(b.board?.channels ?? []).length}`, `empty message: ${ui.empty}`, `suggest form: ${ui.form}`], imgs };
  });

  // ═══ C · recording progress ════════════════════════════════════════════
  const statusCase = async (status) => {
    const r = ref("hi");
    const { page } = await openPage(ORGANISER, 1280, hiPath, { waitFor: card(r) });
    let ui = false;
    try {
      ui = await clickUntil(page, page.locator(`${card(r)} [data-testid="promote-status-${status}"]`),
        async () => (await page.locator(`${card(r)}[data-status="${status}"]`).count()) > 0, 3);
    } finally { await page.close(); }
    const b = await board(state.pools.hi.id, false);
    const row = (b.board?.channels ?? []).find((c) => c.ref === r);
    const imgs = await shots(ORGANISER, hiPath, { target: card(r) });
    return { ui, row, raw: b.raw, imgs };
  };

  await runCase(13, "C13", "status-requested", "Requested is recorded with its time", async () => {
    const { ui, row, raw, imgs } = await statusCase("requested");
    const pass = ui && row?.status === "requested" && Boolean(row?.requestedAt);
    return { pass, details: [`status ${row?.status} · requestedAt ${row?.requestedAt}`], imgs, exchanges: [exchange("board", raw, pass)] };
  });

  await runCase(14, "C14", "status-joined", "Joined is recorded, keeping when it was requested", async () => {
    const { ui, row, raw, imgs } = await statusCase("joined");
    const pass = ui && row?.status === "joined" && Boolean(row?.joinedAt) && Boolean(row?.requestedAt);
    return { pass, details: [`status ${row?.status} · joinedAt ${row?.joinedAt} · requestedAt ${row?.requestedAt}`], imgs, exchanges: [exchange("board", raw, pass)] };
  });

  const copyCase = async (persona, path, r, kind) => {
    let copied = null;
    let clip = null;
    const imgs = await shots(persona, path, {
      target: card(r),
      act: async (page, width) => {
        const ok = await clickUntil(page, page.locator(`${card(r)} [data-testid="promote-copy-${kind}"]`),
          async () => (await page.locator(`${card(r)}[data-copied-kind="${kind}"]`).count()) > 0, 3);
        if (ok && width === 1280) {
          copied = await page.locator(card(r)).getAttribute("data-copied-text");
          clip = await page.evaluate(() => navigator.clipboard.readText()).catch(() => null);
        }
      },
    });
    return { copied, clip, imgs };
  };

  await runCase(15, "C15", "copied-link-has-src", "The copied link is this pool's address with ?src= naming the place", async () => {
    const { copied, clip, imgs } = await copyCase(ORGANISER, hiPath, ref("hi"), "link");
    const want = `/campaigns/${state.pools.hi.id}?src=${ref("hi")}`;
    const pass = typeof copied === "string" && copied.startsWith("http") && copied.endsWith(want);
    return { pass, details: [`copied: ${copied}`, `clipboard: ${clip ?? "(not readable here)"}`], imgs };
  });

  await runCase(16, "C16", "copied-post-in-pool-language", "The copied post is the Hindi version, filled in", async () => {
    const { copied, clip, imgs } = await copyCase(ORGANISER, hiPath, ref("hi"), "post");
    const text = String(copied ?? "");
    const pass = text.startsWith("HINDI-TEMPLATE") && text.includes(state.pools.hi.title) && text.includes("₹99")
      && text.includes(`?src=${ref("hi")}`) && !text.includes("{{");
    return { pass, details: [`copied: ${text.slice(0, 300)}`, `clipboard: ${(clip ?? "(not readable here)").slice(0, 120)}`], imgs };
  });

  let firstPostedAt = null;
  await runCase(17, "C17", "posted-with-time", "Posted is recorded with its time and appears under Already posted", async () => {
    const { ui, row, raw, imgs: cardImgs } = await statusCase("posted");
    firstPostedAt = row?.postedAt ?? null;
    const listImgs = await shots(ORGANISER, hiPath, { target: '[data-testid="promote-posted"]', waitFor: '[data-testid="promote-panel"]' });
    const { page } = await openPage(ORGANISER, 1280, hiPath, { waitFor: '[data-testid="promote-panel"]' });
    let listed = false;
    try { listed = (await page.locator(`[data-testid="promote-posted"] [data-ref="${ref("hi")}"]`).count()) === 1; } finally { await page.close(); }
    const pass = ui && row?.status === "posted" && Boolean(row?.postedAt) && listed;
    return { pass, details: [`postedAt ${row?.postedAt}`, `in Already posted: ${listed}`], imgs: [...cardImgs, ...listImgs], exchanges: [exchange("board", raw, pass)] };
  });

  await runCase(18, "C18", "posted-twice-one-row", "Posting twice keeps one row and the first time", async () => {
    const again = await api("POST", `/api/promote/campaigns/${state.pools.hi.id}/status`, ORGANISER, { channelRef: ref("hi"), status: "posted" });
    const b = await board(state.pools.hi.id, false);
    const rows = (b.board?.channels ?? []).filter((c) => c.ref === ref("hi"));
    const p = again.json?.data?.progress;
    const imgs = await shots(ORGANISER, hiPath, { target: '[data-testid="promote-posted"]', waitFor: '[data-testid="promote-panel"]' });
    const pass = again.json?.ok === true && p?.created === false && p?.postedAt === firstPostedAt && rows.length === 1;
    return { pass, details: [`created ${p?.created} · postedAt ${p?.postedAt} (first ${firstPostedAt}) · rows ${rows.length}`], imgs, exchanges: [exchange("post again", again, pass)] };
  });

  await runCase(19, "C19", "status-scoped-to-pool", "A status on one pool says nothing about the organiser's other pool", async () => {
    const other = await board(state.pools.en.id, true);
    const row = (other.board?.channels ?? []).find((c) => c.ref === ref("hi"));
    // ⚠️  `waitFor` IS THE PANEL, NOT THE CARD. `shots` defaults `waitFor`
    //     to `target`, and the Hindi-only place is NOT on the English pool
    //     until "All languages" is ticked — which happens in `act`, AFTER
    //     the wait. So the default waited 90s for a card that could not
    //     appear yet, every run (4 Oct 2026, run mutakot8).
    const imgs = await shots(ORGANISER, enPath, {
      act: async (page) => { await clickUntil(page, page.getByTestId("promote-all-languages"), async () => (await page.locator(card(ref("hi"))).count()) > 0, 2); },
      target: card(ref("hi")),
      waitFor: '[data-testid="promote-panel"]',
    });
    const pass = Boolean(row) && row.status === null && row.postedAt === null;
    return { pass, details: [`English pool sees status ${row?.status ?? "(not shown)"}`], imgs, exchanges: [exchange("English pool, all languages", other.raw, pass)] };
  });

  // ═══ D · languages ═════════════════════════════════════════════════════
  await runCase(20, "D20", "multilingual-shown-for-both", "A place in Hindi and English is shown to both pools", async () => {
    const hi = await board(state.pools.hi.id, false);
    const en = await board(state.pools.en.id, false);
    const both = refsOf(hi.board).includes(ref("multi")) && refsOf(en.board).includes(ref("multi"));
    const imgs = [
      ...(await shots(ORGANISER, hiPath, { target: card(ref("multi")) })),
      ...(await shots(ORGANISER, enPath, { target: card(ref("multi")) })),
    ];
    return { pass: both, details: [`Hindi pool: ${refsOf(hi.board).includes(ref("multi"))}`, `English pool: ${refsOf(en.board).includes(ref("multi"))}`], imgs };
  });

  await runCase(21, "D21", "hindi-vs-english-template", "The same place copies the Hindi post for the Hindi pool and the English post for the English pool", async () => {
    const hi = await copyCase(ORGANISER, hiPath, ref("multi"), "post");
    const en = await copyCase(ORGANISER, enPath, ref("multi"), "post");
    const pass = String(hi.copied ?? "").startsWith("HINDI-MULTI") && String(en.copied ?? "").startsWith("ENGLISH-MULTI");
    return { pass, details: [`Hindi pool: ${String(hi.copied).slice(0, 140)}`, `English pool: ${String(en.copied).slice(0, 140)}`], imgs: [...hi.imgs, ...en.imgs] };
  });

  await runCase(22, "D22", "all-languages-widens", "All languages widens the list, and only widens it", async () => {
    const narrow = refsOf((await board(state.pools.hi.id, false)).board);
    const wideB = await board(state.pools.hi.id, true);
    const wide = refsOf(wideB.board);
    const pass = wide.length > narrow.length && narrow.every((r) => wide.includes(r)) && wide.includes(ref("en"));
    const imgs = await shots(ORGANISER, hiPath, {
      act: async (page) => { await clickUntil(page, page.getByTestId("promote-all-languages"), async () => (await page.locator(card(ref("en"))).count()) > 0, 2); },
    });
    return { pass, details: [`${narrow.length} → ${wide.length} places`], imgs, exchanges: [exchange("all languages", wideB.raw, pass)] };
  });

  // ═══ F · the organiser's own channels ══════════════════════════════════
  await runCase(26, "F26", "add-my-channel", "An organiser adds a link-only channel of their own", async () => {
    const label = `My Patna study group ${RUN}`;
    const url = `https://t.me/probe_my_group_${RUN}`;
    const { page } = await openPage(ORGANISER, 1280, hiPath, { waitFor: '[data-testid="promote-add-my-channel"]' });
    let added = false;
    let fields = [];
    try {
      fields = await page.locator('[data-testid="promote-add-my-channel"] input, [data-testid="promote-add-my-channel"] select, [data-testid="promote-add-my-channel"] textarea')
        .evaluateAll((els) => els.map((e) => `${e.tagName.toLowerCase()}:${e.getAttribute("type") ?? ""}:${e.id}`));
      await page.fill("#promote-my-label", label);
      await page.fill("#promote-my-url", url);
      added = await clickUntil(page, page.getByRole("button", { name: "Add to my channels" }),
        async () => (await page.locator('[data-testid="promote-my-channels"] [data-testid="promote-place"]', { hasText: label }).count()) > 0, 2);
    } finally { await page.close(); }
    const b = await board(state.pools.hi.id, false);
    const mine = (b.board?.myChannels ?? []).find((c) => c.url === url);
    state.mine = mine?.id ?? null;
    const noSecrets = fields.every((f) => !/password|file|token|secret/i.test(f));
    const imgs = await shots(ORGANISER, hiPath, { target: '[data-testid="promote-my-channels"]', waitFor: '[data-testid="promote-panel"]' });
    const pass = added && Boolean(mine) && noSecrets;
    return { pass, details: [`added: ${added} · ref ${mine?.ref}`, `form fields: ${fields.join(", ")}`], imgs, exchanges: [exchange("board", b.raw, pass)] };
  });

  await runCase(29, "F29", "my-channels-private", "One organiser never sees another's own channels", async () => {
    const theirs = await api("POST", "/api/promote/my-channels", OTHER_ORGANISER, {
      label: `Their private group ${RUN}`, url: `https://t.me/probe_their_group_${RUN}`, kind: "telegram", verticalTags: [TRACK],
    });
    state.theirs = theirs.json?.data?.channel?.id ?? null;
    const a = await board(state.pools.hi.id, true);
    const b = await board(state.pools.other.id, true, OTHER_ORGANISER);
    const aSees = (a.board?.myChannels ?? []).some((c) => c.id === state.theirs);
    const bSees = (b.board?.myChannels ?? []).some((c) => c.id === state.theirs);
    const del = state.theirs ? await api("DELETE", `/api/promote/my-channels/${state.theirs}`, ORGANISER) : null;
    const imgs = await shots(ORGANISER, hiPath, { target: '[data-testid="promote-my-channels"]', waitFor: '[data-testid="promote-panel"]' });
    const pass = Boolean(state.theirs) && !aSees && bSees && del?.status === 404;
    return {
      pass, details: [`owner sees it: ${bSees}`, `other organiser sees it: ${aSees}`, `other organiser's delete: ${del?.status}`], imgs,
      exchanges: [exchange("owner adds", theirs, Boolean(state.theirs)), ...(del ? [exchange("someone else tries to delete it", del, del.status === 404)] : [])],
    };
  });

  // ═══ G · what must not be possible ═════════════════════════════════════
  await runCase(30, "G30", "no-import-or-scrape", "The panel offers no import, scrape, auto-post or sign-in-elsewhere action", async () => {
    const { page } = await openPage(ORGANISER, 1280, hiPath, { waitFor: '[data-testid="promote-panel"]' });
    let labels = [];
    let risky = 0;
    try {
      labels = await page.locator('[data-testid="promote-panel"] button, [data-testid="promote-panel"] a, [data-testid="promote-panel"] label, [data-testid="promote-panel"] summary')
        .evaluateAll((els) => els.map((e) => `${e.textContent ?? ""} ${e.getAttribute("aria-label") ?? ""}`.replace(/\s+/g, " ").trim()));
      risky = await page.locator('[data-testid="promote-panel"] input[type="password"], [data-testid="promote-panel"] input[type="file"]').count();
    } finally { await page.close(); }
    const offending = labels.filter((l) => FORBIDDEN_ACTIONS.test(l));
    const imgs = await shots(ORGANISER, hiPath);
    const pass = labels.length > 10 && offending.length === 0 && risky === 0;
    return { pass, details: [`${labels.length} controls checked`, `offending: ${offending.join(" | ") || "none"}`, `password/file inputs: ${risky}`], imgs };
  });

  await runCase(31, "G31", "logged-out-no-promote", "Signed out: no panel, and the API answers 401", async () => {
    const boardRes = await api("GET", `/api/promote/campaigns/${state.pools.hi.id}`, null);
    const statusRes = await api("POST", `/api/promote/campaigns/${state.pools.hi.id}/status`, null, { channelRef: ref("hi"), status: "declined" });
    const { page } = await openPage(null, 1280, hiPath, { waitFor: "h1" });
    let panels = 1;
    try { await page.waitForTimeout(1500); panels = await page.getByTestId("promote-panel").count(); } finally { await page.close(); }
    const imgs = await shots(null, hiPath, { target: "main", waitFor: "h1" });
    const pass = panels === 0 && boardRes.status === 401 && statusRes.status === 401;
    return { pass, details: [`panels on the page: ${panels}`], imgs, exchanges: [exchange("board", boardRes, boardRes.status === 401), exchange("status", statusRes, statusRes.status === 401)] };
  });

  await runCase(32, "G32", "non-owner-cannot-change-status", "A learner who does not organise the pool cannot change its status", async () => {
    const before = (await board(state.pools.hi.id, false)).board;
    const attempt = await api("POST", `/api/promote/campaigns/${state.pools.hi.id}/status`, VISITOR, { channelRef: ref("hi"), status: "declined" });
    const readAttempt = await api("GET", `/api/promote/campaigns/${state.pools.hi.id}`, VISITOR);
    const after = (await board(state.pools.hi.id, false)).board;
    const unchanged = (before?.channels ?? []).find((c) => c.ref === ref("hi"))?.status === (after?.channels ?? []).find((c) => c.ref === ref("hi"))?.status;
    const { page } = await openPage(VISITOR, 1280, hiPath, { waitFor: "h1" });
    let panels = 1;
    try { await page.waitForTimeout(1500); panels = await page.getByTestId("promote-panel").count(); } finally { await page.close(); }
    const imgs = await shots(VISITOR, hiPath, { target: "main", waitFor: "h1" });
    const pass = [403, 404].includes(attempt.status) && [403, 404].includes(readAttempt.status) && unchanged && panels === 0;
    return { pass, details: [`status write: ${attempt.status} ${attempt.json?.error?.code}`, `board read: ${readAttempt.status}`, `unchanged: ${unchanged}`, `panels: ${panels}`], imgs, exchanges: [exchange("status write", attempt, pass), exchange("board read", readAttempt, [403, 404].includes(readAttempt.status))] };
  });

  let visitorWasMember = false;
  await runCase(33, "G33", "visit-with-src-recorded", "Arriving through a ?src= link records a visit for that place", async () => {
    const before = (await board(state.pools.hi.id, false)).board;
    const visitsBefore = (before?.channels ?? []).find((c) => c.ref === ref("any"))?.visits ?? 0;
    const member = await api("GET", "/api/campaigns?scope=mine", VISITOR);
    visitorWasMember = (member.json?.data?.campaigns ?? []).some((c) => c.id === state.pools.hi.id);
    const path = `${hiPath}?src=${ref("any")}`;
    const { page, response } = await openPage(VISITOR, 1280, path, {
      waitFor: "h1",
      responseWait: (r) => r.url().includes("/api/promote/visits") && r.request().method() === "POST",
    });
    let beacon = null;
    try {
      const res = await response;
      beacon = res ? { status: res.status(), body: await res.json().catch(() => null) } : null;
    } finally { await page.close(); }
    const after = await board(state.pools.hi.id, false);
    const visitsAfter = (after.board?.channels ?? []).find((c) => c.ref === ref("any"))?.visits ?? 0;
    const imgs = await shots(ORGANISER, hiPath, { target: card(ref("any")) });
    const pass = beacon?.status === 200 && beacon?.body?.data?.recorded === true && visitsAfter === visitsBefore + 1;
    return {
      pass, details: [`beacon ${beacon?.status} ${JSON.stringify(beacon?.body?.data ?? beacon?.body)}`, `visits ${visitsBefore} → ${visitsAfter}`], imgs,
      exchanges: [exchange("organiser's board after the visit", after.raw, pass)],
    };
  });

  // ═══ H · nothing else changed ══════════════════════════════════════════
  await runCase(34, "H34", "join-flow-unchanged", "The existing invite-and-join flow still works, and the join is attributed", async () => {
    const invite = await api("POST", `/api/campaigns/${state.pools.hi.id}/invites`, ORGANISER, {});
    const token = invite.json?.data?.invite?.token;
    const accept = token ? await api("POST", `/api/invites/${token}/accept`, VISITOR) : null;
    const member = await api("GET", "/api/campaigns?scope=mine", VISITOR);
    const isMember = (member.json?.data?.campaigns ?? []).some((c) => c.id === state.pools.hi.id);
    const b = await board(state.pools.hi.id, false);
    const joins = (b.board?.channels ?? []).find((c) => c.ref === ref("any"))?.joins ?? 0;
    const attributed = visitorWasMember ? null : joins >= 1;
    const imgs = await shots(VISITOR, hiPath, { target: "main", waitFor: "h1" });
    const pass = invite.status === 201 && accept?.status === 200 && accept?.json?.data?.paymentCaptured === false && isMember && attributed !== false;
    return {
      pass,
      details: [
        `invite ${invite.status} · accept ${accept?.status} · member ${isMember}`,
        attributed === null ? "attribution not checked: this visitor already belonged to the pool from an earlier run" : `join attributed to the place: ${attributed} (joins ${joins})`,
      ],
      imgs,
      exchanges: [exchange("invite (existing API)", invite, invite.status === 201), ...(accept ? [exchange("accept (existing API)", accept, accept.status === 200)] : [])],
    };
  });

  // ── tidy up while the switch is still on, then H36 turns it off ─────────
  await cleanup();

  await runCase(36, "H36", "flag-off-promote-absent", "With the switch off: no panel, and every Promote route refuses", async () => {
    await flagOff();
    const boardRes = await api("GET", `/api/promote/campaigns/${state.pools.hi.id}`, ORGANISER);
    const beacon = await api("POST", "/api/promote/visits", null, { campaignId: state.pools.hi.id, src: ref("any") });
    const add = await api("POST", "/api/promote/my-channels", ORGANISER, { label: "Late group", url: "https://t.me/late_group", kind: "telegram" });
    const { page } = await openPage(ORGANISER, 1280, hiPath, { waitFor: "h1" });
    let panels = 1;
    try { await page.waitForTimeout(1500); panels = await page.getByTestId("promote-panel").count(); } finally { await page.close(); }
    const imgs = await shots(ORGANISER, hiPath, { target: "main", waitFor: "h1" });
    const refused = [boardRes, beacon, add].every((r) => r.status === 403 && r.json?.error?.code === "FEATURE_DISABLED");
    const pass = panels === 0 && refused;
    return {
      pass, details: [`panels: ${panels}`, `board ${boardRes.status} · beacon ${beacon.status} · add ${add.status}`], imgs,
      exchanges: [exchange("board", boardRes, boardRes.status === 403), exchange("beacon", beacon, beacon.status === 403), exchange("add own channel", add, add.status === 403)],
    };
  });
}

let cleaned = false;
async function cleanup() {
  if (cleaned) return;
  cleaned = true;
  const removals = [];
  if (state.mine) removals.push(api("DELETE", `/api/promote/my-channels/${state.mine}`, ORGANISER));
  if (state.theirs) removals.push(api("DELETE", `/api/promote/my-channels/${state.theirs}`, OTHER_ORGANISER));
  await Promise.allSettled(removals);
  const ids = [...Object.values(state.channels).map((c) => c.id), state.suggested].filter(Boolean);
  for (const id of ids) {
    await api("POST", `/api/promote/admin/channels/${id}/active`, ADMIN, { active: false, reason: "probe:promote-channels cleanup" }).catch(() => null);
  }
  console.log(`  cleanup: switched off ${ids.length} probe place(s), removed ${removals.length} probe channel(s)`);
}

let restoring = false;
async function restore() {
  if (restoring) return;
  restoring = true;
  try { if (flagTouched) await cleanup(); } catch (e) { console.error(`  cleanup failed: ${e.message}`); }
  await restoreFlag();
  try { await browser?.close(); } catch { /* already gone */ }
}

process.on("SIGINT", async () => {
  console.log("\n  interrupted — restoring the flag…");
  await restore();
  process.exit(2);
});

let blocked = null;
try {
  await main();
} catch (e) {
  blocked = e instanceof CannotRun ? e.message : `unexpected: ${e?.stack ?? e}`;
} finally {
  console.log("");
  await restore();
}

/* ── the owner-suite rows (tests/owner-cases/registry.json, S4) ─────────
 * One row per case this probe ran, with the catalogue's id and title.
 * F27, F28 and H35 are written by `probe-promote-connections.mjs`.
 * `statusOff` is H36's verdict for every organiser-facing case — H36 is the
 * case that turns Promote off and proves the panel and every route are
 * gone; the staff console (A1–A6) is deliberately not flag-gated.
 */
function writeOwnerRows() {
  try {
    const catalogue = JSON.parse(readFileSync(resolve("tests", "owner-cases", "cases.json"), "utf8"))
      .filter((c) => String(c.suite).startsWith("S4-"));
    const h36 = results.find((r) => r.id === "H36");
    const rows = catalogue
      .filter((c) => results.some((r) => r.id === c.id))
      .map((c) => {
        const r = results.find((x) => x.id === c.id);
        const staff = /^A[1-6]$/.test(c.id);
        return {
          suite: c.suite,
          id: c.id,
          title: c.title,
          check: `node scripts/probe-promote-channels.mjs {base} — case ${c.id}: ${r.title}`,
          statusOff: c.id === "H36" ? (r.pass ? "PASS" : "FAIL") : staff ? "n/a" : h36 ? (h36.pass ? "PASS" : "FAIL") : "n/a",
          statusOn: c.id === "H36" ? "n/a" : r.pass ? "PASS" : "FAIL",
          result: r.pass ? "pass" : "fail",
          note: [
            staff ? "Staff console: not gated on the flag by design (228), so there is no OFF state to check." : "",
            c.id !== "H36" && !staff ? "OFF = H36 (panel absent, every Promote route 403 FEATURE_DISABLED)." : "",
            r.pass ? "" : (r.details ?? []).join(" | ").slice(0, 400),
            `run ${RUN} on ${BASE}; evidence screenshots/new-features/promote-channels/`,
          ].filter(Boolean).join(" "),
        };
      });
    const dir = resolve("reports", "owner-suites");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "S4-promote-channels-36.json"), JSON.stringify(rows, null, 2));
    writeFileSync(join(OUT, "summary.json"), JSON.stringify({ base: BASE, run: RUN, at: new Date().toISOString(), results }, null, 2));
    console.log(`  owner-suite rows: ${rows.length} written to reports/owner-suites/S4-promote-channels-36.json`);
  } catch (e) {
    console.error(`  could not write the owner-suite rows: ${e.message}`);
  }
}
writeOwnerRows();

const failed = results.filter((r) => !r.pass).length;
const passed = results.length - failed;
if (blocked) {
  console.log(`\n  BLOCKED — ${blocked}\n  ${passed} passed, ${failed} failed before it stopped. Evidence: ${OUT}\n`);
  process.exit(2);
}
console.log(`\n  ${passed} passed, ${failed} failed · evidence in ${OUT}\n`);
process.exit(process.exitCode === 2 ? 2 : failed === 0 ? 0 : 1);
