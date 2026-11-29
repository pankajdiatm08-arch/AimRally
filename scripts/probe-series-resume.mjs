/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A SERIES YOU ABANDON HALF-WAY RESUMES WHERE YOU LEFT IT
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  THE MOST DANGEROUS REMAINING CUSTOMER PATH, AND THE ONE WITH THE
 *      WORST FAILURE MODE.
 *
 *      A series is N orders behind one click — each class is released to the
 *      partner separately after it runs, so there is no single combined
 *      order to pay for (rule 10: the aggregator holds and splits). That
 *      means N payment sheets, and a learner WILL close one half-way.
 *
 *      The failure to prevent is charging twice. If a resumed checkout
 *      offers a class that is already paid, somebody pays for it again —
 *      and they will not notice until the statement.
 *
 *  ⚠️  INCLUDING THE UGLY TIMING: a capture that lands AFTER the learner
 *      closed the sheet but BEFORE they come back. That is not an edge
 *      case — UPI approval on a second device does exactly this — and it is
 *      the case where "abandoned" and "paid" look identical from the
 *      browser.
 *
 *  ⚠️  IT CHECKS TWO LAYERS, AND THE SECOND ONE WAS ADDED AFTER THE FIRST
 *      PASSED THROUGH A REAL DEFECT.
 *
 *      Sections 1-5 assert the API contract: order identity, per-order
 *      gateway ids, what is offered on resume. They were all green while
 *      `/series/<id>/checkout` DISPLAYED "Classes in this purchase 2 ·
 *      Total ₹2,598" for a series with ₹1,299 already paid — because the
 *      page computed its total from `remainingOccurrences`, a SCHEDULING
 *      question, and `SeriesCheckoutButton` (which does read `alreadyPaid`)
 *      charged correctly anyway.
 *
 *      So the API was right, the charge was right, and the SCREEN asked for
 *      double. Section 6 reads the rendered page, because a money screen is
 *      a promise and not a preview of a correct computation happening
 *      somewhere else. **An API-level probe cannot see this class of
 *      defect at all.**
 *
 *  ⚠️  PERSONAS ARE FIXTURES AND THIS FILE SPENDS THEM. Sections 1-5 pay a
 *      whole series as `newbie` — who is the EMPTY ACCOUNT the screenshot
 *      sweep's `43-checkout-first-time` depends on. That conflict is real:
 *      run this and the sweep against the same instance and the sweep's
 *      first-time-buyer shot is no longer of a first-time buyer. Section 6
 *      therefore uses `learner2`/`learner3`, and section 7 reuses the
 *      already-spent `newbie` rather than spending anybody else.
 *
 *  Run `npm run dev:pglite` first.
 */
const B = process.env.BASE_URL ?? "http://127.0.0.1:3000";

let pass = 0, fail = 0;
const findings = [];
const ok = (label, cond, detail = "") => {
  if (cond) { pass++; console.log(`  ✓ ${label}`); }
  else {
    fail++;
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
    findings.push(`${label}${detail ? ` — ${detail}` : ""}`);
  }
};
const abort = (why) => { console.log(`\n  ABORT — ${why}.\n`); process.exit(1); };

