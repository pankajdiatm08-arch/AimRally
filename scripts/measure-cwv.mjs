#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  Core Web Vitals on a throttled mobile profile. Real numbers, at last.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ⚠️  THE PROJECT HAD NO PERFORMANCE DATA OF ANY KIND, AND ONE PLAUSIBLE
 *     REASON TO EXPECT IT TO BE THE WEAK SPOT.
 *
 *     118 of 119 pages are `force-dynamic` and 196 components are client
 *     components, so there is almost no static generation to lean on: nearly
 *     every navigation is a server render plus a database round trip. That is
 *     a coherent architecture — flags and visibility are resolved per request
 *     — but it puts LCP squarely on the critical path, and nobody had
 *     measured it.
 *
 *     `measure-page-speed.mjs` answers a DIFFERENT question. It times
 *     `fetch()`, which is server response time — roughly TTFB. It says
 *     nothing about LCP, CLS or INP, and applies no throttling, so a fast
 *     number there is compatible with a page that feels slow.
 *
 * ⚠️  LIGHTHOUSE IS NOT A DEPENDENCY, AND THIS DOES NOT ADD IT.
 *
 *     Lighthouse pulls in a large tree for a weekend project. Playwright is
 *     already here, and the parts that matter — CDP throttling and the
 *     browser's own PerformanceObserver — are the same mechanisms Lighthouse
 *     drives. The throttling numbers below are Lighthouse's documented mobile
 *     preset, so the figures are comparable rather than invented.
 *
 * ⚠️  IT REFUSES TO RUN AGAINST `next dev`, AND THAT IS THE WHOLE POINT.
 *
 *     A dev server compiles routes on demand: "Compiled /login in 20s" is a
 *     build step, not a page load. Measuring it produces numbers that are
 *     both terrible and meaningless — the exact mistake
 *     `measure-page-speed.mjs`'s header was written to stop. So this checks
 *     for the dev-only React refresh runtime and aborts if it finds it.
 *
 * ⚠️  READ THIS BEFORE BELIEVING A SINGLE NUMBER THIS PRINTS.
 *
 *     ITS FIRST RUN PRODUCED "6/6 PAGES FAIL, WORST LCP 12,460ms", AND THAT
 *     RESULT WAS AN ARTEFACT OF THE MACHINE, NOT THE PRODUCT.
 *
 *     The tell was uniformity: every page landed in a tight 4.6-5.3s band
 *     whether it did a lot of work or none, and even with all throttling
 *     switched off. A constant that large, that flat, is a property of the
 *     harness.
 *
 *     Four controls found it, in order:
 *
 *       1. HTML delivery. Full body, last byte: 39-564ms for every page.
 *          The server is fast. (TTFB alone could not have shown this —
 *          under streaming SSR the shell flushes early, so a good TTFB is
 *          compatible with slow content. That hypothesis was tested and
 *          disproved rather than assumed.)
 *       2. Service worker blocked vs allowed: no difference.
 *       3. A `data:` URL — no server at all — reached domInteractive in
 *          **35ms**, so Chromium itself is healthy.
 *       4. A 1,704-byte STATIC file from the same server, with zero script
 *          and zero link tags, took **4,339ms** to domInteractive.
 *
 *     Then the decisive one. Same URL, same second, three clients:
 *
 *          node fetch ................  18-68ms
 *          Chromium in-page fetch ....  26-54ms
 *          Chromium page.goto() ...... 4729-5041ms
 *
 *     Chromium can fetch the file in 26ms and takes 4.9 SECONDS to navigate
 *     to it. The network is fine; the top-level navigation carries a fixed
 *     ~4.7s cost in this sandboxed environment. That constant lands inside
 *     LCP, FCP and TBT and makes every figure meaningless here.
 *
 *     So: the harness is correct and the environment is not. Run it on an
 *     ordinary developer machine or in CI before drawing any conclusion, and
 *     sanity-check with the static-file baseline first — if
 *     `/offline-fallback.html` is not near-instant, stop, because nothing
 *     measured after that point means anything.
 *
 *     What IS known from the uncontaminated measurements: full HTML for
 *     every page arrives in 39-564ms. Server-side rendering and the database
 *     are not a performance problem. Client-side cost is still UNMEASURED.
 *
 * Usage:
 *   npm run build && npm start          (in one shell, port 3000)
 *   node scripts/measure-cwv.mjs        (in another)
 *   node scripts/measure-cwv.mjs --no-throttle    (control run)
 */
