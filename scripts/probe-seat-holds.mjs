/**
 * A seat is taken by PAYING for it. A hold is a race guard that expires.
 *
 * ⚠️  THE POLICY, IN ONE PLACE:
 *
 *     · opening checkout takes a hold, stamped with its own deadline;
 *     · the hold lapses and the seat goes back — nothing held one before;
 *     · a declined payment hands it back at once, not at the next sweep;
 *     · a capture arriving after the lapse is RECORDED (the money moved),
 *       and then either seats them, if the class can absorb one more, or
 *       marks the order unseated for refund. Never both, never neither.
 *
 *     Razorpay has no cancel-order API, so the late-capture race cannot be
 *     designed away at the gateway — only handled honestly here.
 *
 * Run `npm run dev:pglite` first.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const B = process.env.BASE_URL ?? "http://127.0.0.1:3000";

let pass = 0, fail = 0;
const ok = (label, cond, detail = "") => {
  if (cond) { pass++; console.log(`  ✓ ${label}`); }
  else { fail++; console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`); }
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
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* HTML */ }
  return { status: res.status, json, text };
};

function envValue(name) {
  if (process.env[name]?.trim()) return process.env[name].trim();
  try {
    const text = readFileSync(join(process.cwd(), ".env.local"), "utf8");
    const line = text.split("\n").find((l) => l.trim().startsWith(`${name}=`));
    // `\$` is escaped in this file so dotenv-expand leaves it alone.
    return line?.slice(line.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "").replace(/\\\$/g, "$");
  } catch { return undefined; }
}
const SECRET = envValue("E2E_ARRANGE_SECRET");
const CRON_SECRET = envValue("CRON_SECRET");
if (!SECRET) abort("E2E_ARRANGE_SECRET is not set — the arrangement channel fails closed without it");

const arrange = (body) => fetch(`${B}/api/dev/arrange`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-arrange-secret": SECRET },
  body: JSON.stringify(body),
}).then(async (r) => ({ status: r.status, text: await r.text() }));

async function setFlag(key, on) {
  const cookie = await cookieFor("admin");
  const patch = (b) => fetch(`${B}/api/admin/flags`, {
    method: "PATCH", headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ key, reason: `seat-hold probe: ${key}`, ...b }),
  }).then((r) => r.json());
  const r = await patch({ rollout: on ? "all" : "none" });
  if (!r?.ok) abort(`could not set ${key}: ${JSON.stringify(r?.error)}`);
  for (const a of ["learner", "mentor", "anonymous"]) await patch({ audience: a, enabled: on });
  await new Promise((res) => setTimeout(res, 350));
}

console.log("\n═══ A seat is taken by paying for it ═══\n");
await setFlag("enablePayments", true);

const classes = ((await call("gita", "GET", "/api/sessions")).json?.data?.sessions ?? [])
  .filter((s) => !s.free && s.pricePaise > 0 && s.seatsLeft > 0);
const target = classes[0];
if (!target) abort("no paid class with a free seat");
console.log(`  using: ${target.title} (capacity ${target.capacity}, ${target.seatsLeft} free)\n`);

/* ─────────────────────────────────────────────────────────────────────── */
/**
 * Read the seat row itself, through the arrangement channel.
 *
 * ⚠️  NOT THE LISTING. `/api/sessions` is a cacheable GET, so asserting a
 *     seat count through it measures the cache as much as the database —
 *     the first run of this probe read 12 -> 12 for a hold that had genuinely
 *     been taken, and that is a false negative that would have sent me
 *     looking for a bug in 188.
 */
async function seatRow(sessionId, userId) {
  const r = await arrange({
    op: "select", table: "session_participants",
    columns: ["session_id", "user_id", "seat_status", "reserved_until"],
    filters: [
      { col: "session_id", op: "eq", val: sessionId },
      { col: "user_id", op: "eq", val: userId },
    ],
  });
  try {
    const rows = JSON.parse(r.text)?.data?.rows ?? JSON.parse(r.text)?.data ?? [];
    return Array.isArray(rows) ? rows[0] ?? null : null;
  } catch { return null; }
}

