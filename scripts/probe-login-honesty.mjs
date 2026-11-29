#!/usr/bin/env node
/**
 * Does /login stop advertising phone sign-in when the flag is off?
 *
 * That is the whole claim of the fix. Mock mode used to force the option on
 * regardless, so the page linked to `/login/phone` while that page and its
 * API both refused — a door advertised and then locked.
 *
 * Turns the flag off, checks the link is gone, and puts it back.
 */
const BASE = process.argv[2] ?? process.env.PROBE_BASE ?? process.env.BASE_URL ?? "http://127.0.0.1:3100";

async function adminCookie() {
  const s = await fetch(`${BASE}/api/dev/mock-signin`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ as: "admin" }),
  });
  return (s.headers.getSetCookie?.() ?? []).join("; ");
}

async function setFlag(on) {
  const cookie = await adminCookie();
  const res = await fetch(`${BASE}/api/admin/flags`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify({
      scope: "flag", key: "enablePhoneOtpLogin", enabled: on,
      reason: "proving /login only offers sign-in methods that actually work",
    }),
  });
  const b = await res.json().catch(() => ({}));
  return res.ok && b.ok !== false;
}

async function look() {
  await new Promise((r) => setTimeout(r, 32_000)); // outlive the flag cache
  const cfg = await (await fetch(`${BASE}/api/config`)).json();
  const html = await (await fetch(`${BASE}/login`)).text();
  return {
    flag: cfg.data?.flags?.enablePhoneOtpLogin,
    linked: html.includes("/login/phone"),
  };
}

console.log("turning enablePhoneOtpLogin OFF…");
await setFlag(false);
const off = await look();
console.log(`  flag=${off.flag}  /login links to phone: ${off.linked}`);
console.log(off.linked
  ? "  FAIL — still advertising a method the destination refuses"
  : "  PASS — the option is absent, so no dead end is offered");

console.log("\nturning it back ON…");
await setFlag(true);
const on = await look();
console.log(`  flag=${on.flag}  /login links to phone: ${on.linked}`);
console.log(on.linked
  ? "  PASS — offered again when it works"
  : "  FAIL — flag on but the option is missing");

console.log(
  !off.linked && on.linked
    ? "\nVERDICT: /login now tracks the flag in both directions."
    : "\nVERDICT: the link does not follow the flag.",
);
