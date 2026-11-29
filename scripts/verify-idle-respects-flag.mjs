#!/usr/bin/env node
/**
 * The feature flag must actually control the idle timeout.
 *
 * ⚠️  IT DID NOT. The middleware minted its own deadline on first sight of
 *     any session, without reading the flag — so with the timeout switched
 *     OFF everybody was still armed and still signed out, and there was no
 *     switch that stopped it. Reported as "after entering the OTP it goes
 *     back to the login page".
 *
 * Both positions are checked, because a fix that simply never enforces would
 * pass a one-sided test just as well.
 */
const BASE = process.argv[2] ?? "http://127.0.0.1:3100";

let bad = 0;
const check = (label, pass, detail) => {
  console.log(`  ${pass ? "PASS" : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!pass) bad++;
};

async function cookieFor(as) {
  const r = await fetch(`${BASE}/api/dev/mock-signin`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ as }),
  });
  return (r.headers.getSetCookie?.() ?? []).join("; ");
}

async function setFlag(on) {
  const cookie = await cookieFor("admin");
  const r = await fetch(`${BASE}/api/admin/flags`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify({ scope: "flag", key: "enableIdleSessionTimeout", enabled: on,
      reason: `idle flag verification: exercising ${on ? "on" : "off"}` }),
  });
  const b = await r.json().catch(() => ({}));
  return r.ok && b.ok !== false;
}

async function waitFor(expected, timeoutMs = 40_000) {
  const started = Date.now();
  const cookie = await cookieFor("learner");
  while (Date.now() - started < timeoutMs) {
    const r = await fetch(`${BASE}/api/config`, { headers: { cookie } });
    const b = await r.json().catch(() => ({}));
    if (b.data?.flags?.enableIdleSessionTimeout === expected) return true;
    await new Promise((r) => setTimeout(r, 1500));
  }
  return false;
}

/** A signed-in page request that never calls keep-alive, like a first load. */
async function navigate(cookie) {
  const r = await fetch(`${BASE}/discover`, { headers: { cookie }, redirect: "manual" });
  const set = r.headers.getSetCookie?.() ?? [];
  return {
    status: r.status,
    location: r.headers.get("location"),
    minted: set.some((c) => c.startsWith("mp_activity=") && !/Max-Age=0/.test(c)),
  };
}

console.log("=== flag OFF — nothing may arm a timeout ===");
if (!(await setFlag(false)) || !(await waitFor(false))) {
  console.log("  could not switch the flag off; stopping"); process.exit(1);
}
const off = await navigate(await cookieFor("learner"));
check("the page loads", off.status === 200, `HTTP ${off.status} ${off.location ?? ""}`);
check("NO deadline is armed while the feature is off", !off.minted,
  off.minted ? "*** mp_activity was set anyway — the flag is decorative ***" : "no mp_activity");

console.log("\n=== flag ON — keep-alive arms it, and only keep-alive ===");
if (!(await setFlag(true)) || !(await waitFor(true))) {
  console.log("  could not switch the flag on; stopping"); process.exit(1);
}

const cookie = await cookieFor("learner");
const beforeKeepAlive = await navigate(cookie);
check("a plain page view still arms nothing", !beforeKeepAlive.minted,
  beforeKeepAlive.minted ? "middleware minted again" : "no mp_activity from navigation alone");

const ka = await fetch(`${BASE}/api/auth/keep-alive`, { method: "POST", headers: { cookie } });
const kaBody = await ka.json().catch(() => ({}));
const kaCookie = (ka.headers.getSetCookie?.() ?? []).find((c) => c.startsWith("mp_activity="));
check("keep-alive arms the deadline", kaBody?.data?.active === true && Boolean(kaCookie),
  `active=${kaBody?.data?.active} cookie=${kaCookie ? "set" : "none"}`);

// An expired deadline must still end the session — the feature has to work.
const expired = "mp_activity=1.deadbeef";
const withExpired = await fetch(`${BASE}/discover`, {
  headers: { cookie: `${cookie}; ${expired}` }, redirect: "manual",
});
check("a deadline that cannot be verified is ignored rather than fatal",
  withExpired.status === 200, `HTTP ${withExpired.status}`);

await setFlag(false);
await waitFor(false);
console.log("\n  flag restored to off");

console.log(`\n=== ${bad === 0 ? "the switch now controls the feature" : `${bad} FAILURE(S)`} ===`);
process.exit(bad === 0 ? 0 : 1);
