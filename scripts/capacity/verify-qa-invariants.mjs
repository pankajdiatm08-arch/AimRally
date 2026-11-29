#!/usr/bin/env node
/** Post-load correctness checks using QA Supabase REST + service role. */
const E = (key) => process.env[key]?.trim() || "";
const url = E("NEXT_PUBLIC_SUPABASE_URL") || E("SUPABASE_URL");
const key = E("SUPABASE_SERVICE_ROLE_KEY");
const target = (E("CAPACITY_TARGET") || "qa").toLowerCase();
if (!url || !key) throw new Error("QA Supabase URL and SUPABASE_SERVICE_ROLE_KEY are required.");
if (target === "production" || target === "prod" || E("NEXT_PUBLIC_APP_ENV").toLowerCase() === "production") {
  throw new Error("Invariant checker refuses production. Run it against an isolated QA project.");
}
const headers = { apikey: key, authorization: `Bearer ${key}`, accept: "application/json" };
async function rows(table, query) {
  const r = await fetch(`${url.replace(/\/$/, "")}/rest/v1/${table}?${query}`, { headers });
  if (!r.ok) throw new Error(`${table} query failed ${r.status}: ${(await r.text()).slice(0, 300)}`);
  return r.json();
}
const checks = [];
const sessionId = E("CAPACITY_SESSION_ID");
if (sessionId) {
  const [session] = await rows("sessions", `id=eq.${encodeURIComponent(sessionId)}&select=id,capacity`);
  if (!session) throw new Error(`No QA session ${sessionId}`);
  const participants = await rows("session_participants", `session_id=eq.${encodeURIComponent(sessionId)}&seat_status=in.(reserved,confirmed)&select=user_id,seat_status`);
  checks.push({ name: "session capacity is never exceeded", ok: participants.length <= session.capacity, detail: `${participants.length}/${session.capacity} active seats` });
}
const orderId = E("CAPACITY_ORDER_ID");
if (orderId) {
  const [order] = await rows("payment_orders", `id=eq.${encodeURIComponent(orderId)}&select=id,amount_paise,platform_fee_paise,mentor_amount_paise,refunded_paise,status`);
  if (!order) throw new Error(`No QA payment order ${orderId}`);
  checks.push({ name: "payment split balances", ok: order.platform_fee_paise + order.mentor_amount_paise === order.amount_paise, detail: JSON.stringify(order) });
  checks.push({ name: "processed refund never exceeds amount", ok: order.refunded_paise <= order.amount_paise, detail: `${order.refunded_paise}/${order.amount_paise}` });
  const pendingRefunds = await rows("refunds", `order_id=eq.${encodeURIComponent(orderId)}&status=eq.pending&select=id,amount_paise,status`);
  const pendingPaise = pendingRefunds.reduce((sum, refund) => sum + Number(refund.amount_paise ?? 0), 0);
  checks.push({
    name: "processed plus pending refunds never overcommit captured amount",
    ok: Number(order.refunded_paise) + pendingPaise <= Number(order.amount_paise),
    detail: `${order.refunded_paise} processed + ${pendingPaise} pending <= ${order.amount_paise}`,
  });
}
const eventId = E("CAPACITY_EVENT_ID");
if (eventId) {
  const events = await rows("payment_events", `external_event_id=eq.${encodeURIComponent(eventId)}&select=id,external_event_id,event_type,processed_at,error`);
  checks.push({ name: "gateway event remains idempotent", ok: events.length === 1, detail: `${events.length} ledger rows for ${eventId}` });
}
if (checks.length === 0) throw new Error("Set CAPACITY_SESSION_ID, CAPACITY_ORDER_ID and/or CAPACITY_EVENT_ID so an invariant is actually checked.");
for (const check of checks) console.log(`${check.ok ? "PASS" : "FAIL"} ${check.name} — ${check.detail}`);
if (checks.some((check) => !check.ok)) process.exit(1);
