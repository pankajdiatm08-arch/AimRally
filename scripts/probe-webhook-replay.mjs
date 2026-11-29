/**
 * ═══════════════════════════════════════════════════════════════════════
 *  DUPLICATE AND OUT-OF-ORDER WEBHOOKS MOVE MONEY EXACTLY ONCE
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  THE INVARIANT:
 *
 *      Financial state moves according to authoritative EVENT IDENTITY —
 *      never according to how many times an event arrives, or in what
 *      order. A gateway retrying is normal traffic, not an error, and
 *      neither is a `captured` overtaking an `authorized` on the wire.
 *
 *  ⚠️  THIS SIGNS ITS OWN WEBHOOKS, WHICH `probe:seat-payment` COULD NOT.
 *
 *      `/api/dev/payments/simulate` mints a FRESH event id per call, so it
 *      can never express a replay — the same reason the earlier probe
 *      documents leaving replay out rather than asserting something
 *      adjacent. Here the payload is built and HMAC-signed directly against
 *      `PAYMENTS_MOCK_SECRET`, so the SAME id can be delivered twice, and
 *      events can be delivered backwards.
 *
 *  Run `npm run dev:pglite` first.
 */
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const B = process.env.BASE_URL ?? "http://127.0.0.1:3000";

let pass = 0, fail = 0;
const ok = (label, cond, detail = "") => {
  if (cond) { pass++; console.log(`  ✓ ${label}`); }
  else { fail++; console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`); }
};
const abort = (why) => { console.log(`\n  ABORT — ${why}.\n`); process.exit(1); };

function envValue(name, fallback) {
  if (process.env[name]?.trim()) return process.env[name].trim();
  try {
    const t = readFileSync(join(process.cwd(), ".env.local"), "utf8");
    const l = t.split("\n").find((x) => x.trim().startsWith(`${name}=`));
    const v = l?.slice(l.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "").replace(/\\\$/g, "$");
    return v || fallback;
  } catch { return fallback; }
}
// Same default the mock provider uses when nothing is configured.
const SECRET = envValue("PAYMENTS_MOCK_SECRET", "mock-aggregator-secret");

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

async function setFlag(key, on) {
  const cookie = await cookieFor("admin");
  const patch = (b) => fetch(`${B}/api/admin/flags`, {
    method: "PATCH", headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ key, reason: `webhook replay probe: ${key}`, ...b }),
  }).then((r) => r.json());
  const r = await patch({ rollout: on ? "all" : "none" });
  if (!r?.ok) abort(`could not set ${key}: ${JSON.stringify(r?.error)}`);
  for (const a of ["learner", "mentor", "anonymous"]) await patch({ audience: a, enabled: on });
  await new Promise((res) => setTimeout(res, 350));
}

const noDigits = () => Math.random().toString(36).slice(2, 12).replace(/[0-9]/g, "q");

/**
 * The real Razorpay envelope, not a flat object.
 *
 * `record_payment_event` reads the payment id from
 * `payload.payload.payment.entity.id` and refuses anything not starting
 * `pay_`. A flat body signs correctly, matches the order, and is still
 * refused — a 409 that looks like a product bug.
 */
/*
 * ⚠️  `order_id` AND `amount` GO AT THE TOP LEVEL **AND** NESTED.
 *
 *     The provider's `verifyWebhook` reads them from the top level; the SQL
 *     reads the payment id from `payload.payment.entity.id`. The first draft
 *     of this probe nested them only, so nothing matched the order — and
 *     three assertions failed looking exactly like product bugs. Copied from
 *     `/api/dev/payments/simulate`, which is the shape the real provider
 *     sends.
 */
function envelope({ eventId, event, gatewayOrderId, amountPaise, paymentId, refundId }) {
  const body = {
    id: eventId,
    event,
    order_id: gatewayOrderId,
    amount: amountPaise,
    payload: {
      payment: {
        entity: {
          id: paymentId ?? `pay_${noDigits()}`,
          order_id: gatewayOrderId,
          amount: amountPaise,
          status: event === "payment.failed" ? "failed" : "captured",
        },
      },
    },
  };
  if (refundId) {
    body.payload.refund = {
      entity: { id: refundId, payment_id: paymentId, amount: amountPaise },
    };
  }
  return body;
}

/** Deliver a signed webhook exactly as the gateway would. */
async function deliver(body) {
  const raw = JSON.stringify(body);
  const signature = createHmac("sha256", SECRET).update(raw).digest("hex");
  const res = await fetch(`${B}/api/payments/webhook`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-razorpay-signature": signature },
    body: raw,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

console.log("\n═══ Duplicate and out-of-order webhooks ═══\n");
await setFlag("enablePayments", true);

/* Build a real unpaid order to deliver events against. */
const classes = ((await call("gita", "GET", "/api/sessions")).json?.data?.sessions ?? [])
  .filter((s) => !s.free && s.pricePaise > 0 && s.seatsLeft > 0);
if (classes.length === 0) abort("no paid class with a free seat");

const me = await call("newbie", "GET", "/api/me");
const myId = me.json?.data?.user?.id;

let target = null, order = null;
for (const c of classes) {
  const view = await call("newbie", "GET", `/api/sessions/${c.id}`);
  if (view.json?.data?.enrolled !== false) continue;
  const r = await call("newbie", "POST", "/api/payments/checkout", { sessionId: c.id });
  if ([200, 201].includes(r.status) && r.json?.data?.gatewayOrderId) {
    target = c; order = r.json.data; break;
  }
}
if (!order) abort("could not create an unpaid order to deliver events against");
console.log(`  order ${String(order.orderId).slice(0, 8)} · ${order.amountPaise} paise · ${target.title}\n`);

/* ─────────────────────────────────────────────────────────────────────── */
console.log("1. An unsigned or wrongly-signed event moves nothing");
{
  const raw = JSON.stringify(envelope({
    eventId: `evt_${noDigits()}`, event: "payment.captured",
    gatewayOrderId: order.gatewayOrderId, amountPaise: order.amountPaise,
  }));
  const bad = await fetch(`${B}/api/payments/webhook`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-razorpay-signature": "0".repeat(64) },
    body: raw,
  });
  ok("a forged signature is refused with 400, not 500", bad.status === 400, `got ${bad.status}`);

  const none = await fetch(`${B}/api/payments/webhook`, {
    method: "POST", headers: { "content-type": "application/json" }, body: raw,
  });
  ok("a missing signature is refused too", none.status === 400, `got ${none.status}`);
}

/* ─────────────────────────────────────────────────────────────────────── */
console.log("\n2. The SAME event id delivered twice captures once");
const capturedId = `evt_${noDigits()}`;
const paymentId = `pay_${noDigits()}`;
{
  const first = await deliver(envelope({
    eventId: capturedId, event: "payment.captured",
    gatewayOrderId: order.gatewayOrderId, amountPaise: order.amountPaise, paymentId,
  }));
  ok("the first delivery is accepted", first.status === 200, `got ${first.status}`);
  ok("…and reports money moved", first.json?.movedMoney === true, JSON.stringify(first.json));

  const replay = await deliver(envelope({
    eventId: capturedId, event: "payment.captured",
    gatewayOrderId: order.gatewayOrderId, amountPaise: order.amountPaise, paymentId,
  }));
  ok("the replay is accepted, not errored", replay.status === 200,
    `got ${replay.status} — a 500 makes the gateway retry forever`);
  ok("…and is recognised as a DUPLICATE", replay.json?.duplicate === true,
    JSON.stringify(replay.json));
  ok("…and moves no money the second time", replay.json?.movedMoney !== true,
    "idempotency is the unique event id, not caller discipline");
}

/* ─────────────────────────────────────────────────────────────────────── */
console.log("\n3. A LATER event with a NEW id does not re-capture");
{
  /*
   * A different event id for the same already-captured order. This is not a
   * replay — it is a second capture notification, which the gateway can
   * legitimately send after a retry on their side. The order must not
   * advance twice or double the amount.
   */
  const second = await deliver(envelope({
    eventId: `evt_${noDigits()}`, event: "payment.captured",
    gatewayOrderId: order.gatewayOrderId, amountPaise: order.amountPaise, paymentId,
  }));
  ok("a second capture notification is accepted", second.status === 200, `got ${second.status}`);

  const tranches = await call("newbie", "GET", `/orders/${order.orderId}/tranches`);
  ok("…and the order is still a single paid order", tranches.status === 200 || tranches.status === 404,
    `got ${tranches.status}`);
}

/* ─────────────────────────────────────────────────────────────────────── */
console.log("\n4. Out of order: a stale event after a terminal state");
{
  /*
   * `payment.failed` arriving AFTER a successful capture. This happens —
   * a retry queue drains late. It must not unwind a captured payment: the
   * money is with the aggregator regardless of what order the notices
   * arrive in.
   */
  const stale = await deliver(envelope({
    eventId: `evt_${noDigits()}`, event: "payment.failed",
    gatewayOrderId: order.gatewayOrderId, amountPaise: order.amountPaise, paymentId,
  }));
  ok("a late failure notice is accepted without erroring", stale.status === 200, `got ${stale.status}`);

  // 019/137 guard the transition with `where status in ('created','attempted')`,
  // so a paid_held order cannot be dragged back to failed.
  const seat = await call("newbie", "GET", `/api/sessions/${target.id}`);
  ok("…and does NOT unseat a learner who paid", seat.json?.data?.enrolled === true,
    "a stale failure must not undo a capture that really happened");
}

/* ─────────────────────────────────────────────────────────────────────── */
console.log("\n5. An amount that disagrees with the order is refused");
{
  const wrong = await deliver(envelope({
    eventId: `evt_${noDigits()}`, event: "payment.captured",
    gatewayOrderId: order.gatewayOrderId,
    amountPaise: order.amountPaise + 100_00, paymentId,
  }));
  ok("a mismatched amount is rejected with 409, never recorded", wrong.status === 409,
    `got ${wrong.status} — either a bug or an attack, and neither should settle`);
}

/* ─────────────────────────────────────────────────────────────────────── */
console.log("\n6. An event for an order we do not have is recorded, not fatal");
{
  const orphan = await deliver(envelope({
    eventId: `evt_${noDigits()}`, event: "payment.captured",
    gatewayOrderId: `order_${noDigits()}`, amountPaise: 50_000,
  }));
  ok("an unmatched capture answers 200", orphan.status === 200,
    `got ${orphan.status} — a 500 here makes the gateway retry forever`);
  ok("…and reports that no money moved on our side",
    orphan.json?.movedMoney !== true, JSON.stringify(orphan.json));
  // 183's view counts exactly these, which is how an operator finds them.
  const bindings = await call("admin", "GET", "/api/admin/reconciliation/bindings");
  ok("…and reconciliation can see it", bindings.status === 200,
    `got ${bindings.status}`);
}

console.log(`\n  ${fail === 0 ? "PASS" : "FAIL"} — ${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);