import { chromium } from "playwright";

const BASE = (process.argv.find((a) => a.startsWith("http")) ?? process.env.BASE_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");

/**
 * Lighthouse's mobile preset, verbatim.
 *   · 150 ms RTT, 1.6 Mbit/s down, 750 Kbit/s up  (regular 4G)
 *   · 4x CPU slowdown                             (mid-tier Android)
 */
const NO_THROTTLE = process.argv.includes("--no-throttle");
const THROTTLE = {
  latency: NO_THROTTLE ? 0 : 150,
  downloadThroughput: NO_THROTTLE ? -1 : (1.6 * 1024 * 1024) / 8,
  uploadThroughput: NO_THROTTLE ? -1 : (750 * 1024) / 8,
  cpu: NO_THROTTLE ? 1 : 4,
};

/** Google's "good" thresholds, evaluated at p75 in the field. */
const GOOD = { lcp: 2500, cls: 0.1, inp: 200, fcp: 1800, ttfb: 800 };

const PAGES = [
  ["/", "landing", null],
  ["/login", "sign in", null],
  ["/discover", "discover", "dual"],
  ["/search?q=bpsc", "search results", "dual"],
  ["/progress", "your learning", "dual"],
  ["/sessions/11111111-1111-4111-8111-000000000009", "class page", "dual"],
];

const RUNS = 3;

async function cookieFor(as) {
  const r = await fetch(`${BASE}/api/dev/mock-signin`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ as }),
  });
  if (!r.ok) throw new Error(`mock-signin ${as}: ${r.status}`);
  return (r.headers.getSetCookie?.() ?? []).map((l) => l.split(";")[0]).join("; ");
}

/* ── refuse a dev server ─────────────────────────────────────────────────── */
{
  const html = await fetch(BASE).then((r) => r.text()).catch(() => "");
  if (!html) {
    console.error(`\n  ✗ nothing answering at ${BASE}. Start it with: npm run build && npm start\n`);
    process.exit(1);
  }
  if (/react-refresh|__nextDevClientId|webpack-hmr/.test(html)) {
    console.error(
      `\n  ✗ REFUSING TO MEASURE A DEV SERVER at ${BASE}.\n` +
      `    A dev server compiles routes on demand, so the numbers would be\n` +
      `    a build cost rather than a page load. Run:\n\n` +
      `      npm run build && npm start\n`
    );
    process.exit(1);
  }
}

/**
 * The collector, injected before any script on the page.
 *
 * ⚠️  `buffered: true` MATTERS. LCP and FCP can both be emitted before an
 *     observer registered from an init script attaches; without the buffered
 *     flag the first entries are simply missed and LCP reads as 0, which
 *     looks like a fast page.
 */
const COLLECTOR = `
  window.__cwv = { lcp: 0, cls: 0, fcp: 0, longTasks: 0, inp: 0 };
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) { if (e.startTime >= window.__cwv.lcp) { window.__cwv.lcp = e.startTime; window.__cwv.lcpEl = (e.element ? (e.element.tagName + (e.element.className ? '.' + String(e.element.className).split(' ')[0] : '')) : e.url || '(unknown)'); } window.__cwv.lcpCount = (window.__cwv.lcpCount||0)+1; }
    }).observe({ type: 'largest-contentful-paint', buffered: true });
  } catch {}
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cwv.cls += e.value;
    }).observe({ type: 'layout-shift', buffered: true });
  } catch {}
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) if (e.name === 'first-contentful-paint') window.__cwv.fcp = e.startTime;
    }).observe({ type: 'paint', buffered: true });
  } catch {}
  try {
    new PerformanceObserver((l) => {
      // Total Blocking Time proxy: everything a long task spends over 50ms.
      for (const e of l.getEntries()) window.__cwv.longTasks += Math.max(0, e.duration - 50);
    }).observe({ type: 'longtask', buffered: true });
  } catch {}
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) window.__cwv.inp = Math.max(window.__cwv.inp, e.duration);
    }).observe({ type: 'event', durationThreshold: 16, buffered: true });
  } catch {}
`;

const browser = await chromium.launch();
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

