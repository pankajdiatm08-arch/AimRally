#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WARM A FRESH DEV SERVER BEFORE ANY HARNESS TOUCHES IT
 * ═══════════════════════════════════════════════════════════════════════
 *  Turbopack compiles a route on its first request, and on this machine a
 *  first compile can take longer than a probe's own timeout. So a probe that
 *  flips a flag and polls `/api/config` for 30s can fail on a cold server
 *  while the flag did switch (`probe:credit-expiry`, 4 Oct 2026), and a
 *  screenshot taken mid-compile is blank. This requests the routes every
 *  harness leans on — as nobody, as a learner, a partner and an admin — and
 *  checks CONTENT, not status: a wedged server answers an empty 200 in 5ms.
 *
 *  Local drivers only (it signs in through /api/dev/mock-signin).
 *  Exit 0 warm · 1 something did not render · 2 server unreachable.
 *
 *  Usage: node scripts/warm-server.mjs http://127.0.0.1:3000
 */
const BASE = (process.argv[2] ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const PAID_SESSION = "11111111-1111-4111-8111-000000000009";
const POOL = "22222222-2222-4222-8222-000000000002";
const PARTNER = "00000000-0000-0000-0000-000000000002";

const health = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(240_000) }).then((r) => r.json()).catch(() => null);
if (!health?.ok) { console.error(`  ${BASE} is not answering /api/health`); process.exit(2); }
console.log(`\n  warming ${BASE} (driver ${health.data?.driver})\n`);

async function cookieFor(as) {
  const r = await fetch(`${BASE}/api/dev/mock-signin`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ as }),
    signal: AbortSignal.timeout(240_000),
  });
  // The PAIR — mock_uid AND mock_boot — or the next request is a 401.
  return (r.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
}

const PLAN = [
  [null, ["/", "/discover", "/search?q=sql", "/login", "/signup", `/sessions/${PAID_SESSION}`, `/campaigns/${POOL}`, `/mentors/${PARTNER}`, "/api/config"]],
  ["learner", ["/", "/discover", "/for-you", "/progress", "/notifications", "/settings/profile", "/orders", `/sessions/${PAID_SESSION}/checkout`, "/api/config", "/api/me"]],
  ["mentor", ["/mentor/demand", "/mentor/verify", "/api/config"]],
  ["admin", ["/admin", "/admin/flags", "/api/admin/flags", "/api/config"]],
];

let bad = 0;
for (const [as, paths] of PLAN) {
  const cookie = as ? await cookieFor(as).catch(() => "") : "";
  for (const path of paths) {
    const started = Date.now();
    try {
      const r = await fetch(BASE + path, { headers: cookie ? { cookie } : {}, signal: AbortSignal.timeout(300_000) });
      const body = await r.text();
      const type = r.headers.get("content-type") ?? "";
      // An API answers JSON; a page answers real HTML. Either way, not empty.
      const ok = r.status < 500 && body.length > (type.includes("json") ? 20 : 2_000);
      if (!ok) bad++;
      console.log(`  ${ok ? "ok  " : "BAD "} ${(as ?? "anon").padEnd(8)} ${String(r.status).padEnd(4)} ${String(body.length).padStart(7)}b ${String(Date.now() - started).padStart(6)}ms  ${path}`);
    } catch (e) {
      bad++;
      console.log(`  BAD  ${(as ?? "anon").padEnd(8)} ERR  ${path}  ${String(e.message ?? e).slice(0, 80)}`);
    }
  }
}
console.log(bad ? `\n  ${bad} route(s) did not render — do not start a harness yet\n` : "\n  warm\n");
process.exit(bad ? 1 : 0);