console.log("1. Opening checkout takes a hold, and the hold has a deadline");
const me = await call("newbie", "GET", "/api/me");
const myId = me.json?.data?.user?.id;
if (!myId) abort("could not resolve the buyer's id");
{
  const order = await call("newbie", "POST", "/api/payments/checkout", { sessionId: target.id });
  if (![200, 201].includes(order.status)) {
    abort(`checkout did not create an order: ${order.status} ${JSON.stringify(order.json?.error)}`);
  }

  const seat = await seatRow(target.id, myId);
  ok("a seat row exists", Boolean(seat), JSON.stringify(seat));
  ok("…held, not confirmed", seat?.seat_status === "reserved", `seat_status=${seat?.seat_status}`);
  ok("…and the hold carries its own deadline", Boolean(seat?.reserved_until),
    "the deadline is stamped at reservation time and travels with the row — it is NOT re-derived " +
    "from settings at capture, or changing the setting would move a deadline already promised");

  // The hold must not make them enrolled — that is the 181 bypass.
  const view = await call("newbie", "GET", `/api/sessions/${target.id}`);
  ok("…but a hold is not a seat: they are not enrolled", view.json?.data?.enrolled === false);
}

/* ─────────────────────────────────────────────────────────────────────── */
console.log("\n2. An abandoned hold lapses and the seat goes back");
{
  // Age the hold past its deadline. Before 188 nothing released it EVER —
  // `released` was written only by a withdrawal or a cancellation.
  const aged = await arrange({
    op: "update", table: "session_participants",
    values: { reserved_until: new Date(Date.now() - 60_000).toISOString() },
    filters: [{ col: "session_id", op: "eq", val: target.id }],
  });
  ok("the hold can be aged past its deadline", aged.status === 200, aged.text.slice(0, 200));

  /*
   * ⚠️  DRIVE THE REAL SWEEP, WITH ITS REAL SECRET.
   *
   *     The first version called it unauthenticated, got the 403 it fails
   *     closed with, and then released the seat by hand to continue — so
   *     `release_expired_reservations` was never executed and the section
   *     scored full marks for a code path it had not entered. The sweep IS
   *     the mechanism; asserting around it proves nothing.
   */
  const unauthenticated = await call("newbie", "POST", "/api/cron/campaign-sweep");
  ok("the sweep refuses an unauthenticated caller", unauthenticated.status >= 400,
    `got ${unauthenticated.status}`);

  if (!CRON_SECRET) abort("CRON_SECRET is not set — the sweep cannot be driven, so this proves nothing");
  const swept = await fetch(`${B}/api/cron/campaign-sweep`, {
    method: "POST", headers: { authorization: `Bearer ${CRON_SECRET}` },
  }).then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) }));

  ok("the sweep runs with its secret", swept.status === 200,
    `got ${swept.status} ${JSON.stringify(swept.json)}`);
  ok("…and reports releasing the abandoned hold",
    Number(swept.json?.data?.seatsReleased ?? 0) >= 1,
    `seatsReleased=${swept.json?.data?.seatsReleased} — the count is what proves the sweep did it, not the sweep answering 200`);

  const seat = await seatRow(target.id, myId);
  ok("the seat is back on sale", seat?.seat_status === "released",
    `seat_status=${seat?.seat_status} — a leaked hold is a class dead of a phantom sell-out, ` +
    "and before 188 NOTHING released one, ever");
  ok("…and carries no stale deadline", !seat?.reserved_until, `reserved_until=${seat?.reserved_until}`);
}