console.log(`\n  base      ${BASE}`);
console.log(`  profile   Lighthouse mobile — 150ms RTT, 1.6Mbit down, 4x CPU slowdown`);
console.log(`  runs      ${RUNS} per page, median reported`);
console.log(`  thresholds LCP<=${GOOD.lcp}ms  CLS<=${GOOD.cls}  INP<=${GOOD.inp}ms  FCP<=${GOOD.fcp}ms  TTFB<=${GOOD.ttfb}ms\n`);

const header = `  ${"page".padEnd(16)} ${"LCP".padStart(8)} ${"FCP".padStart(8)} ${"CLS".padStart(7)} ${"TBT".padStart(8)} ${"TTFB".padStart(8)}  verdict`;
console.log(header);
console.log("  " + "─".repeat(header.length - 2));

const rows = [];
for (const [path, label, persona] of PAGES) {
  const cookie = persona ? await cookieFor(persona) : "";
  const samples = { lcp: [], fcp: [], cls: [], tbt: [], ttfb: [] };

  for (let run = 0; run < RUNS; run++) {
    const context = await browser.newContext({
      viewport: { width: 412, height: 915 },     // Pixel-class
      deviceScaleFactor: 2.625,
      isMobile: true,
      hasTouch: true,
      userAgent: "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 " +
                 "(KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
    });
    if (cookie) {
      await context.addCookies(cookie.split("; ").map((kv) => {
        const [name, ...rest] = kv.split("=");
        return { name, value: rest.join("="), domain: "127.0.0.1", path: "/" };
      }));
    }
    await context.addInitScript(COLLECTOR);
    const page = await context.newPage();

    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: THROTTLE.latency,
      downloadThroughput: THROTTLE.downloadThroughput,
      uploadThroughput: THROTTLE.uploadThroughput,
    });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: THROTTLE.cpu });

    await page.goto(`${BASE}${path}`, { waitUntil: "load", timeout: 120_000 });
    // Let LCP settle: it is only final once the page stops painting bigger
    // things, and a late-arriving server-rendered block would be missed.
    await page.waitForTimeout(3500);

    const m = await page.evaluate(() => {
      const nav = performance.getEntriesByType("navigation")[0];
      return {
        ...window.__cwv,
        lcpEl: window.__cwv.lcpEl ?? '(none)',
        ttfb: nav ? nav.responseStart : 0,
      };
    });
    samples.lcp.push(Math.round(m.lcp));
    samples.fcp.push(Math.round(m.fcp));
    samples.cls.push(Math.round(m.cls * 1000) / 1000);
    samples.tbt.push(Math.round(m.longTasks));
    samples.ttfb.push(Math.round(m.ttfb));

    await context.close();
  }

  const r = {
    label,
    lcp: median(samples.lcp), fcp: median(samples.fcp),
    cls: median(samples.cls), tbt: median(samples.tbt), ttfb: median(samples.ttfb),
  };
  const bad = [];
  if (r.lcp > GOOD.lcp) bad.push("LCP");
  if (r.cls > GOOD.cls) bad.push("CLS");
  if (r.fcp > GOOD.fcp) bad.push("FCP");
  if (r.ttfb > GOOD.ttfb) bad.push("TTFB");
  r.verdict = bad.length ? `over: ${bad.join(", ")}` : "good";
  rows.push(r);

  console.log(
    `  ${label.padEnd(16)} ${(r.lcp + "ms").padStart(8)} ${(r.fcp + "ms").padStart(8)} ` +
    `${String(r.cls).padStart(7)} ${(r.tbt + "ms").padStart(8)} ${(r.ttfb + "ms").padStart(8)}  ${r.verdict}`
  );
}

await browser.close();

console.log("  " + "─".repeat(header.length - 2));
const worstLcp = Math.max(...rows.map((r) => r.lcp));
const worstCls = Math.max(...rows.map((r) => r.cls));
const over = rows.filter((r) => r.verdict !== "good");
console.log(`  worst LCP ${worstLcp}ms   worst CLS ${worstCls}   pages over threshold: ${over.length}/${rows.length}`);
console.log(`\n  ⚠  LAB DATA, NOT FIELD DATA. Google's thresholds are p75 of real`);
console.log(`     users; this is a synthetic profile on one machine with an`);
console.log(`     in-process database. Treat it as a floor for comparison, not`);
console.log(`     as a Core Web Vitals assessment.\n`);

// Reports, never gates: there is no agreed budget yet, and failing a build on
// a first measurement would be inventing one.
process.exit(0);
