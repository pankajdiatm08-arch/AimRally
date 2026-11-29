#!/usr/bin/env node
/**
 * The idle timeout, on and off.
 *
 * ⚠️  PHASE 5 READ `active:false` AS A PASS. It is a pass — but only because
 *     `enableIdleSessionTimeout` is OFF, which is the right default for a
 *     new control and NOT evidence that the control works. "The flag is off"
 *     and "the feature is broken" produce the identical response body, so
 *     the only honest check is to switch it on and watch the answer change.
 */
const BASE = process.argv[2] ?? process.env.PROBE_BASE ?? process.env.BASE_URL ?? "http://127.0.0.1:3100";

async function cookieFor(as) {
  const r = await fetch(`${BASE}/api/dev/mock-signin`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ as }),
  });
  return (r.headers.getSetCookie?.() ?? []).join("; ");
}

async function api(as, method, path, body) {
  const cookie = as ? await cookieFor(as) : "";
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let j = null; try { j = await res.json(); } catch { /* */ }
  return { status: res.status, ok: j?.ok, code: j?.error?.code, data: j?.data,
           setCookie: res.headers.getSetCookie?.() ?? [] };
}

async function setFlag(on) {
  const cookie = await cookieFor("admin");
  const r = await fetch(`${BASE}/api/admin/flags`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify({ scope: "flag", key: "enableIdleSessionTimeout", enabled: on,
      reason: `idle timeout probe: exercising the control ${on ? "on" : "off"}` }),
  });
  const b = await r.json().catch(() => ({}));
  return r.ok && b.ok !== false;
}

/** Ask the app rather than sleeping a guessed cache interval. */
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

let bad = 0;
const check = (label, pass, detail) => {
  console.log(`  ${pass ? "PASS" : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!pass) bad++;
};

console.log("=== OFF (the shipped default) ===");
const off = await api("learner", "POST", "/api/auth/keep-alive");
check("no deadline is issued", off.data?.active === false && off.data?.expiresAt === null,
  JSON.stringify(off.data));
const offGet = await api("learner", "GET", "/api/auth/keep-alive");
check("the client is told the countdown is not running", offGet.data?.enabled === false,
  `enabled=${offGet.data?.enabled}`);

console.log("\n=== ON ===");
if (!(await setFlag(true))) { console.log("  could not set the flag; stopping"); process.exit(1); }
if (!(await waitFor(true))) { console.log("  flag never propagated; stopping"); process.exit(1); }

const on = await api("learner", "POST", "/api/auth/keep-alive");
check("a deadline IS issued", on.data?.active === true && Boolean(on.data?.expiresAt),
  JSON.stringify(on.data));

const minutes = on.data?.expiresAt
  ? Math.round((Date.parse(on.data.expiresAt) - Date.now()) / 60000) : null;
check("the deadline is idle + grace ahead, not in the past",
  minutes !== null && minutes > 0 && minutes <= (on.data.idleMinutes + on.data.graceMinutes + 1),
  `${minutes} minutes away (idle ${on.data?.idleMinutes} + grace ${on.data?.graceMinutes})`);

check("an activity cookie is actually set", on.setCookie.some((c) => /activity/i.test(c)),
  on.setCookie.map((c) => c.split("=")[0]).join(", ") || "none");

const onGet = await api("learner", "GET", "/api/auth/keep-alive");
check("the client is told the countdown IS running", onGet.data?.enabled === true,
  `enabled=${onGet.data?.enabled}`);

// The installed-app exemption: somebody's own phone must not log out at 20
// minutes. Asserted by the client, signed by us — see idle.ts.
const installed = await api("learner", "POST", "/api/auth/keep-alive", { installed: true });
check("the installed app is exempt", installed.data?.active === false && installed.data?.reason === "installed",
  JSON.stringify(installed.data));

const anon = await api(null, "POST", "/api/auth/keep-alive");
check("anonymous cannot mint a deadline", anon.status === 401, `${anon.status} ${anon.code ?? ""}`);

console.log("\n=== back OFF — a mid-countdown session must not be left to expire ===");
await setFlag(false);
await waitFor(false);
const reOff = await api("learner", "POST", "/api/auth/keep-alive");
check("no deadline once more", reOff.data?.active === false, JSON.stringify(reOff.data));
check("and the surviving cookie is cleared",
  reOff.setCookie.some((c) => /activity/i.test(c) && /Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(c)),
  reOff.setCookie.join(" | ").slice(0, 120) || "no Set-Cookie");

console.log(`\n=== ${bad === 0 ? "the control works in both positions" : `${bad} FAILURE(S)`} ===`);
process.exit(bad === 0 ? 0 : 1);