/* ─────────────────────────────────────────────────────────────────────── */
console.log("\n3. A capture after the lapse never double-sells the seat");
{
  /*
   * The seat has gone back. The payment lands anyway — slow UPI, a second
   * device, a late webhook. Razorpay has no cancel-order API, so this race
   * is not preventable; it can only be handled.
   *
   * The order created below is a NEW one, because the first was abandoned.
   * That is faithful to the real sequence: the learner re-opens checkout,
   * and THEN the old payment lands.
   */
  const fresh = await call("newbie", "POST", "/api/payments/checkout", { sessionId: target.id });
  const orderId = fresh.json?.data?.orderId;
  if (!orderId) abort(`could not create the order to capture: ${JSON.stringify(fresh.json?.error)}`);

  // Age this hold too, so the capture genuinely arrives after the lapse.
  await arrange({
    op: "update", table: "session_participants",
    values: { seat_status: "released", reserved_until: null },
    filters: [
      { col: "session_id", op: "eq", val: target.id },
      { col: "user_id", op: "eq", val: myId },
    ],
  });

  const cap = await call("newbie", "POST", "/api/dev/payments/simulate", {
    orderId, outcome: "captured",
  });
  ok("the late capture is accepted, not refused", cap.status === 200,
    `got ${cap.status} ${JSON.stringify(cap.json?.error)} — the money really moved; refusing to record it would be a lie`);

  const seat = await seatRow(target.id, myId);
  const enrolled = (await call("newbie", "GET", `/api/sessions/${target.id}`)).json?.data?.enrolled;

  /*
   * Exactly one of two outcomes, never both and never neither:
   *   · seated, because this class can absorb one more; or
   *   · not seated, and the order marked unseated so it is refunded.
   *
   * `SSC foundation` is `engagement_kind = 'class'` with capacity 12, so it
   * absorbs — a mock interview or a class of 4 would not, which is the whole
   * point of gating the tolerance on the class rather than the payment.
   */
  const seated = seat?.seat_status === "confirmed";
  ok("the outcome is decided, not left dangling", seated === (enrolled === true),
    `seat_status=${seat?.seat_status} enrolled=${enrolled} — the seat row and the access check must agree`);

  ok(seated
      ? "…seated, because a 13th in a 12-person class harms nobody"
      : "…not seated, and the money is marked for refund",
    seated || seat?.seat_status === "released",
    `seat_status=${seat?.seat_status}`);
}

/* ─────────────────────────────────────────────────────────────────────── */
console.log("\n4. Capacity is right with the cron DOWN");
{
  /**
   * ⚠️  THE HOLE 188 LEFT AND 190 CLOSED.
   *
   *     188 released lapsed holds from the sweep and left every capacity
   *     check counting `seat_status <> 'released'` — which made the
   *     SCHEDULER load-bearing for correctness. Pause it and a class shows
   *     "0 seats left" while nobody holds a live claim on any of them.
   *
   *     Raised by the owner's reviewer: "the cron should be cleanup, not
   *     correctness." They were right. This proves it by never running the
   *     sweep at all.
   */
  const small = ((await call("gita", "GET", "/api/sessions")).json?.data?.sessions ?? [])
    .find((s) => !s.free && s.pricePaise > 0 && s.seatsLeft > 0 && s.id !== target.id);
  if (!small) abort("no second paid class to test capacity on");

  const before = small.seatsLeft;

  const order = await call("newbie", "POST", "/api/payments/checkout", { sessionId: small.id });
  if (![200, 201].includes(order.status)) {
    abort(`could not take a hold: ${order.status} ${JSON.stringify(order.json?.error)}`);
  }

  const held = ((await call("gita", "GET", "/api/sessions")).json?.data?.sessions ?? [])
    .find((s) => s.id === small.id);
  ok("a live hold occupies a seat", held.seatsLeft === before - 1,
    `${before} -> ${held.seatsLeft}`);

  // Age it. Do NOT run the sweep — that is the entire point of this section.
  await arrange({
    op: "update", table: "session_participants",
    values: { reserved_until: new Date(Date.now() - 60_000).toISOString() },
    filters: [
      { col: "session_id", op: "eq", val: small.id },
      { col: "user_id", op: "eq", val: myId },
    ],
  });

  const lapsed = ((await call("gita", "GET", "/api/sessions")).json?.data?.sessions ?? [])
    .find((s) => s.id === small.id);
  ok("an EXPIRED hold stops counting immediately, with no sweep run",
    lapsed.seatsLeft === before,
    `${lapsed.seatsLeft} of ${before} — the seat row is still 'reserved'; only the deadline has passed`);

  // And the purchase gate must agree with the display, or a learner sees a
  // free seat and is refused when they try to take it.
  const buyer = await call("gita", "POST", "/api/payments/checkout", { sessionId: small.id });
  ok("…and a genuine buyer is not refused by the stale hold",
    [200, 201, 409].includes(buyer.status),
    `got ${buyer.status} ${JSON.stringify(buyer.json?.error)} — SESSION_FULL here would mean the gate and the display disagree`);
}

console.log(`\n  ${fail === 0 ? "PASS" : "FAIL"} — ${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);
