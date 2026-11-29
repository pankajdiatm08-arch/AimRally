#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  MEMORY SOAK — DOES ANYTHING GROW THAT SHOULD NOT?
 * ═══════════════════════════════════════════════════════════════════════
 *  Two measurements, each with an evidence card (scripts/lib/evidence-card).
 *
 *  SERVER. The process that owns the port is sampled (working set) while
 *  hundreds of requests go through the routes people use most, signed out
 *  and signed in. The first pass is warm-up (caches, lazily-compiled code);
 *  after it, the working set must PLATEAU: growth over the measured passes
 *  must stay under SERVER_LIMIT_MB and must not rise on every sample. Run it
 *  against a PRODUCTION build (`next start`) — a dev server compiles routes
 *  on demand and grows by design, which measures Turbopack, not the app.
 *
 *  BROWSER. One tab navigates between the main pages through the app's own
 *  links (client-side transitions, the path where listeners, timers and
 *  subscriptions leak) many times. Before each sample, CDP forces garbage
 *  collection; then the JS heap and the DOM counters (documents, nodes, event
 *  listeners) are read. After warm-up the heap must stay under
 *  HEAP_LIMIT_MB of growth and the listener count must not climb with every
 *  round.
 *
 *  Usage: node scripts/probe-memory-soak.mjs [baseUrl] [--rounds 6] [--persona learner]
 *  Exit 0 no growth · 1 growth found · 2 could not run.
 */
import { execFileSync } from "node:child_process";
import { createEvidence } from "./lib/evidence-card.mjs";
import { cookiesFor, cookieHeader, driverOf } from "./lib/session.mjs";

const args = process.argv.slice(2);
const BASE = (args.find((a) => a.startsWith("http")) ?? "http://127.0.0.1:3300").replace(/\/$/, "");
const argOf = (k, d) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1] : d);
const ROUNDS = Number(argOf("rounds", "6"));
const PERSONA = argOf("persona", "learner");
const SERVER_LIMIT_MB = 80;
const HEAP_LIMIT_MB = 12;
const PORT = Number(new URL(BASE).port || 80);

const driver = await driverOf(BASE);
if (driver === "unreachable") { console.error(`  ${BASE} is not answering /api/health`); process.exit(2); }

/** Working set (MB) of the process listening on PORT and its node children. */
function serverMb() {
  const ps = `$o=(Get-NetTCPConnection -State Listen -LocalPort ${PORT} -ErrorAction SilentlyContinue | Select-Object -First 1).OwningProcess; if($o){ [math]::Round((Get-Process -Id $o).WorkingSet64/1MB,1) } else { -1 }`;
  try { return Number(execFileSync("powershell.exe", ["-NoProfile", "-Command", ps], { encoding: "utf8" }).trim()); } catch { return -1; }
}

const ROUTES = ["/", "/discover", "/search?q=bpsc", "/search?q=sql", "/login",
  "/sessions/11111111-1111-4111-8111-000000000009", "/campaigns/22222222-2222-4222-8222-000000000002",
  "/mentors/00000000-0000-0000-0000-000000000002", "/api/config", "/api/health"];

const ev = await createEvidence({ outDir: "screenshots/new-features/memory-soak", base: BASE, cookiesFor: (p) => cookiesFor(BASE, p) });
console.log(`\n  memory soak — ${BASE} (driver ${driver}), ${ROUNDS} rounds\n`);

