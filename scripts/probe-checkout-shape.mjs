#!/usr/bin/env node
/**
 * What does POST /api/payments/checkout actually return?
 *
 * The money journeys sent `amountPaise` straight back in the webhook and the
 * endpoint answered 409 "amount mismatch" — meaning the signature verified
 * and the order matched, so only the AMOUNT was wrong. Guessing at field
 * names is what produced that; this prints the envelope instead.
 *
 * Usage: node scripts/probe-checkout-shape.mjs [baseUrl] [sessionId]
 */
const BASE = (process.argv[2] ?? process.env.BASE_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const SESSION = process.argv[3] ?? "11111111-1111-4111-8111-000000000009";

const signin = await fetch(`${BASE}/api/dev/mock-signin`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ as: "learner" }),
});
const cookie = (signin.headers.getSetCookie?.() ?? [])
  .map((line) => line.split(";")[0])
  .join("; ");
console.log(`\n  cookies: ${cookie}\n`);

// Make sure payments are on, the way the harness does it: a database row,
// not a code override.
const adminSignin = await fetch(`${BASE}/api/dev/mock-signin`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ as: "admin" }),
});
const adminCookie = (adminSignin.headers.getSetCookie?.() ?? [])
  .map((line) => line.split(";")[0])
  .join("; ");

const before = await fetch(`${BASE}/api/config`, { headers: { cookie: adminCookie }, cache: "no-store" })
  .then((r) => r.json())
  .then((j) => j.data?.flags?.enablePayments);
console.log(`  enablePayments was: ${before}`);

await fetch(`${BASE}/api/admin/flags`, {
  method: "PATCH",
  headers: { "content-type": "application/json", cookie: adminCookie },
  body: JSON.stringify({ scope: "flag", key: "enablePayments", enabled: true, reason: "checkout shape probe" }),
});

const res = await fetch(`${BASE}/api/payments/checkout`, {
  method: "POST",
  headers: { "content-type": "application/json", cookie },
  body: JSON.stringify({ sessionId: SESSION }),
});
const body = await res.json().catch(() => ({}));
console.log(`  POST /api/payments/checkout -> ${res.status}`);
console.log(JSON.stringify(body, null, 2));

if (body?.data) {
  console.log("\n  top-level keys on data:");
  for (const [k, v] of Object.entries(body.data)) {
    console.log(`    ${k.padEnd(22)} ${typeof v === "object" ? JSON.stringify(v).slice(0, 120) : v}`);
  }
  // What the webhook needs, and what the order really holds.
  const orderId = body.data.orderId ?? body.data.order?.orderId;
  if (orderId) {
    const orders = await fetch(`${BASE}/api/payments/refund-quote`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ orderId }),
    });
    const q = await orders.json().catch(() => ({}));
    console.log(`\n  POST /api/payments/refund-quote -> ${orders.status}`);
    console.log(JSON.stringify(q, null, 2).slice(0, 1200));
  }
}

/**
 * Now drive the webhook with the FULL Razorpay-shaped envelope.
 *
 * `record_gateway_event` reads the payment id from
 * `payload.payload.payment.entity.id` and refuses anything that does not
 * start with `pay_`; the amount must equal the order's `amount_paise`
 * exactly. A flat `{id, event, order_id, amount}` satisfies neither, which
 * is why the first attempt answered 409.
 */
if (body?.data?.gatewayOrderId) {
  const { createHmac } = await import("node:crypto");
  const secret = process.env.PAYMENTS_MOCK_SECRET ?? "mock-aggregator-secret";
  const event = {
    id: `evt_probe_${Math.random().toString(36).slice(2, 10)}`,
    event: "payment.captured",
    order_id: body.data.gatewayOrderId,
    amount: body.data.amountPaise,
    payload: {
      payment: {
        entity: {
          id: `pay_probe${Math.random().toString(36).slice(2, 10)}`,
          order_id: body.data.gatewayOrderId,
          amount: body.data.amountPaise,
          status: "captured",
        },
      },
    },
  };
  const raw = JSON.stringify(event);
  const hook = await fetch(`${BASE}/api/payments/webhook`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-razorpay-signature": createHmac("sha256", secret).update(raw).digest("hex") },
    body: raw,
  });
  console.log(`\n  POST /api/payments/webhook -> ${hook.status}`);
  console.log("  " + JSON.stringify(await hook.json().catch(() => ({}))));

  // Replay: rule 2 says the same external event id must be a no-op.
  const replay = await fetch(`${BASE}/api/payments/webhook`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-razorpay-signature": createHmac("sha256", secret).update(raw).digest("hex") },
    body: raw,
  });
  console.log(`  replay -> ${replay.status}`);
  console.log("  " + JSON.stringify(await replay.json().catch(() => ({}))));
}

// Put the flag back exactly as it was.
if (typeof before === "boolean") {
  await fetch(`${BASE}/api/admin/flags`, {
    method: "PATCH",
    headers: { "content-type": "application/json", cookie: adminCookie },
    body: JSON.stringify({ scope: "flag", key: "enablePayments", enabled: before, reason: "checkout shape probe restore" }),
  });
  const after = await fetch(`${BASE}/api/config`, { headers: { cookie: adminCookie }, cache: "no-store" })
    .then((r) => r.json())
    .then((j) => j.data?.flags?.enablePayments);
  console.log(`\n  enablePayments restored to: ${after}`);
}
console.log("");
