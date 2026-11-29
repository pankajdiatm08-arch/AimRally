#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  probe:mobile-bottom-nav — THE LEARNER'S PHONE BAR (232), IN A BROWSER
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  Drives a RUNNING LOCAL server with real Chromium at 390px and 1280px and
 *  checks every rule the owner set for `enableMobileBottomNav`:
 *
 *    · a signed-in LEARNER sees the bar at 390px, and nobody sees it at
 *      1280px;
 *    · a partner, staff and a signed-out visitor never see it — checked with
 *      every audience switched ON, so the absence is proved to be the
 *      layout's own role check and not merely the flag's audiences;
 *    · as shipped (rollout 'all', audiences untouched) it reaches learners
 *      and only learners;
 *    · the link for the current section carries aria-current, `/` only on
 *      an exact match, and a tap navigates;
 *    · no page content ends up under the bar: scrolled to the bottom, the
 *      last element of `main` and the footer both end above it;
 *    · it hides while the search field has focus, and comes back after;
 *    · with the switch off there is no bar and no spacer.
 *
 *  Every case writes one PNG to
 *      screenshots/new-features/mobile-bottom-nav/NN-<slug>--<pass|fail>.png
 *
 *  ⚠️  IT WRITES, AND IT PUTS THE SWITCH BACK. The flag is turned on through
 *      the real admin API as the `admin` persona, by the shared
 *      `scripts/lib/flag-switch.mjs`, and restored to exactly what it was —
 *      rollout and all three audiences, `null` included — in `finally`,
 *      including after a failure or Ctrl-C. Nothing else is written.
 *
 *  ⚠️  LOCAL DRIVERS ONLY. Refuses a server on the Supabase driver: it would
 *      be toggling a flag in a real project.
 *
 *  ⚠️  THE PARTNER NEEDS THE `active_role` HINT. `gita` holds learner AND
 *      mentor, and with no hint the guard falls back to her first active
 *      membership — learner — so she would rightly SEE the bar. The probe
 *      sends `active_role=mentor` and confirms it through /api/me before
 *      asserting anything, so a persona that is not what it claims to be
 *      stops the run instead of producing a false pass.
 *
 *  usage:  node scripts/probe-mobile-bottom-nav.mjs [baseUrl] [--learner learner] [--partner gita]
 *          (default base http://127.0.0.1:3000)
 *  exit:   0 every case passed · 1 a case failed · 2 could not run
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { flagSwitch } from "./lib/flag-switch.mjs";

const argv = process.argv.slice(2);
const flagValue = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
const BASE = (argv.find((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--")) ?? process.env.BASE_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const LEARNER = flagValue("--learner") ?? "learner";
const PARTNER = flagValue("--partner") ?? "gita";
const ADMIN = "admin";

const FLAG = "enableMobileBottomNav";
const REASON = "probe:mobile-bottom-nav";
/** `getConfig` caches 5s per module instance; pages and route handlers do not share one. */
const CACHE_MS = 6_000;
const RUN = Date.now().toString(36);
const OUT = resolve("screenshots", "new-features", "mobile-bottom-nav");
const NAV = '[data-testid="mobile-bottom-nav"]';
const SPACER = '[data-testid="mobile-bottom-nav-spacer"]';
const LINKS = [
  { href: "/", label: "Home" },
  { href: "/discover", label: "Discover" },
  { href: "/search", label: "Search" },
  { href: "/progress", label: "Your learning" },
];
/** The pages the learner checks run on: one per link, so each section is seen as "here". */
const PAGES = LINKS.map((l) => l.href);

class CannotRun extends Error {}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ── results ───────────────────────────────────────────────────────────── */
const results = [];

/* ── HTTP ──────────────────────────────────────────────────────────────── */
const sessions = new Map(); // persona -> { cookie, cookies[], userId }

/** Personas that must be seen in a role other than their first membership. */
const ROLE_HINT = { [PARTNER]: "mentor" };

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
  const cookies = (res.headers.getSetCookie?.() ?? []).map((line) => {
    const [pair] = line.split(";");
    const eq = pair.indexOf("=");
    return { name: pair.slice(0, eq).trim(), value: pair.slice(eq + 1).trim(), url: BASE };
  });
  // Both readers require the PAIR; `mock_uid` alone reads as signed in and then 401s.
  if (!cookies.some((c) => c.name === "mock_uid") || !cookies.some((c) => c.name === "mock_boot")) {
    throw new CannotRun(`persona sign-in as "${as}" did not set the mock_uid + mock_boot pair`);
  }
  // The cookie is a hint the guard re-validates against role_memberships —
  // it selects a role the persona really holds, it cannot grant one.
  if (ROLE_HINT[as]) cookies.push({ name: "active_role", value: ROLE_HINT[as], url: BASE });
  const session = { cookies, cookie: cookies.map((c) => `${c.name}=${c.value}`).join("; "), userId: json?.data?.userId ?? null };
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
  return { status: res.status, json };
}

/* ── the flag, through the real admin API ──────────────────────────────── */
const flags = flagSwitch(BASE, async (persona) => (await signIn(persona)).cookie, REASON);
let flagTouched = false;
/** The row as it stood before the probe touched it — what `restore()` must get back to. */
let flagBefore = null;

async function patchFlag(body) {
  const r = await api("PATCH", "/api/admin/flags", ADMIN, { ...body, reason: REASON });
  if (r.json?.ok !== true) throw new CannotRun(`admin flag PATCH ${JSON.stringify(body)} answered ${r.status} ${JSON.stringify(r.json?.error ?? r.json).slice(0, 200)}`);
}

async function storedFlag() {
  const r = await api("GET", "/api/admin/flags", ADMIN);
  const rows = r.json?.data?.flags;
  if (!Array.isArray(rows)) throw new CannotRun(`GET /api/admin/flags answered ${r.status} — is the admin persona a platform admin?`);
  const row = rows.find((f) => f.key === FLAG);
  if (!row) throw new CannotRun(`flag ${FLAG} does not exist on this server — has migration 232 / the mock seed loaded?`);
  return row;
}

async function resolvedFor(persona) {
  const r = await api("GET", "/api/config", persona);
  return r.json?.data?.flags?.[FLAG];
}

/** Poll until each persona resolves the flag as expected, then outwait every cache. */
async function settle(expected) {
  const started = Date.now();
  let last = {};
  while (Date.now() - started < 45_000) {
    const entries = await Promise.all(Object.keys(expected).map(async (p) => [p, await resolvedFor(p === "anonymous" ? null : p)]));
    last = Object.fromEntries(entries);
    if (Object.entries(expected).every(([p, v]) => last[p] === v)) {
      await sleep(CACHE_MS);
      return last;
    }
    await sleep(700);
  }
  throw new CannotRun(`${FLAG} never resolved as expected — wanted ${JSON.stringify(expected)}, got ${JSON.stringify(last)}. A per-user override or a parent flag may be pinning it.`);
}

/* ── the browser ───────────────────────────────────────────────────────── */
let chromium;
let browser;
let cardPage;
const contexts = new Map();

async function context(persona, width) {
  const key = `${persona ?? "anon"}@${width}`;
  if (contexts.has(key)) return contexts.get(key);
  const ctx = await browser.newContext({
    viewport: { width, height: width < 640 ? 844 : 900 },
    deviceScaleFactor: 1,
    isMobile: width < 640,
    hasTouch: width < 640,
    // globals.css sets `scroll-behavior: smooth` on <html> and drops it under
    // reduced motion. Without this a scroll-to-bottom is still gliding when
    // the bar is measured, and covered content reads as a pass or fail at
    // random.
    reducedMotion: "reduce",
  });
  if (persona) await ctx.addCookies((await signIn(persona)).cookies);
  contexts.set(key, ctx);
  return ctx;
}

async function openPage(persona, width, path) {
  const ctx = await context(persona, width);
  const page = await ctx.newPage();
  await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  await page.waitForLoadState("load", { timeout: 60_000 }).catch(() => {});
  await page.waitForSelector("#main-content", { timeout: 90_000 });
  // Give React a beat to hydrate, so the focus listeners are attached.
  await page.waitForTimeout(900);
  return page;
}

/** What the page says about the bar right now. */
async function barState(page) {
  return page.evaluate(([navSel, spacerSel]) => {
    const nav = document.querySelector(navSel);
    const spacer = document.querySelector(spacerSel);
    const shown = (el) => {
      if (!el) return false;
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return s.display !== "none" && s.visibility !== "hidden" && r.width > 0 && r.height > 0;
    };
    const links = nav
      ? [...nav.querySelectorAll("a")].map((a) => ({
          href: a.getAttribute("href"),
          label: (a.textContent ?? "").trim(),
          current: a.getAttribute("aria-current"),
          height: Math.round(a.getBoundingClientRect().height),
        }))
      : [];
    return {
      inDom: Boolean(nav),
      spacerInDom: Boolean(spacer),
      visible: shown(nav),
      spacerVisible: shown(spacer),
      hiddenAttr: nav ? nav.hidden : null,
      label: nav?.getAttribute("aria-label") ?? null,
      navHeight: nav ? Math.round(nav.getBoundingClientRect().height) : 0,
      spacerHeight: spacer ? Math.round(spacer.getBoundingClientRect().height) : 0,
      links,
    };
  }, [NAV, SPACER]);
}

async function shot(page) {
  return page.screenshot({ fullPage: false, animations: "disabled" });
}

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

async function writeCard({ n, slug, id, title, pass, details, imgs }) {
  const verdict = pass ? "pass" : "fail";
  const file = join(OUT, `${String(n).padStart(2, "0")}-${slug}--${verdict}.png`);
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    body{font:14px/1.45 system-ui,Segoe UI,Arial,sans-serif;margin:0;padding:20px;background:#f6f7f9;color:#111;width:1320px}
    header{border-radius:12px;padding:14px 18px;margin-bottom:14px;color:#fff}
    header.pass{background:#137333}header.fail{background:#b3261e}
    header h1{margin:0;font-size:20px}header p{margin:4px 0 0;opacity:.9}
    ul.d{margin:0 0 14px;padding-left:18px}ul.d li{margin:2px 0;white-space:pre-wrap;word-break:break-word}
    .shots{display:flex;gap:16px;align-items:flex-start;flex-wrap:wrap}
    figure{margin:0;background:#fff;border:1px solid #ddd;border-radius:10px;padding:8px}
    figcaption{font-size:12px;color:#555;margin-bottom:6px}
    figure img{display:block}
  </style></head><body>
    <header class="${verdict}"><h1>${esc(id)} · ${esc(title)} — ${verdict.toUpperCase()}</h1><p>${esc(BASE)} · run ${esc(RUN)} · ${esc(new Date().toISOString())}</p></header>
    ${details.length ? `<ul class="d">${details.map((d) => `<li>${esc(d)}</li>`).join("")}</ul>` : ""}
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
 * Run one case. `body` returns { pass, details, imgs } and may throw — a
 * throw is a FAIL with the error as the detail, never a crash of the whole
 * probe (a CannotRun still stops everything).
 */
async function runCase(n, id, slug, title, body) {
  let outcome;
  try {
    outcome = await body();
  } catch (e) {
    if (e instanceof CannotRun) throw e;
    outcome = { pass: false, details: [`threw: ${e?.stack ?? e}`.slice(0, 900)], imgs: [] };
  }
  const details = outcome.details ?? [];
  results.push({ id, title, pass: outcome.pass });
  console.log(`  ${outcome.pass ? "PASS" : "FAIL"}  ${id.padEnd(4)} ${title}${outcome.pass || details.length === 0 ? "" : `\n              ${details.join("\n              ")}`}`);
  await writeCard({ n, slug, id, title, pass: outcome.pass, details, imgs: outcome.imgs ?? [] });
}

const img = (label, buf, width) => ({ label, buf, width: width < 640 ? 390 : 860 });
const describeBar = (s) =>
  `in DOM ${s.inDom} · visible ${s.visible} · spacer in DOM ${s.spacerInDom} (visible ${s.spacerVisible}, ${s.spacerHeight}px) · bar ${s.navHeight}px`;

/** A persona at a width must get NO bar and NO spacer — not even a hidden one. */
async function absentCase(persona, width, path = "/") {
  const page = await openPage(persona, width, path);
  try {
    const s = await barState(page);
    const buf = await shot(page);
    const pass = !s.inDom && !s.spacerInDom;
    return { pass, details: [`${persona ?? "signed out"} @ ${width}px on ${path}: ${describeBar(s)}`], imgs: [img(`${width}px · ${persona ?? "signed out"} · ${path}`, buf, width)] };
  } finally {
    await page.close();
  }
}

/* ═══════════════════════════════════════════════════════════════════════ */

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
    throw new CannotRun(`${BASE} runs the ${health?.driver ?? "unknown"} driver — this probe toggles a flag; run it on dev:pglite or the mock driver`);
  }
  console.log(`\n  probe:mobile-bottom-nav · ${BASE} · driver=${health.driver} · learner=${LEARNER} · partner=${PARTNER} · run ${RUN}\n`);

  try {
    ({ chromium } = await import("@playwright/test"));
  } catch (e) {
    throw new CannotRun(`@playwright/test is not installed (${e.message}) — npm run e2e:install`);
  }

  // ── the personas are who they claim to be, before anything is asserted ──
  for (const [persona, role] of [[LEARNER, "learner"], [PARTNER, "mentor"], [ADMIN, "admin"]]) {
    const me = await api("GET", "/api/me", persona);
    const active = me.json?.data?.activeRole ?? null;
    if (active !== role) {
      throw new CannotRun(`persona "${persona}" is acting as ${active ?? "nobody"} (HTTP ${me.status}), not ${role} — pass a different --learner/--partner`);
    }
  }
  const shipped = await storedFlag();
  flagBefore = shipped;
  console.log(`  ${FLAG} before: rollout=${shipped.rollout} learner=${shipped.learnerEnabled} mentor=${shipped.mentorEnabled} anonymous=${shipped.anonymousEnabled}\n`);

  mkdirSync(OUT, { recursive: true });
  for (const f of readdirSync(OUT)) if (/^\d\d-.*--(pass|fail)\.(png|html)$/.test(f)) rmSync(join(OUT, f));
  browser = await chromium.launch();
  cardPage = await (await browser.newContext({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 1 })).newPage();

  // ═══ PHASE 1 · the switch on with EVERY audience on ═════════════════════
  // The flag now resolves ON for partners, staff and signed-out visitors
  // too, so their missing bar can only be the layout's own role check.
  flagTouched = true;
  await flags.set(FLAG, true);
  const widest = await settle({ [LEARNER]: true, [PARTNER]: true, [ADMIN]: true, anonymous: true });

  await runCase(1, "A1", "learner-390-shows", "A signed-in learner sees the bar at 390px: four labelled links, Home current", async () => {
    const page = await openPage(LEARNER, 390, "/");
    try {
      const s = await barState(page);
      const buf = await shot(page);
      const hrefs = s.links.map((l) => l.href);
      const labels = s.links.map((l) => l.label);
      const current = s.links.filter((l) => l.current === "page").map((l) => l.href);
      const pass = s.visible && s.spacerVisible && s.label === "Quick links"
        && JSON.stringify(hrefs) === JSON.stringify(LINKS.map((l) => l.href))
        && JSON.stringify(labels) === JSON.stringify(LINKS.map((l) => l.label))
        && JSON.stringify(current) === JSON.stringify(["/"])
        && s.links.every((l) => l.height >= 44)
        && Math.abs(s.spacerHeight - s.navHeight) <= 1;
      return {
        pass,
        details: [
          describeBar(s),
          `links: ${s.links.map((l) => `${l.label} → ${l.href}${l.current ? " [current]" : ""} (${l.height}px)`).join(" · ")}`,
          `flag resolves: ${JSON.stringify(widest)}`,
        ],
        imgs: [img("390px · learner · /", buf, 390)],
      };
    } finally { await page.close(); }
  });

  await runCase(2, "A2", "learner-1280-absent", "At 1280px the learner gets no bar and no spacer (sm:hidden)", async () => {
    const page = await openPage(LEARNER, 1280, "/");
    try {
      const s = await barState(page);
      const buf = await shot(page);
      const pass = !s.visible && !s.spacerVisible && s.spacerHeight === 0;
      return { pass, details: [describeBar(s)], imgs: [img("1280px · learner · /", buf, 1280)] };
    } finally { await page.close(); }
  });

  await runCase(3, "B3", "partner-390-absent", "A partner never gets the bar at 390px, though the flag is on for them", async () => absentCase(PARTNER, 390));
  await runCase(4, "B4", "partner-1280-absent", "A partner never gets the bar at 1280px", async () => absentCase(PARTNER, 1280));
  await runCase(5, "B5", "anonymous-390-absent", "A signed-out visitor never gets the bar at 390px, though the flag is on for them", async () => absentCase(null, 390));
  await runCase(6, "B6", "anonymous-1280-absent", "A signed-out visitor never gets the bar at 1280px", async () => absentCase(null, 1280));
  await runCase(7, "B7", "admin-390-absent", "Staff never get the bar, though staff resolve the flag on", async () => absentCase(ADMIN, 390));

  await runCase(8, "C8", "current-section", "The current section's link, and only it, carries aria-current — `/` only on an exact match", async () => {
    const details = [];
    const imgs = [];
    let pass = true;
    for (const path of [...PAGES, "/settings/notifications"]) {
      const page = await openPage(LEARNER, 390, path);
      try {
        const s = await barState(page);
        const current = s.links.filter((l) => l.current === "page").map((l) => l.href);
        const landed = new URL(page.url()).pathname;
        const want = LINKS.map((l) => l.href).filter((href) => (href === "/" ? landed === "/" : landed === href || landed.startsWith(`${href}/`)));
        const ok = s.visible && JSON.stringify(current) === JSON.stringify(want);
        pass &&= ok;
        details.push(`${path} (landed ${landed}): current ${JSON.stringify(current)}, expected ${JSON.stringify(want)}${ok ? "" : "  ✗"}`);
        if (path === "/discover" || path === "/settings/notifications") imgs.push(img(`390px · learner · ${path}`, await shot(page), 390));
      } finally { await page.close(); }
    }
    return { pass, details, imgs };
  });

  await runCase(9, "C9", "tap-navigates", "Tapping a link in the bar goes there and moves the current marker", async () => {
    const page = await openPage(LEARNER, 390, "/");
    try {
      await page.locator(`${NAV} a[href="/discover"]`).tap({ timeout: 15_000 });
      await page.waitForURL((u) => new URL(u).pathname === "/discover", { timeout: 60_000 });
      await page.waitForFunction((sel) => document.querySelector(`${sel} a[href="/discover"]`)?.getAttribute("aria-current") === "page", NAV, { timeout: 20_000 }).catch(() => {});
      const s = await barState(page);
      const current = s.links.filter((l) => l.current === "page").map((l) => l.href);
      const pass = s.visible && JSON.stringify(current) === JSON.stringify(["/discover"]);
      return { pass, details: [`after the tap: ${page.url()}`, `current ${JSON.stringify(current)}`], imgs: [img("390px · learner · after tapping Discover", await shot(page), 390)] };
    } finally { await page.close(); }
  });

  await runCase(10, "D10", "content-not-covered", "Scrolled to the bottom, the last element of main and the footer end above the bar", async () => {
    const details = [];
    const imgs = [];
    let pass = true;
    for (const path of PAGES) {
      const page = await openPage(LEARNER, 390, path);
      try {
        // Twice: a late image or a lazily rendered section can grow the page
        // after the first jump. `instant`, never the stylesheet's smooth.
        for (let i = 0; i < 2; i++) {
          await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
          await page.waitForTimeout(400);
        }
        const m = await page.evaluate((navSel) => {
          const nav = document.querySelector(navSel);
          const main = document.getElementById("main-content");
          const last = main?.lastElementChild ?? null;
          const footer = document.querySelector("footer");
          const bottomOf = (el) => (el ? Math.round(el.getBoundingClientRect().bottom * 10) / 10 : null);
          return {
            navTop: nav ? Math.round(nav.getBoundingClientRect().top * 10) / 10 : null,
            lastBottom: bottomOf(last),
            lastTag: last ? `${last.tagName.toLowerCase()}${last.id ? `#${last.id}` : ""}` : null,
            footerBottom: bottomOf(footer),
            scrollY: Math.round(window.scrollY),
            scrollHeight: document.documentElement.scrollHeight,
            innerHeight: window.innerHeight,
          };
        }, NAV);
        // Measured at the very bottom or not at all: a page that did not
        // scroll all the way would make "above the bar" mean nothing.
        const atBottom = m.scrollY >= m.scrollHeight - m.innerHeight - 1;
        const ok = atBottom && m.navTop !== null && m.lastBottom !== null
          && m.lastBottom <= m.navTop + 0.5
          && (m.footerBottom === null || m.footerBottom <= m.navTop + 0.5);
        pass &&= ok;
        details.push(`${path}: bar top ${m.navTop} · last of main (${m.lastTag}) ends ${m.lastBottom} · footer ends ${m.footerBottom} · scrollY ${m.scrollY}/${m.scrollHeight - m.innerHeight}${ok ? "" : atBottom ? "  ✗ COVERED" : "  ✗ NOT AT THE BOTTOM"}`);
        imgs.push(img(`390px · learner · ${path} · scrolled to the bottom`, await shot(page), 390));
      } finally { await page.close(); }
    }
    return { pass, details, imgs };
  });

  await runCase(11, "D11", "hides-while-typing", "The bar hides while the search field has focus, and comes back after", async () => {
    const page = await openPage(LEARNER, 390, "/search");
    try {
      const before = await barState(page);
      const field = page.locator("#q");
      if ((await field.count()) === 0) return { pass: false, details: ["no #q search field on /search"] };
      await field.focus();
      const hid = await page.waitForFunction((sel) => document.querySelector(sel)?.hidden === true, NAV, { timeout: 10_000 }).then(() => true, () => false);
      const typing = await barState(page);
      const typingShot = await shot(page);
      await field.blur();
      const back = await page.waitForFunction((sel) => document.querySelector(sel)?.hidden === false, NAV, { timeout: 10_000 }).then(() => true, () => false);
      const after = await barState(page);
      const afterShot = await shot(page);

      // A checkbox taking focus is not typing: the bar must stay.
      let checkbox = "no checkbox on the page — not checked";
      let checkboxOk = true;
      const box = page.locator('input[type="checkbox"]').first();
      if ((await box.count()) > 0) {
        await box.focus();
        await page.waitForTimeout(300);
        const s = await barState(page);
        checkboxOk = s.visible;
        checkbox = `checkbox focused: bar visible ${s.visible}`;
        await box.blur();
      }
      const pass = before.visible && hid && !typing.visible && back && after.visible
        && typing.spacerHeight === before.spacerHeight && checkboxOk;
      return {
        pass,
        details: [
          `before: ${describeBar(before)}`,
          `search field focused: hidden ${hid} · ${describeBar(typing)}`,
          `after blur: shown again ${back} · ${describeBar(after)}`,
          `spacer unchanged while typing (no layout shift): ${typing.spacerHeight === before.spacerHeight}`,
          checkbox,
        ],
        imgs: [img("390px · learner · /search · field focused", typingShot, 390), img("390px · learner · /search · after blur", afterShot, 390)],
      };
    } finally { await page.close(); }
  });

  // ═══ PHASE 2 · as shipped, switched on ══════════════════════════════════
  // Rollout stays 'all'; the audiences go to what migration 232 ships —
  // learner FOLLOWS the master (null), partner and signed-out explicitly
  // off. This is what an admin flipping the one switch actually produces.
  // Narrowed first, so nothing is briefly wider than it was.
  await patchFlag({ key: FLAG, audience: "mentor", enabled: false });
  await patchFlag({ key: FLAG, audience: "anonymous", enabled: false });
  await patchFlag({ key: FLAG, audience: "learner", enabled: null });
  const asShipped = await settle({ [LEARNER]: true, [PARTNER]: false, anonymous: false });

  await runCase(12, "E12", "as-shipped-learners-only", "As shipped and switched on, it reaches learners and only learners", async () => {
    const learner = await openPage(LEARNER, 390, "/");
    const partner = await openPage(PARTNER, 390, "/");
    const visitor = await openPage(null, 390, "/");
    try {
      const [l, p, v] = await Promise.all([barState(learner), barState(partner), barState(visitor)]);
      const pass = l.visible && !p.inDom && !v.inDom
        && asShipped[LEARNER] === true && asShipped[PARTNER] === false && asShipped.anonymous === false;
      return {
        pass,
        details: [
          "audiences as migration 232 ships them: learner=null (follows the master) mentor=false anonymous=false",
          `stored before the probe: rollout=${shipped.rollout} learner=${shipped.learnerEnabled} mentor=${shipped.mentorEnabled} anonymous=${shipped.anonymousEnabled}`,
          `flag resolves: ${JSON.stringify(asShipped)}`,
          `learner: ${describeBar(l)}`, `partner: ${describeBar(p)}`, `signed out: ${describeBar(v)}`,
        ],
        imgs: [
          img("390px · learner", await shot(learner), 390),
          img("390px · partner", await shot(partner), 390),
          img("390px · signed out", await shot(visitor), 390),
        ],
      };
    } finally {
      await Promise.all([learner.close(), partner.close(), visitor.close()]);
    }
  });

  // ═══ PHASE 3 · the switch off ═══════════════════════════════════════════
  await patchFlag({ key: FLAG, rollout: "none" });
  await settle({ [LEARNER]: false, [PARTNER]: false, anonymous: false });

  await runCase(13, "F13", "flag-off-nothing", "With the switch off a learner gets no bar and no spacer", async () => {
    const details = [];
    const imgs = [];
    let pass = true;
    for (const width of [390, 1280]) {
      const page = await openPage(LEARNER, width, "/");
      try {
        const s = await barState(page);
        const ok = !s.inDom && !s.spacerInDom;
        pass &&= ok;
        details.push(`${width}px: ${describeBar(s)}`);
        imgs.push(img(`${width}px · learner · switch off`, await shot(page), width));
      } finally { await page.close(); }
    }
    return { pass, details, imgs };
  });
}

let restoring = false;
async function restore() {
  if (restoring) return;
  restoring = true;
  if (flagTouched) {
    try {
      const keys = await flags.restore();
      const now = await storedFlag();
      const shape = (f) => `rollout=${f.rollout} learner=${f.learnerEnabled} mentor=${f.mentorEnabled} anonymous=${f.anonymousEnabled}`;
      console.log(`  restored ${keys.join(", ") || "(nothing to restore)"} → ${shape(now)}`);
      // `flagSwitch.restore()` swallows a failed PATCH, so read the row back
      // and compare rather than trusting it.
      if (flagBefore && shape(now) !== shape(flagBefore)) {
        console.error(`  ✗ ${FLAG} IS NOT BACK AS IT WAS (${shape(flagBefore)}) — put it back by hand in /admin/flags`);
        process.exitCode = 2;
      }
    } catch (e) {
      console.error(`  ✗ COULD NOT RESTORE ${FLAG}: ${e.message} — put it back by hand in /admin/flags`);
      process.exitCode = 2;
    }
  }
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

const failed = results.filter((r) => !r.pass).length;
const passed = results.length - failed;
if (blocked) {
  console.log(`\n  BLOCKED — ${blocked}\n  ${passed} passed, ${failed} failed before it stopped. Evidence: ${OUT}\n`);
  process.exit(2);
}
console.log(`\n  ${passed} passed, ${failed} failed · evidence in ${OUT}\n`);
process.exit(process.exitCode === 2 ? 2 : failed === 0 ? 0 : 1);