await ev.runCase(1, "M1", "server-working-set-plateaus", `Server memory plateaus over ${ROUNDS} rounds of ${ROUTES.length * 2} requests`, async () => {
  const learner = await cookieHeader(BASE, PERSONA);
  const samples = [];
  for (let round = 0; round <= ROUNDS; round++) {
    for (const cookie of ["", learner]) {
      for (const route of ROUTES) {
        await fetch(BASE + route, { headers: cookie ? { cookie } : {} }).then((r) => r.arrayBuffer()).catch(() => null);
      }
    }
    samples.push(serverMb());
  }
  if (samples.some((s) => s < 0)) return { pass: false, details: [`could not read the server process on port ${PORT}`] };
  const measured = samples.slice(1); // round 0 is warm-up
  const growth = measured[measured.length - 1] - measured[0];
  const risingEveryTime = measured.slice(1).every((v, i) => v > measured[i]);
  const pass = growth < SERVER_LIMIT_MB && !risingEveryTime;
  return {
    pass,
    details: [`working set by round (MB): ${samples.join(" → ")}`, `growth after warm-up: ${growth.toFixed(1)} MB (limit ${SERVER_LIMIT_MB})`, `rose on every sample: ${risingEveryTime}`,
      `${(ROUNDS + 1) * ROUTES.length * 2} requests, signed out and as ${PERSONA}`],
    imgs: await ev.shots(null, "/", { target: "main" }),
  };
});

await ev.runCase(2, "M2", "browser-heap-and-listeners-plateau", `Browser heap and listeners plateau over ${ROUNDS * 5} in-app navigations`, async () => {
  const ctx = await ev.browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.addCookies(await cookiesFor(BASE, PERSONA));
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("HeapProfiler.enable").catch(() => {});
  await page.goto(`${BASE}/discover`, { waitUntil: "domcontentloaded", timeout: 180_000 });
  await page.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => {});
  const NAV = ["/discover", "/search", "/progress", "/notifications", "/"];
  const sample = async () => {
    await cdp.send("HeapProfiler.collectGarbage").catch(() => {});
    await page.waitForTimeout(400);
    const heap = await cdp.send("Runtime.getHeapUsage").catch(() => ({ usedSize: 0 }));
    const dom = await cdp.send("Memory.getDOMCounters").catch(() => ({ documents: 0, nodes: 0, jsEventListeners: 0 }));
    return { heapMb: +(heap.usedSize / 1048576).toFixed(1), nodes: dom.nodes, listeners: dom.jsEventListeners, documents: dom.documents };
  };
  const rows = [];
  for (let round = 0; round <= ROUNDS; round++) {
    for (const path of NAV) {
      // Through the app's own client-side navigation, where leaks live.
      const link = page.locator(`header a[href="${path}"], nav a[href="${path}"]`).first();
      if (await link.count()) await link.click().catch(() => page.goto(BASE + path));
      else await page.evaluate((p) => window.history.pushState({}, "", p), path).then(() => page.goto(BASE + path));
      await page.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => {});
    }
    rows.push(await sample());
  }
  const measured = rows.slice(1);
  const heapGrowth = measured[measured.length - 1].heapMb - measured[0].heapMb;
  const listenersRising = measured.slice(1).every((r, i) => r.listeners > measured[i].listeners);
  const docsLeak = measured[measured.length - 1].documents > measured[0].documents + 2;
  const pass = heapGrowth < HEAP_LIMIT_MB && !listenersRising && !docsLeak;
  const shot = await page.screenshot({ fullPage: false });
  await ctx.close();
  return {
    pass,
    details: [
      `heap by round (MB, after GC): ${rows.map((r) => r.heapMb).join(" → ")}`,
      `event listeners: ${rows.map((r) => r.listeners).join(" → ")}`,
      `DOM nodes: ${rows.map((r) => r.nodes).join(" → ")} · documents: ${rows.map((r) => r.documents).join(" → ")}`,
      `heap growth after warm-up ${heapGrowth.toFixed(1)} MB (limit ${HEAP_LIMIT_MB}) · listeners rising every round: ${listenersRising} · detached documents growing: ${docsLeak}`,
    ],
    imgs: [{ label: `1280px · ${PERSONA} · after ${ROUNDS * NAV.length + NAV.length} navigations`, buf: shot, width: 860 }],
  };
});

const { passed, failed } = await ev.close();
console.log(`\n  ${passed} passed, ${failed} failed — cards in screenshots/new-features/memory-soak\n`);
process.exit(failed ? 1 : 0);
