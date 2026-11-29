/**
 * The two money screens nothing ever drove.
 *
 * ⚠️  THIS EXISTS BECAUSE OF A MEASUREMENT, NOT A HUNCH.
 *
 *     An external audit found that `/sessions/[id]/seats` and `/pay/[token]`
 *     carried P0 defects while the single-seat path beside them was correct.
 *     Re-measured on this tree: 31 of 120 pages are referenced by no script,
 *     test or feature file — and those two were among them. The single-seat
 *     path is covered by `probe:purchase`.
 *
 *     That is the whole explanation. The money bugs were where the tests
 *     were not, and no amount of green elsewhere was ever going to find them.
 *
 * ⚠️  EVERY ASSERTION HERE IS A STATE TRANSITION, DRIVEN THROUGH THE SAME
 *     ROUTES A BROWSER USES, AND NONE STARTS FROM A FIXTURE ALREADY PAST THE
 *     TRANSITION IT CLAIMS TO TEST.
 *
 * Run `npm run dev:pglite` first.
 */
const B = process.env.BASE_URL ?? "http://127.0.0.1:3000";

let pass = 0, fail = 0;
const ok = (label, cond, detail = "") => {
  if (cond) { pass++; console.log(`  ✓ ${label}`); }
  else { fail++; console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`); }
};
const abort = (why) => { console.log(`\n  ABORT — ${why}; everything below would be vacuous.\n`); process.exit(1); };

const jar = new Map();
async function cookieFor(who) {
  if (jar.has(who)) return jar.get(who);
  const r = await fetch(`${B}/api/dev/mock-signin`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ as: who }),
  });
  // The local session is a cookie PAIR; mock_uid alone 401s on the next call.
  const c = (r.headers.getSetCookie?.() ?? []).map((l) => l.split(";")[0]).join("; ");
  jar.set(who, c);
  return c;
}

const call = async (who, method, path, body) => {
  const cookie = await cookieFor(who);
  const res = await fetch(`${B}${path}`, {
    method,
    headers: { cookie, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
};

async function setFlag(key, on) {
  const cookie = await cookieFor("admin");
  const patch = (b) => fetch(`${B}/api/admin/flags`, {
    method: "PATCH", headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ key, reason: `seat-payment probe: ${key}`, ...b }),
  }).then((r) => r.json());
  // `enabled` is derived by a trigger and discarded; `rollout` is the switch,
  // and the audiences do not inherit the master.
  const r = await patch({ rollout: on ? "all" : "none" });
  if (!r?.ok) abort(`could not set ${key} rollout: ${JSON.stringify(r?.error)}`);
  for (const audience of ["learner", "mentor", "anonymous"]) await patch({ audience, enabled: on });
  await new Promise((res) => setTimeout(res, 350));
}

/** Drive the real signed-webhook path, exactly as the gateway would. */
const capture = (who, orderId) =>
  call(who, "POST", "/api/dev/payments/simulate", { orderId, outcome: "captured" });

console.log("\n═══ Seats and who paid for them, on real Postgres ═══\n");

await setFlag("enablePayments", true);
await setFlag("enableThirdPartyPayment", true);

/* Find a paid class the payer does not already hold a seat on. */
const discover = await call("gita", "GET", "/api/sessions?limit=50");
const paidSession = (discover.json?.data?.sessions ?? []).find(
  (s) => !s.free && s.pricePaise > 0 && s.seatsLeft > 1
);
if (!paidSession) abort("no paid class with spare seats in the seed");
console.log(`  using: ${paidSession.title} (${paidSession.pricePaise} paise, ${paidSession.seatsLeft} seats)\n`);

/* ─────────────────────────────────────────────────────────────────────── */
console.log("1. Buying seats opens a payment, rather than silently reserving them");
let seatOrder = null;
{
  const r = await call("rahul", "POST", "/api/payments/seats", {
    sessionId: paidSession.id, beneficiaries: ["__self__"],
  });
  // `__self__` is not a uuid; the point is only that validation refuses it.
  ok("a malformed beneficiary is refused", r.status === 422 || r.status === 400, `got ${r.status}`);
}
{
  const me = await call("rahul", "GET", "/api/me");
  const myId = me.json?.data?.user?.id;
  if (!myId) abort("could not resolve the payer's own id");

  const r = await call("rahul", "POST", "/api/payments/seats", {
    sessionId: paidSession.id, beneficiaries: [myId],
  });
  ok("buying succeeds", r.status === 200, `got ${r.status} ${JSON.stringify(r.json?.error)}`);
  seatOrder = r.json?.data ?? null;
  if (!seatOrder?.orderId) abort("no order came back");

  /*
   * The defect this whole file exists for: the response used to carry an
   * order id and nothing else, so the screen had nothing to open a payment
   * sheet WITH — and navigated to /orders as though the seats were bought.
   */
  ok("…and hands back a real gateway order to pay",
    typeof seatOrder.gatewayOrderId === "string" && seatOrder.gatewayOrderId.length > 0,
    "without this the button cannot open a payment sheet, which is exactly how it shipped");
  ok("…and a key to open it with",
    seatOrder.dryRun === true || typeof seatOrder.publicKey === "string",
    JSON.stringify({ publicKey: seatOrder.publicKey, dryRun: seatOrder.dryRun }));
  ok("…and the amount it will charge", Number(seatOrder.amountPaise) > 0);
}

console.log("\n2. Capture is what pays it");
{
  const cap = await capture("rahul", seatOrder.orderId);
  ok("the signed capture webhook is accepted", cap.status === 200,
    `got ${cap.status} ${JSON.stringify(cap.json?.error)}`);
  ok("…and it says money moved", cap.json?.data?.movedMoney === true,
    JSON.stringify(cap.json?.data));

  /*
   * ⚠️  NO REPLAY ASSERTION HERE, DELIBERATELY.
   *
   *     The first draft asserted that a second capture reports no movement.
   *     It failed — and it deserved to, because the assertion was wrong, not
   *     the product: `/api/dev/payments/simulate` mints a FRESH `evt_` id on
   *     every call, so the second call is a different gateway event, not a
   *     replay. Idempotency is `payment_events.external_event_id` unique, and
   *     a genuine replay reuses the id.
   *
   *     Testing replay properly needs a signed webhook posted twice with one
   *     id, which this simulator cannot express. Rather than assert something
   *     adjacent and call it covered, it is left out and named. Order status
   *     is unaffected either way: 137 guards the transition with
   *     `where status in ('created','attempted','paid_held')`.
   */
}

/* ─────────────────────────────────────────────────────────────────────── */
console.log("\n3. 'Ask someone else to pay' — a claim is not a payment");
let token = null, requester = null;
{
  const made = await call("raj", "PUT", "/api/payments/seats", {
    sessionId: paidSession.id, note: "Papa, please pay for this one",
  });
  ok("a learner can raise a payment link", made.status === 200, `got ${made.status} ${JSON.stringify(made.json?.error)}`);
  token = made.json?.data?.token ?? null;
  requester = made.json?.data?.requestedBy ?? null;
  if (!token) abort("no payment-request token came back");

  const mine = await call("raj", "GET", "/api/payments/seats");
  const row = (mine.json?.data?.requests ?? [])[0];
  ok("…and it starts pending", row?.status === "pending", `status=${row?.status}`);
}

let claimedOrderId = null;
{
  const claim = await call("gita", "POST", `/api/pay/${token}`);
  ok("the payer can open the link", claim.status === 200, `got ${claim.status} ${JSON.stringify(claim.json?.error)}`);
  claimedOrderId = claim.json?.data?.orderId ?? null;
  ok("…and gets a gateway order to pay", Boolean(claim.json?.data?.gatewayOrderId));
  if (!claimedOrderId) abort("claiming produced no order");

  /*
   * THE P0. `claim_payment_request` used to set status='paid', paid_by and
   * paid_at in the same statement that created the order — before Razorpay
   * had been spoken to at all. The learner's screen said their relative had
   * paid for their seat while the relative was still looking at a card form.
   */
  const mine = await call("raj", "GET", "/api/payments/seats");
  const row = (mine.json?.data?.requests ?? [])[0];
  ok("the request is CLAIMED, not paid", row?.status === "claimed", `status=${row?.status}`);
  ok("…and nobody is recorded as having paid", !row?.paidAt && !row?.paidBy,
    `paidBy=${row?.paidBy} paidAt=${row?.paidAt}`);
  ok("…but somebody is recorded as having started", Boolean(row?.claimedAt),
    "the two states must be distinguishable, or the screen cannot tell the truth");

  /*
   * The other half of the same P0: `seat_paid_for_you` reads "Someone has
   * paid ₹X for your seat", and it used to be sent at order creation — to a
   * THIRD PARTY, who has no way to check, while the payer was still looking
   * at a card form.
   */
  const notes = await call("raj", "GET", "/api/notifications");
  const premature = (notes.json?.data?.items ?? [])
    .some((n) => n.eventType === "seat_paid_for_you");
  ok("and the learner has NOT been told their seat is paid for", !premature,
    "that notice must not exist before capture");
}

console.log("\n4. An abandoned payment sheet does not destroy the link");
{
  /*
   * It used to: status went straight to 'paid', so a second attempt hit
   * "that payment link has already been used" — and the unique index on
   * (session, learner) WHERE pending stopped the learner raising another.
   * One closed tab ended the feature for that person.
   */
  const again = await call("gita", "POST", `/api/pay/${token}`);
  ok("the payer can come back and resume", again.status === 200,
    `got ${again.status} ${JSON.stringify(again.json?.error)}`);
  ok("…onto the SAME order, not a second one",
    again.json?.data?.orderId === claimedOrderId,
    `${again.json?.data?.orderId} vs ${claimedOrderId} — a second order would double-charge`);
}

console.log("\n5. Capture is what makes it paid, and names who actually paid");
{
  const cap = await capture("gita", claimedOrderId);
  ok("the payer's capture is accepted", cap.status === 200, `got ${cap.status} ${JSON.stringify(cap.json?.error)}`);

  const mine = await call("raj", "GET", "/api/payments/seats");
  const row = (mine.json?.data?.requests ?? [])[0];
  ok("NOW the request says paid", row?.status === "paid", `status=${row?.status}`);
  ok("…and records when", Boolean(row?.paidAt));

  const notes = await call("raj", "GET", "/api/notifications");
  const told = (notes.json?.data?.items ?? [])
    .some((n) => n.eventType === "seat_paid_for_you");
  ok("…and the learner is told, only now", told,
    "the notice moved from order creation to capture — it must be true when it arrives");

  const reused = await call("gita", "POST", `/api/pay/${token}`);
  ok("a paid link cannot be claimed again", reused.status >= 400, `got ${reused.status}`);
}

console.log(`\n  ${fail === 0 ? "PASS" : "FAIL"} — ${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);
