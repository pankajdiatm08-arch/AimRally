#!/usr/bin/env node
/**
 * How slow is it REALLY?
 *
 * The reported slowness came from a `next dev` log, where almost every line
 * is Turbopack compiling a route for the first time — "Compiled /login in
 * 20s" is a build step, not a page load. Development numbers cannot answer
 * the question; only a production server can.
 *
 * Each page is measured twice: cold (first hit after boot) and warm.
 */
const BASE = process.argv[2] ?? "http://127.0.0.1:3200";

const PAGES = [
  ["/", "landing"],
  ["/discover", "discover"],
  ["/search", "search"],
  ["/login", "sign in"],
  ["/cohorts", "cohorts"],
  ["/progress", "your learning"],
  ["/manifest.webmanifest", "manifest"],
  ["/api/notifications?limit=20", "notifications API"],
];

async function cookieFor(as) {
  const r = await fetch(`${BASE}/api/dev/mock-signin`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ as }),
  });
  return (r.headers.getSetCookie?.() ?? []).join("; ");
}

const cookie = await cookieFor("dual");

async function time(path) {
  const started = performance.now();
  const res = await fetch(`${BASE}${path}`, { headers: { cookie }, redirect: "manual" });
  await res.arrayBuffer();
  return { ms: Math.round(performance.now() - started), status: res.status };
}

console.log(`${"page".padEnd(20)} ${"cold".padStart(8)} ${"warm".padStart(8)}   status`);
console.log("─".repeat(52));

const warmTimes = [];
for (const [path, label] of PAGES) {
  const cold = await time(path);
  let warm = cold;
  for (let i = 0; i < 3; i++) warm = await time(path);   // settle, keep the last
  warmTimes.push(warm.ms);
  console.log(`${label.padEnd(20)} ${(cold.ms + "ms").padStart(8)} ${(warm.ms + "ms").padStart(8)}   ${warm.status}`);
}

const sorted = [...warmTimes].sort((a, b) => a - b);
const median = sorted[Math.floor(sorted.length / 2)];
console.log("─".repeat(52));
console.log(`median warm response: ${median}ms   slowest: ${Math.max(...warmTimes)}ms`);
