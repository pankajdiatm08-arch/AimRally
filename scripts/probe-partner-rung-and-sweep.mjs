#!/usr/bin/env node
/**
 * TWO GUARDS THAT HAD NEVER BEEN SEEN WORKING.
 *
 *  1. `enablePartnerInitiatedRefunds` on the partner refund endpoint. It was
 *     enforced in the manage page's JSX only, which switched a button off
 *     rather than a capability — a stale tab still moved money.
 *
 *  2. `expire_lapsed_credit` on the campaign sweep. The repository method and
 *     the cron call were added together and neither had ever run, so the mock
 *     RPC case could have been missing and the sweep would have thrown
 *     halfway — taking the refund and payout retries below it down with it.
 *     That is the reason it is wrapped in a catch, and the reason the count
 *     has to appear in the payload: a swallowed error with no number beside
 *     it is indistinguishable from nothing to do.
 *
 *  ⚠️  WRITES. Snapshot first.
 */
const BASE = process.argv[2] ?? process.env.PROBE_BASE ?? process.env.BASE_URL ?? "http://127.0.0.1:3100";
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

async function post(as, path, body) {
  const cookie = await cookieFor(as);
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify(body),
  });
  let j = null; try { j = await res.json(); } catch { /* */ }
  return { status: res.status, ok: j?.ok === true, code: j?.error?.code, message: j?.error?.message, data: j?.data };
}

async function setFlag(key, on) {
  const cookie = await cookieFor("admin");
  const r = await fetch(`${BASE}/api/admin/flags`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify({ scope: "flag", key, enabled: on, reason: `probe: ${key}` }),
  });
  const j = await r.json().catch(() => ({}));
  if (!j.ok) throw new Error(`could not set ${key}: ${j.error?.code}`);
}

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

console.log(`\nPartner rung + credit-expiry sweep — ${BASE}\n`);

// ── 1. The partner rung, off ─────────────────────────────────────────────
await setFlag("enableRefunds", true);
await setFlag("enablePartnerInitiatedRefunds", false);
if (!(await waitFor("enablePartnerInitiatedRefunds", false))) {
  console.log("  SKIP  flag would not settle off");
  process.exit(1);
}

console.log("With enablePartnerInitiatedRefunds OFF:");
{
  const r = await post("dual", "/api/payments/refund/partner", {
    orderId: ORDER, amountPaise: 5000, reason: "probe: the flag is off, this must refuse",
  });
  check("the endpoint refuses", r.code === "FEATURE_DISABLED", `${r.status} ${r.code ?? "ACCEPTED — the guard is decorative"}`);
  check("the learner's route out is still named", /claim/i.test(r.message ?? ""), r.message ?? "");
}

// ── 2. On ────────────────────────────────────────────────────────────────
await setFlag("enablePartnerInitiatedRefunds", true);
await waitFor("enablePartnerInitiatedRefunds", true);
console.log("\nWith it ON:");
{
  const r = await post("dual", "/api/payments/refund/partner", {
    orderId: ORDER, amountPaise: 5000, reason: "probe: partner goodwill, class ran short",
  });
  check("the partner can refund again", r.ok, `${r.status} ${r.code ?? ""} ${r.message ?? ""}`);
}

// ── 3. The sweep reaches the credit expiry and reports it ────────────────
console.log("\nCampaign sweep:");
{
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.log("  SKIP  CRON_SECRET not in this shell's env — run with it set");
  } else {
    const res = await fetch(`${BASE}/api/cron/campaign-sweep`, {
      method: "POST", headers: { authorization: `Bearer ${secret}` },
    });
    const j = await res.json().catch(() => ({}));
    check("the sweep completes", j.ok === true, `${res.status} ${j.error?.code ?? ""} ${j.error?.message ?? ""}`);
    check(
      "it reports a credit-expiry count",
      typeof j.data?.creditExpired === "number",
      `creditExpired = ${JSON.stringify(j.data?.creditExpired)}`
    );
    // The sweeps AFTER the new call. If the mock RPC case were missing, the
    // catch would swallow it and these would still be present — so this is
    // the check that the new call did not break the order of the pipeline.
    check("the refund retry still ran", j.data?.refunds !== undefined, `refunds = ${JSON.stringify(j.data?.refunds)}`);
    check("the payout retry still ran", j.data?.payouts !== undefined, `payouts = ${JSON.stringify(j.data?.payouts)}`);
  }
}

console.log(`\n${bad === 0 ? "✓ all checks passed" : `✗ ${bad} check(s) failed`}\n`);
process.exit(bad === 0 ? 0 : 1);
