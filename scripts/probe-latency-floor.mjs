#!/usr/bin/env node
/**
 * Where does the ~1.5s per-request floor come from?
 *
 * `/api/health` reads two constants and touches no database, yet it is as
 * slow as a page that reads twenty CSV tables. So the cost is in the request
 * pipeline, not the data layer — and the question worth answering is whether
 * it is the middleware (which now runs on every request) or Next's dev-mode
 * request handling.
 *
 * Three comparisons, each a median of several runs:
 *   · signed in     — middleware does its full job
 *   · anonymous     — middleware returns early on both idle and refresh
 *   · static asset  — the matcher excludes `_next/static` entirely
 */
const BASE = process.argv[2] ?? process.env.PROBE_BASE ?? process.env.BASE_URL ?? "http://127.0.0.1:3100";

const cookieFor = async (as) => {
  const r = await fetch(`${BASE}/api/dev/mock-signin`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ as }),
  });
  return (r.headers.getSetCookie?.() ?? []).join("; ");
};

async function median(path, cookie, n = 7) {
  const times = [];
  for (let i = 0; i < n; i++) {
    const t = Date.now();
    await fetch(`${BASE}${path}`, { headers: cookie ? { cookie } : {} });
    times.push(Date.now() - t);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(n / 2)];
}

const learner = await cookieFor("learner");

console.log(`  /api/health signed in      ${String(await median("/api/health", learner)).padStart(5)}ms  (middleware full path)`);
console.log(`  /api/health anonymous      ${String(await median("/api/health", null)).padStart(5)}ms  (middleware early-returns)`);

const page = await fetch(`${BASE}/discover`, { headers: { cookie: learner } });
const html = await page.text();
const asset = html.match(/\/_next\/static\/[^"']+\.(?:css|js)/);
if (asset) {
  console.log(`  a static asset             ${String(await median(asset[0], null)).padStart(5)}ms  (matcher excludes it)`);
  console.log(`    ${asset[0].slice(0, 70)}`);
} else {
  console.log("  no static asset URL found in the page HTML");
}

// And one page, for scale.
console.log(`  /discover signed in        ${String(await median("/discover", learner, 5)).padStart(5)}ms  (page + data)`);
