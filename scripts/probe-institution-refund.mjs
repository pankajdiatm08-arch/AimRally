#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  CAN AN INSTITUTION ACTUALLY RETURN A STUDENT'S PAYMENT?
 * ═══════════════════════════════════════════════════════════════════════
 *  157 built `institution_request_refund` and nothing could call it. 162
 *  added the projection that lists what it accepts, and the cohort page now
 *  renders a control from that list. Three things could still be wrong, and
 *  a green unit suite cannot see any of them:
 *
 *    1. the section does not render for the staff who need it
 *    2. it DOES render for a learner on the same page — every member of the
 *       batch loads it, so this would leak what a classmate paid
 *    3. `enableInstitutionInitiatedRefunds` only hides the button
 *
 *  (3) is the one worth the script. The flag was enforced in JSX alone until
 *  now, which means a stale tab or a direct POST still moved money — so the
 *  probe asserts the REFUSAL first, with the flag off, before it asserts the
 *  success. A guard that has never been seen refusing has not been tested.
 *
 *  ⚠️  WRITES A REFUND. Snapshot first: `node scripts/mock-snapshot.mjs save`.
 */
import { flagSwitch } from "./lib/flag-switch.mjs";

const BASE = process.argv[2] ?? process.env.PROBE_BASE ?? process.env.BASE_URL ?? "http://127.0.0.1:3100";

// Patna Prep Centre's evening batch: session …0002 attached, Ravi (…0001)
// active on the roster, and his order is the one seeded `paid_held`.
const COHORT = "bbbb0037-bbbb-4bbb-8bbb-000000000001";
const ORDER = "33333333-3333-4333-8333-000000000001";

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

async function page(as, path) {
  const cookie = await cookieFor(as);
  const res = await fetch(`${BASE}${path}`, { headers: { cookie } });
  return { status: res.status, html: await res.text() };
}

async function post(as, path, body) {
  const cookie = await cookieFor(as);
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify(body),
  });
  let j = null; try { j = await res.json(); } catch { /* */ }
  return { status: res.status, ok: j?.ok === true, code: j?.error?.code, message: j?.error?.message };
}

// Master AND audiences, restored at the end — see scripts/lib/flag-switch.mjs
// for why the master-only version failed on real Postgres (enableCohorts has
// explicit false audiences, so "Cohorts are not available" for everyone).
const flags = flagSwitch(BASE, cookieFor, "institution refund probe");
const setFlag = (key, on) => flags.set(key, on);

/**
 * ⚠️  POLLS THE PAYLOAD RATHER THAN SLEEPING. `flags.ts` caches for 5s, and
 *     a fixed wait is how three earlier probes reported a false result — they
 *     measured the cache, not the change.
 */
async function waitFor(key, expected, timeoutMs = 30_000) {
  const started = Date.now();
  const cookie = await cookieFor("admin");
  while (Date.now() - started < timeoutMs) {
    const r = await fetch(`${BASE}/api/config`, { headers: { cookie } });
    const b = await r.json().catch(() => ({}));
    if (b.data?.flags?.[key] === expected) return true;
    await new Promise((res) => setTimeout(res, 800));
  }
  return false;
}

const refundBody = (reason) => ({
  orderId: ORDER, cohortId: COHORT, amountPaise: 10_000, reason,
});

console.log(`\nInstitution-initiated refund — ${BASE}\n`);

// ── Prerequisites ────────────────────────────────────────────────────────
await setFlag("enableRefunds", true);
await setFlag("enableCohorts", true);
await setFlag("enableInstitutionInitiatedRefunds", false);
if (!(await waitFor("enableInstitutionInitiatedRefunds", false))) {
  console.log("  SKIP  could not settle the flag off — nothing below would mean anything");
  process.exit(1);
}

// ── 1. The rung refuses when it is off. THE POINT OF THIS SCRIPT. ────────
console.log("With enableInstitutionInitiatedRefunds OFF:");
{
  const r = await post("dual", "/api/payments/refund/institution", refundBody("probe: flag is off, this must refuse"));
  check("the endpoint refuses", r.code === "FEATURE_DISABLED", `${r.status} ${r.code ?? "no code"}`);
  check("the refusal does not leak the switch", !/flag|switch(ed)? off|disabled/i.test(r.message ?? ""), r.message ?? "");

  const p = await page("dual", `/cohorts/${COHORT}`);
  check("the section is absent", !p.html.includes("Payments you can return"), `page ${p.status}`);
}

// ── 2. Turn it on ────────────────────────────────────────────────────────
await setFlag("enableInstitutionInitiatedRefunds", true);
if (!(await waitFor("enableInstitutionInitiatedRefunds", true))) {
  console.log("  FAIL  flag would not settle on");
  process.exit(1);
}

console.log("\nWith it ON:");
{
  const p = await page("dual", `/cohorts/${COHORT}`);
  check("staff see the section", p.html.includes("Payments you can return"), `page ${p.status}`);
  check("the student is named", /Ravi/.test(p.html), "expected the learner's name beside the amount");
  check("the held amount is shown", p.html.includes("999"), "₹999 was paid and held");
  check(
    "the non-delivery floor is restated",
    /full amount goes back regardless of/i.test(p.html),
    "the people who could breach it are the ones who must be told"
  );
}

// ── 3. A learner on the same roster must see none of it ──────────────────
{
  const p = await page("learner", `/cohorts/${COHORT}`);
  check("a learner sees no section", !p.html.includes("Payments you can return"), `page ${p.status}`);
  check("no refund control leaks to them", !/Refund Ravi/i.test(p.html));
}

// ── 4. And it works ──────────────────────────────────────────────────────
{
  const r = await post("dual", "/api/payments/refund/institution", refundBody("probe: student withdrew from the programme"));
  check("the refund is accepted", r.ok, `${r.status} ${r.code ?? ""} ${r.message ?? ""}`);
}

// ── 5. Somebody who does not run this cohort ─────────────────────────────
{
  const r = await post("coordinator", "/api/payments/refund/institution", refundBody("probe: wrong institution entirely"));
  check(
    "another college's coordinator is refused",
    !r.ok && (r.code === "FORBIDDEN" || r.code === "NOT_FOUND"),
    `${r.status} ${r.code ?? "accepted!"}`
  );
}

const restored = await flags.restore();
console.log(`\n  (flags restored: ${restored.join(", ")})`);
console.log(`\n${bad === 0 ? "✓ all checks passed" : `✗ ${bad} check(s) failed`}\n`);
process.exit(bad === 0 ? 0 : 1);
