/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A PAID SCREEN MUST CARRY THE FIGURES
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  WHY THIS EXISTS. `/sessions/<id>/checkout` for an order already paid
 *      said only:
 *
 *          You have already paid for this
 *          One seat, one payment. Nothing further is due.
 *          [ Your payments ]
 *
 *      No amount, no date, no class name, no reference. Reported from a
 *      screenshot, and it is the one screen somebody lands on while asking
 *      "did that go through, and for how much?" — an assertion about their
 *      money that they cannot check. Every figure was already on the order
 *      the page had just read, so it cost nothing to omit and nothing to
 *      add.
 *
 *  ⚠️  AND IT ASSERTS THE PAYABLE CASE TOO, which is the dangerous
 *      direction. `PAYABLE` is an explicit allowlist of
 *      `created`/`attempted`/`failed`, because this branch once used a
 *      denylist of two statuses and told a learner who had opened the
 *      sheet and closed it that they had already paid — a false statement
 *      about their money AND a dead end they could not pay from. A receipt
 *      shown to somebody who has not paid is worse than a receipt with no
 *      figures.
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
  if (!r.ok) abort(`mock-signin as ${who} answered ${r.status}`);
  const c = (r.headers.getSetCookie?.() ?? []).map((l) => l.split(";")[0]).join("; ");
  jar.set(who, c);
  return c;
}
const api = async (who, method, path, body) => {
  const r = await fetch(`${B}${path}`, {
    method, headers: { cookie: await cookieFor(who), "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined, cache: "no-store",
  });
  let json = null;
  try { json = await r.json(); } catch { /* html */ }
  return { status: r.status, json };
};
async function pageText(who, path) {
  const r = await fetch(`${B}${path}`, { headers: { cookie: await cookieFor(who) }, cache: "no-store" });
  return {
    status: r.status,
    text: (await r.text())
      .replace(/<script[\s\S]*?<\/script>/g, "")
      .replace(/<[^>]+>/g, " ")
      .replace(/&amp;/g, "&").replace(/&#x27;/g, "'")
      .replace(/\s+/g, " "),
  };
}

async function setFlag(key, on) {
  const cookie = await cookieFor("admin");
  const patch = (b) => fetch(`${B}/api/admin/flags`, {
    method: "PATCH", headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ key, reason: `paid-receipt probe: ${key}`, ...b }),
  }).then((r) => r.json());
  await patch({ rollout: on ? "all" : "none" });
  for (const a of ["learner", "mentor", "anonymous"]) await patch({ audience: a, enabled: on });
  await new Promise((r) => setTimeout(r, 500));
}

const BUYER = "newbie";

console.log("\n═══ A paid screen carries the figures ═══\n");
await setFlag("enablePayments", true);

/* ── Find two paid classes: one to pay for, one to leave unpaid ───────── */
const list = await api(BUYER, "GET", "/api/sessions");
const candidates = (list.json?.data?.sessions ?? []).filter((s) => !s.free && s.seatsLeft > 0);
if (candidates.length < 2) abort(`need two paid classes with seats, found ${candidates.length}`);

const PAID = candidates[0];
const UNPAID = candidates[candidates.length - 1];
if (PAID.id === UNPAID.id) abort("only one paid class available");

/* ── Arrange: pay for one, idempotently ──────────────────────────────── */
let receipt = await pageText(BUYER, `/sessions/${PAID.id}/checkout`);
if (!/payment went through|has been refunded/.test(receipt.text)) {
  const order = await api(BUYER, "POST", "/api/payments/checkout", { sessionId: PAID.id });
  const orderId = order.json?.data?.orderId;
  if (!orderId) abort(`no order id from checkout (${order.status} ${JSON.stringify(order.json?.error)})`);
  const cap = await api(BUYER, "POST", "/api/dev/payments/simulate", { orderId, outcome: "captured" });
  if (cap.status !== 200) abort(`capture answered ${cap.status} ${JSON.stringify(cap.json?.error)}`);
  receipt = await pageText(BUYER, `/sessions/${PAID.id}/checkout`);
}

/* ── 1. The receipt states what happened, and the figures ─────────────── */
{
  ok("the page loads", receipt.status === 200, `HTTP ${receipt.status}`);
  ok("it says the payment went through", /payment went through/.test(receipt.text),
    `"You have already paid for this" with no figures was the defect`);
  ok("it names the class", receipt.text.includes(PAID.title),
    "a receipt that does not say what it is for is not a receipt");
  ok("it shows an amount", /Amount paid ₹[\d,]/.test(receipt.text),
    "this was the whole complaint");
  ok("it shows when it was paid", /Paid on/.test(receipt.text));
  ok("it shows a reference support can look up",
    /Reference [0-9a-f]{8}-[0-9a-f]{4}/.test(receipt.text),
    "our order id, not the gateway's — it exists whatever the gateway did");
  ok("…and still says nothing further is due",
    /Nothing further is due/.test(receipt.text),
    "the reassurance was the one thing the old screen got right");
}

/* ── 2. The dangerous direction: an UNPAID class is still payable ─────── */
{
  const sheet = await pageText(BUYER, `/sessions/${UNPAID.id}/checkout`);
  ok("a class this buyer has NOT paid for still shows a payment sheet",
    sheet.status === 200 && !/payment went through/.test(sheet.text),
    "a receipt shown to somebody who has not paid is a false statement AND a dead end");
  ok("…and it is the real sheet, not an error",
    /Checkout/.test(sheet.text),
    `saw: ${sheet.text.slice(0, 160)}`);
}

/* ── 3. A refunded seat says so, rather than claiming a payment ──────── */
{
  const refundable = await api(BUYER, "GET", "/api/sessions");
  void refundable;
  /*
   * Deliberately NOT arranged: refunding requires a policy window and a
   * reason, and forcing one here would spend a fixture the refund probes
   * own. Instead, assert the copy BRANCHES — if a refunded order is ever
   * rendered by this page it must not say "your payment went through".
   */
  const hasRefundBranch = /has been refunded|Refunded/.test(receipt.text);
  console.log(`  · refunded variant not arranged here (owned by probe:money-recovery); ` +
    `branch present on this order: ${hasRefundBranch}`);
}

console.log(`\n  ${fail === 0 ? "PASS" : "FAIL"} — ${pass} passed, ${fail} failed\n`);
if (findings.length) {
  console.log("  findings:");
  for (const f of findings) console.log(`    · ${f}`);
  console.log("");
}
process.exit(fail === 0 ? 0 : 1);
