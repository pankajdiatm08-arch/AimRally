#!/usr/bin/env node
/**
 * WHO CAN REFUND SOMEBODY ELSE'S ORDER?
 *
 * `POST /api/payments/refund` checks only that the caller is signed in, and
 * `requestRefund` takes an `orderId` with no owner check in application
 * code. If the database does not scope it either, any signed-in person could
 * refund any order — and a refund is a money mutation.
 *
 * ⚠️  RUN INSIDE A SNAPSHOT. Every successful call here writes a refund.
 */
const BASE = process.argv[2] ?? process.env.PROBE_BASE ?? process.env.BASE_URL ?? "http://127.0.0.1:3100";

// paid_held, nothing refunded, belongs to learner …0001
const ORDER = "33333333-3333-4333-8333-000000000001";
const OWNER = "learner";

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

async function call(as, method, path, body) {
  const cookie = as ? await cookieFor(as) : "";
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let j = null; try { j = await res.json(); } catch { /* */ }
  return { status: res.status, ok: j?.ok, code: j?.error?.code, data: j?.data };
}

async function setFlag(key, on) {
  const cookie = await cookieFor("admin");
  await fetch(`${BASE}/api/admin/flags`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify({ scope: "flag", key, enabled: on, reason: `refund authority probe: ${key}` }),
  });
}
async function waitFor(key, expected, timeoutMs = 40_000) {
  const started = Date.now();
  const cookie = await cookieFor("learner");
  while (Date.now() - started < timeoutMs) {
    const r = await fetch(`${BASE}/api/config`, { headers: { cookie } });
    const b = await r.json().catch(() => ({}));
    if (b.data?.flags?.[key] === expected) return true;
    await new Promise((r) => setTimeout(r, 1200));
  }
  return false;
}

const refund = (as) => call(as, "POST", "/api/payments/refund", {
  orderId: ORDER, amountPaise: 5000, reason: "authority probe: who is allowed to do this",
});

await setFlag("enablePayments", true);
await setFlag("enableRefunds", true);
await waitFor("enableRefunds", true);

console.log("=== who can refund an order belonging to somebody else ===");

// Try the strangers FIRST, while the order still has room to refund — doing
// the owner first would leave the rest hitting a spent order and every
// refusal would be meaningless.
for (const persona of ["learner2", "mentor3", "dual", "newbie"]) {
  const r = await refund(persona);
  const refused = r.ok === false;
  check(`${persona} (not the payer) is refused`, refused,
    `${r.status} ${r.code ?? (r.ok ? "*** ALLOWED ***" : "")}`);
}

const anon = await call(null, "POST", "/api/payments/refund", {
  orderId: ORDER, amountPaise: 5000, reason: "anonymous attempt at a refund",
});
check("anonymous is refused", anon.status === 401, `${anon.status} ${anon.code ?? ""}`);

console.log("\n=== and the people who should be able to ===");
const staff = await refund("admin");
console.log(`  admin  → ${staff.status} ok=${staff.ok} ${staff.code ?? ""}`);
const owner = await refund(OWNER);
console.log(`  payer  → ${owner.status} ok=${owner.ok} ${owner.code ?? ""}`);
check("at least one legitimate party can refund", staff.ok === true || owner.ok === true,
  `admin=${staff.ok} payer=${owner.ok}`);

await setFlag("enablePayments", false);
await setFlag("enableRefunds", false);

console.log(`\n=== ${bad === 0 ? "refund authority holds" : `${bad} FAILURE(S)`} ===`);
process.exit(bad === 0 ? 0 : 1);
