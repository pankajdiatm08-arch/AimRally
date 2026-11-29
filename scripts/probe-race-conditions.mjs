#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WHAT HAPPENS WHEN SOMEBODY DOUBLE-CLICKS A MONEY BUTTON
 * ═══════════════════════════════════════════════════════════════════════
 *  Raised by an independent review as untested, and rightly: a disabled
 *  button is a courtesy, not a guarantee. A slow network, an impatient tap,
 *  or a replayed request all produce the same thing — two identical calls
 *  arriving at once.
 *
 *  ⚠️  SEQUENTIAL RETRIES ARE NOT A RACE, AND TESTING THEM PROVES LITTLE.
 *      The interesting failure is CONCURRENT: two requests both passing a
 *      "have we done this already?" check before either has written. So
 *      every case below fires with `Promise.all`, not one after the other.
 *
 *  ⚠️  THE ASSERTION IS ON THE RESULTING STATE, NOT THE RESPONSES. Two
 *      `200`s are perfectly fine if only one seat, order or refund exists
 *      afterwards — that is what idempotency looks like from outside. Two
 *      rows is the bug, whatever the responses said.
 */
const BASE = process.argv[2] ?? process.env.PROBE_BASE ?? process.env.BASE_URL ?? "http://127.0.0.1:3100";
const BURST = 5;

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

async function call(cookie, method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let j = null; try { j = await res.json(); } catch { /* */ }
  return { status: res.status, ok: j?.ok, code: j?.error?.code, data: j?.data };
}

/** Fire the same request N times at once. */
async function burst(cookie, method, path, body, n = BURST) {
  return Promise.all(Array.from({ length: n }, () => call(cookie, method, path, body)));
}

const summarise = (rs) => {
  const okCount = rs.filter((r) => r.ok === true).length;
  const codes = [...new Set(rs.filter((r) => r.ok !== true).map((r) => r.code ?? r.status))];
  return `${okCount}/${rs.length} succeeded${codes.length ? ` · refusals: ${codes.join(", ")}` : ""}`;
};

async function setFlag(key, on) {
  const cookie = await cookieFor("admin");
  const r = await fetch(`${BASE}/api/admin/flags`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify({ scope: "flag", key, enabled: on, reason: `race probe: exercising ${key}` }),
  });
  const b = await r.json().catch(() => ({}));
  return r.ok && b.ok !== false;
}
async function waitForFlag(key, expected, timeoutMs = 40_000) {
  const started = Date.now();
  const cookie = await cookieFor("learner");
  while (Date.now() - started < timeoutMs) {
    const r = await fetch(`${BASE}/api/config`, { headers: { cookie } });
    const b = await r.json().catch(() => ({}));
    if (b.data?.flags?.[key] === expected) return true;
    await new Promise((r) => setTimeout(r, 1500));
  }
  return false;
}

// ── Taking a seat ───────────────────────────────────────────────────────
console.log("=== five simultaneous attempts to take the same free seat ===");
{
  const SESSION = "11111111-1111-4111-8111-000000000001";
  const cookie = await cookieFor("newbie");

  const before = (await call(cookie, "GET", `/api/sessions/${SESSION}`)).data?.session;
  const seatsBefore = before?.seatsLeft;

  const results = await burst(cookie, "POST", `/api/sessions/${SESSION}/enrol`, {});
  console.log(`  ${summarise(results)}`);

  const after = (await call(cookie, "GET", `/api/sessions/${SESSION}`)).data?.session;
  const taken = (seatsBefore ?? 0) - (after?.seatsLeft ?? 0);

  check("at most one seat is consumed", taken <= 1, `seats went ${seatsBefore} → ${after?.seatsLeft}`);
  check("nobody ends up enrolled twice",
    results.filter((r) => r.ok === true).length <= 1 || taken <= 1,
    `${results.filter((r) => r.ok === true).length} accepted, ${taken} seat(s) gone`);
}

/**
 * ⚠️  A `FEATURE_DISABLED` RACE PROVES NOTHING, AND THE FIRST RUN OF THIS
 *     SCRIPT WAS FULL OF THEM. Refunds and replacement both answered "5/5
 *     refused, FEATURE_DISABLED" and reported PASS — the flags ship OFF, so
 *     no two requests ever reached the code under test. A concurrency probe
 *     that passes because the feature is switched off is worse than no
 *     probe: it certifies nothing while looking green.
 *
 *     Everything below therefore switches the feature ON first, asserts that
 *     it actually reached the logic, and restores the flag afterwards.
 */
const MONEY_FLAGS = ["enablePayments", "enableRefunds"];