const jar = new Map();
async function cookieFor(who) {
  if (jar.has(who)) return jar.get(who);
  const r = await fetch(`${B}/api/dev/mock-signin`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ as: who }),
  });
  const c = (r.headers.getSetCookie?.() ?? []).map((l) => l.split(";")[0]).join("; ");
  jar.set(who, c);
  return c;
}
const call = async (who, method, path, body) => {
  const cookie = await cookieFor(who);
  const res = await fetch(`${B}${path}`, {
    method, headers: { cookie, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
};

/** The rendered text of a page, tags and scripts stripped. */
async function pageText(who, path) {
  const cookie = await cookieFor(who);
  const res = await fetch(`${B}${path}`, { headers: { cookie }, cache: "no-store" });
  const html = await res.text();
  return {
    status: res.status,
    text: html
      .replace(/<script[\s\S]*?<\/script>/g, "")
      .replace(/<[^>]+>/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/\s+/g, " "),
  };
}

async function setFlag(key, on) {
  const cookie = await cookieFor("admin");
  const patch = (b) => fetch(`${B}/api/admin/flags`, {
    method: "PATCH", headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ key, reason: `series resume probe: ${key}`, ...b }),
  }).then((r) => r.json());
  const r = await patch({ rollout: on ? "all" : "none" });
  if (!r?.ok) abort(`could not set ${key}: ${JSON.stringify(r?.error)}`);
  for (const a of ["learner", "mentor", "anonymous"]) await patch({ audience: a, enabled: on });
  await new Promise((res) => setTimeout(res, 350));
}

const capture = (who, orderId) =>
  call(who, "POST", "/api/dev/payments/simulate", { orderId, outcome: "captured" });

const rupees = (p) => `₹${(p / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

console.log("\n═══ Series interruption and resume ═══\n");
await setFlag("enablePayments", true);
await setFlag("enableSeries", true);
await setFlag("enableSeriesMilestones", true);

/* Find a series with more than one occurrence still to come. */
const all = (await call("gita", "GET", "/api/sessions")).json?.data?.sessions ?? [];
const bySeries = new Map();
for (const s of all) {
  if (!s.seriesId) continue;
  bySeries.set(s.seriesId, [...(bySeries.get(s.seriesId) ?? []), s]);
}
const seriesId = [...bySeries.entries()].find(([, list]) => list.length >= 2)?.[0];
if (!seriesId) abort("no series with two or more upcoming occurrences in the seed");
console.log(`  series ${String(seriesId).slice(0, 8)} · ${bySeries.get(seriesId).length} occurrences\n`);

/* ─────────────────────────────────────────────────────────────────────── */
console.log("1. Starting the series creates one payable order per class");
let orders = [];
{
  const r = await call("newbie", "POST", `/api/series/${seriesId}/checkout`);
  if (![200, 201].includes(r.status)) abort(`series checkout answered ${r.status} ${JSON.stringify(r.json?.error)}`);
  orders = r.json?.data?.orders ?? [];

  ok("an order exists for every class", orders.length >= 2, `${orders.length} orders`);
  ok("…each with its own gateway order to pay",
    orders.every((o) => typeof o.gatewayOrderId === "string" && o.gatewayOrderId.length > 0),
    "without this the sheet has nothing to open — the defect the series CTA shipped with");
  ok("…each with its own amount, not one combined charge",
    orders.every((o) => Number(o.amountPaise) > 0),
    "rule 10: the aggregator holds and splits, so there is no single order");
  ok("…and none is paid yet", orders.every((o) => o.alreadyPaid !== true));
}

/* ─────────────────────────────────────────────────────────────────────── */
console.log("2. Pay the first, abandon the second");
{
  const first = orders[0];
  const cap = await capture("newbie", first.orderId);
  ok("the first class captures", cap.status === 200,
    `got ${cap.status} ${JSON.stringify(cap.json?.error)}`);

  // The second is deliberately NOT paid — the learner closed the sheet.
}

/* ─────────────────────────────────────────────────────────────────────── */
console.log("3. Coming back offers ONLY what is still unpaid");
{
  const again = await call("newbie", "POST", `/api/series/${seriesId}/checkout`);
  ok("checkout can be re-entered", [200, 201].includes(again.status),
    `got ${again.status} ${JSON.stringify(again.json?.error)}`);

  const resumed = again.json?.data?.orders ?? [];
  const paidOne = resumed.find((o) => o.orderId === orders[0].orderId);
  const unpaid = resumed.filter((o) => o.alreadyPaid !== true);

  ok("the class already paid for is marked alreadyPaid", paidOne?.alreadyPaid === true,
    `alreadyPaid=${paidOne?.alreadyPaid} — offering it again is a double charge`);
  ok("…and the unpaid ones are still offered", unpaid.length >= 1, `${unpaid.length} payable`);

  /*
   * ⚠️  THE SAME ORDER, NOT A NEW ONE. A second order for the same class
   *     would be a second charge waiting to happen, and would also trip the
   *     unique (session_id, learner_id) constraint — silently, as a 500.
   */
  const ids = new Set(resumed.map((o) => o.orderId));
  ok("resuming reuses the SAME order ids", orders.every((o) => ids.has(o.orderId)),
    "a fresh order per attempt is how somebody ends up paying twice");
  ok("…and creates no extras", resumed.length === orders.length,
    `${orders.length} → ${resumed.length}`);
}

/* ─────────────────────────────────────────────────────────────────────── */
console.log("4. A capture that lands AFTER the sheet closed, before the learner returns");
{
  /*
   * The ugly one. UPI approval on a second device: the browser has moved on,
   * the money arrives anyway. When they come back, that class must read as
   * paid — never be offered again.
   */
  const stillUnpaid = (await call("newbie", "POST", `/api/series/${seriesId}/checkout`))
    .json?.data?.orders?.find((o) => o.alreadyPaid !== true);
  if (!stillUnpaid) abort("nothing left unpaid to test the late capture with");

  const late = await capture("newbie", stillUnpaid.orderId);
  ok("the late capture is accepted", late.status === 200,
    `got ${late.status} ${JSON.stringify(late.json?.error)}`);

  const after = await call("newbie", "POST", `/api/series/${seriesId}/checkout`);
  const nowPaid = (after.json?.data?.orders ?? [])
    .find((o) => o.orderId === stillUnpaid.orderId);

  ok("on returning, that class reads as PAID", nowPaid?.alreadyPaid === true,
    `alreadyPaid=${nowPaid?.alreadyPaid} — the learner would otherwise be offered a class they paid for`);

  const payable = (after.json?.data?.orders ?? []).filter((o) => o.alreadyPaid !== true);
  ok("…and nothing already paid is offered again",
    payable.every((o) => o.orderId !== orders[0].orderId && o.orderId !== stillUnpaid.orderId),
    `${payable.length} still payable`);
}

/* ─────────────────────────────────────────────────────────────────────── */
console.log("5. Every class paid means nothing left to pay");
{
  let guard = 0;
  for (;;) {
    const r = await call("newbie", "POST", `/api/series/${seriesId}/checkout`);
    const next = (r.json?.data?.orders ?? []).find((o) => o.alreadyPaid !== true);
    if (!next || guard++ > 10) break;
    await capture("newbie", next.orderId);
  }

  const done = await call("newbie", "POST", `/api/series/${seriesId}/checkout`);
  const payable = (done.json?.data?.orders ?? []).filter((o) => o.alreadyPaid !== true);
  ok("a fully paid series offers nothing further", payable.length === 0,
    `${payable.length} still offered — the screen must not ask for money twice`);
}

/* ─────────────────────────────────────────────────────────────────────── */
console.log("\n6. The SCREEN says what is owed, not what the whole series costs");
{
  /*
   * ⚠️  EVERY ASSERTION ABOVE WAS GREEN WHILE THIS WAS BROKEN. The page
   *     announced "Classes in this purchase 2 · Total ₹2,598" with ₹1,299
   *     already captured, because its total came from `remainingOccurrences`
   *     (a schedule) and never from what was paid.
   *
   *     `learner2`, not `newbie`: `newbie` was spent above, and is also the
   *     screenshot sweep's empty account.
   */
  const BUYER = "learner2";
  const opened = await call(BUYER, "POST", `/api/series/${seriesId}/checkout`);
  const theirs = opened.json?.data?.orders ?? [];
  if (theirs.length < 2) abort(`${BUYER} got ${theirs.length} order(s), need 2+`);

  const perClass = Number(theirs[0].amountPaise ?? 0);
  let unpaid = theirs.filter((o) => o.alreadyPaid !== true);
  if (unpaid.length === theirs.length) {
    // Arrange EXACTLY ONE payment, idempotently — see the note above.
    await capture(BUYER, unpaid[0].orderId);
  }

  const state = (await call(BUYER, "POST", `/api/series/${seriesId}/checkout`)).json?.data?.orders ?? [];
  const paidCount = state.filter((o) => o.alreadyPaid === true).length;
  const owedCount = state.filter((o) => o.alreadyPaid !== true).length;
  ok(`a genuine partial resume — ${paidCount} paid, ${owedCount} owed`,
    paidCount >= 1 && owedCount >= 1,
    "without this the assertions below are about the wrong screen");

  const owedLabel = rupees(perClass * owedCount);
  const fullLabel = rupees(perClass * (paidCount + owedCount));

  const p = await pageText(BUYER, `/series/${seriesId}/checkout`);
  ok("the page loads", p.status === 200, `HTTP ${p.status}`);
  ok(`the total is ${owedLabel} — what is owed`, p.text.includes(`Total ${owedLabel}`),
    `expected "Total ${owedLabel}"; the defect showed "Total ${fullLabel}"`);
  ok(`it does NOT present ${fullLabel} as the total`,
    owedLabel === fullLabel || !p.text.includes(`Total ${fullLabel}`),
    "that is the double charge");
  ok(`"Classes in this purchase" is ${owedCount}`,
    p.text.includes(`Classes in this purchase ${owedCount}`),
    "the count and the total read the same list, so both move together");
  ok("it says what is already paid", /already paid for/.test(p.text),
    "a smaller total with no explanation reads as a discount to be worked out");
  ok("it promises nothing is charged twice", /nothing is charged twice/.test(p.text));
  const classWord = owedCount === 1 ? "class" : "classes";
  ok("the payment button uses the right singular/plural",
    p.text.includes(`Pay ${owedLabel} for ${owedCount} ${classWord}`),
    `expected "Pay ${owedLabel} for ${owedCount} ${classWord}"; the screenshot defect said "1 classes"`);

  const again = await pageText(BUYER, `/series/${seriesId}/checkout`);
  ok("a second visit offers the same total", again.text.includes(`Total ${owedLabel}`),
    "an offer that drifts on refresh is not an offer");
}

/* ─────────────────────────────────────────────────────────────────────── */
console.log("\n7. Paid in full is its own sentence, not the timetable's");
{
  /*
   * Reuses `newbie`, who section 5 already paid up — no extra persona
   * spent. "Every class has already run" is about the CALENDAR; collapsing
   * the two would tell somebody who paid in full that their classes are
   * over.
   */
  const p = await pageText("newbie", `/series/${seriesId}/checkout`);
  ok('it says "You have paid for all of these"',
    /You have paid for all of these/.test(p.text),
    `status ${p.status} — the money branch is missing`);
  ok("…and does not claim the classes have already run",
    !/has already run, or none is currently scheduled/.test(p.text));
}

console.log(`\n  ${fail === 0 ? "PASS" : "FAIL"} — ${pass} passed, ${fail} failed\n`);
if (findings.length) {
  console.log("  findings:");
  for (const f of findings) console.log(`    · ${f}`);
  console.log("");
}
process.exit(fail === 0 ? 0 : 1);