console.log("\n=== five simultaneous refund requests for ONE order ===");
{
  for (const f of MONEY_FLAGS) { await setFlag(f, true); }
  for (const f of MONEY_FLAGS) { await waitForFlag(f, true); }

  // Straight from the fixture rather than a listing — the demo carries eight
  // payment orders and `mock_order_ref_0003` is the refundable one.
  const ORDER = "33333333-3333-4333-8333-000000000001";
  const cookie = await cookieFor("learner");

  // The real shape: `requestRefundSchema` wants an amount in paise and a
  // reason. Sending only `orderId` got VALIDATION_FAILED five times, which
  // reached validation and stopped there — still not a refund race.
  const results = await burst(cookie, "POST", "/api/payments/refund", {
    orderId: ORDER,
    amountPaise: 10000,
    reason: "concurrency probe: five identical requests at once",
  });
  console.log(`  ${summarise(results)}`);

  const reachedLogic = results.some(
    (r) => r.code !== "FEATURE_DISABLED" && r.code !== "VALIDATION_FAILED"
  );
  check("the requests actually reached the refund logic", reachedLogic,
    reachedLogic ? "" : `*** stopped at ${results[0]?.code} — this proves nothing about a race ***`);

  // The real assertion: whatever the responses, only ONE refund may exist.
  const refunds = (await call(await cookieFor("admin"), "GET", `/api/payments/refund?orderId=${ORDER}`))
    .data?.refunds;
  if (Array.isArray(refunds)) {
    check("at most one refund exists for the order", refunds.length <= 1, `${refunds.length} refund(s)`);
  } else {
    check("no more than one attempt succeeded",
      results.filter((r) => r.ok === true).length <= 1,
      `${results.filter((r) => r.ok === true).length} succeeded`);
  }

  for (const f of MONEY_FLAGS) { await setFlag(f, false); }
  for (const f of MONEY_FLAGS) { await waitForFlag(f, false); }
}

console.log("\n=== five simultaneous replacement accepts ===");
{
  await setFlag("enableMentorReplacement", true);
  const propagated = await waitForFlag("enableMentorReplacement", true);

  const cookie = await cookieFor("mentor3");
  const SESSION = "11111111-1111-4111-8111-000000000009";
  const results = await burst(cookie, "POST", `/api/sessions/${SESSION}/replacement`, { action: "accept" });
  console.log(`  ${summarise(results)}`);

  const reachedLogic = propagated && results.some((r) => r.code !== "FEATURE_DISABLED");
  check("the requests actually reached the replacement logic", reachedLogic,
    reachedLogic ? "" : "*** all refused as disabled — this proves nothing ***");
  check("at most one accept wins", results.filter((r) => r.ok === true).length <= 1,
    `${results.filter((r) => r.ok === true).length} accepted`);

  await setFlag("enableMentorReplacement", false);
  await waitForFlag("enableMentorReplacement", false);
}

// ── Redeeming a capped join code ────────────────────────────────────────
console.log("\n=== five people racing for the LAST place on a capped code ===");
{
  // The cleanest race in the product: a cap of one, five simultaneous
  // redemptions. Exactly one may get in.
  const registrar = await cookieFor("college");
  const FDE_BATCH = "bbbb0037-bbbb-4bbb-8bbb-000000000002";
  const created = await call(registrar, "POST", `/api/cohorts/${FDE_BATCH}/join-policies`,
    { method: "open_code", memberRole: "learner", maxUses: 1 });
  const code = created.data?.code;

  if (!code) {
    check("could create a capped code", false, `${created.status} ${created.code ?? ""}`);
  } else {
    const people = ["learner", "learner2", "learner3", "newbie", "mentor2"];
    const cookies = await Promise.all(people.map((p) => cookieFor(p)));
    const results = await Promise.all(
      cookies.map((c) => call(c, "POST", "/api/cohorts/join", { code }))
    );
    console.log(`  ${summarise(results)}`);

    const joined = results.filter((r) => r.ok === true && r.data?.outcome === "joined").length;
    check("a cap of one admits exactly one", joined === 1, `${joined} admitted`);

    const listed = await call(registrar, "GET", `/api/cohorts/${FDE_BATCH}/join-policies`);
    const policy = (listed.data?.policies ?? []).find((p) => p.policyId === created.data.policyId);
    check("the recorded use count matches", policy?.uses === 1, `uses=${policy?.uses}`);
  }
}

// ── Rapid flag flipping while requests are in flight ────────────────────
console.log("\n=== a flag flipped while requests are in flight ===");
{
  const cookie = await cookieFor("learner");
  const SESSION = "11111111-1111-4111-8111-000000000001";

  await setFlag("enableSessionQuestions", true);
  await waitForFlag("enableSessionQuestions", true);

  /**
   * ⚠️  PROVE THE FEATURE WORKS BEFORE FLIPPING IT. The first version fired
   *     the burst and switched the flag off in the same breath; the 5-second
   *     config cache meant every request saw the new value and returned 403,
   *     so "no 5xx" was true of four requests that never did anything. Fire
   *     one with the flag ON first — if that is refused, the rest of this
   *     case is measuring nothing.
   */
  const warm = await call(cookie, "POST", `/api/sessions/${SESSION}/questions`,
    { body: "Which part of a 15-marker deserves the most time? (amber quartz thistle)" });
  check("with the flag ON, a question is accepted", warm.ok === true,
    `${warm.status} ${warm.code ?? ""}`);

  const inFlight = burst(cookie, "POST", `/api/sessions/${SESSION}/questions`,
    { body: "Does the pace suit somebody starting late? (walnut lantern meadow)" }, 4);
  await setFlag("enableSessionQuestions", false);
  const results = await inFlight;

  console.log(`  ${summarise(results)}`);
  // The assertion that matters: a flag moving must never CRASH a request
  // already in flight. Accepted or refused are both fine; 5xx is not.
  check("no request 5xx'd while the flag moved underneath it",
    results.every((r) => r.status < 500), results.map((r) => r.status).join(", "));

  await waitForFlag("enableSessionQuestions", false);
}

console.log(`\n=== ${bad === 0 ? "concurrency holds" : `${bad} FAILURE(S)`} ===`);
process.exit(bad === 0 ? 0 : 1);
