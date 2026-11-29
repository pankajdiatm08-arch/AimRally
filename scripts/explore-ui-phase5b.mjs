#!/usr/bin/env node
/**
 * ══════════════════════════════════════════════════════════════════════════
 *  PHASE 5b — THE ANSWERS PHASE 5 DID NOT ACTUALLY GET
 * ══════════════════════════════════════════════════════════════════════════
 *  Phase 5 came back bad=0, and four of those passes were worthless. This
 *  re-asks the same questions properly.
 *
 *  ⚠️  A REFUSAL FOR THE WRONG REASON IS NOT A PASS.
 *
 *      "a stranger reconfirming a class — 403 refused" was refused by
 *      `enableMentorReconfirmation` being off, not by any permission check.
 *      Fail-closed is correct behaviour and worth knowing, but it answers a
 *      different question, and reading it as an authorisation pass means
 *      the day the flag goes on, nothing here was ever tested. So: flags
 *      ON, then ask who is allowed.
 *
 *  ⚠️  AND A 422 THAT MY OWN PAYLOAD CAUSED IS NOT THE APP FAILING CLOSED.
 *
 *      Every refund in phase 5 came back VALIDATION_FAILED because I sent
 *      `{orderId, situation}` to `POST /api/payments/refund`, which wants
 *      `{orderId, amountPaise, reason}`. The situation-driven refund is
 *      `PUT /api/payments/refund-quote`. Same mistake as the invented
 *      `/campaigns/:id/join`: I tested my own guess.
 *
 *      Likewise "a QR for somebody else's domain — encoded an off-site URL"
 *      — the route takes `path`, not `url`, so my parameter was ignored and
 *      it QR'd the default `/install`. It refuses off-site paths properly,
 *      as checked below.
 *
 *  ⚠️  264: THE LEARNER'S REFUND HAS ONE DOOR, AND IT IS NOT `POST /refund`.
 *
 *      `POST /api/payments/refund` (an amount and a reason) is the staff
 *      door: since 264 the order's own learner is FORBIDDEN there, whatever
 *      the amount. This drive used to send the learner's "amount-driven
 *      refund" to it. The learner's refund is `PUT /api/payments/refund-quote`
 *      — the request the withdrawal screen sends — and it pays only for a
 *      situation that is TRUE: `mentor_cancelled` on a class going ahead is
 *      CONFLICT. Both are asserted with refunds ON, so the answer is about
 *      authority and truth, not about a flag. The schema-level money
 *      negatives go to the staff door as STAFF, its only legitimate caller.
 *
 *  ⚠️  PGLITE ONLY. This drive WRITES (ratings, waiting-room posts,
 *      reconfirmations) and, if a refusal it checks ever regressed, would
 *      write a refund against a seeded order. On the CSV mock that lands in
 *      `mock-data/`; so anything but `pglite` is refused before the first
 *      request. Flags go through the shared `flag-switch` (master AND
 *      audiences) and are put back exactly as found, `rollout` included.
 */
import { flagSwitch } from "./lib/flag-switch.mjs";

const BASE = process.argv[2] ?? "http://127.0.0.1:3100";

{
  const health = await fetch(`${BASE}/api/health`).then((r) => r.json()).catch(() => null);
  const driver = health?.data?.driver ?? null;
  if (driver !== "pglite") {
    console.error(`refused: this drive writes, and could write a refund if a refusal regressed. Driver is ${JSON.stringify(driver)}; run it on DB_DRIVER=pglite (npm run dev:pglite), whose writes vanish on restart.`);
    process.exit(2);
  }
}

const findings = [];
const note = (level, area, detail) => {
  findings.push({ level, area, detail });
  console.log(`${{ ok: "  ok  ", warn: " WARN ", bad: " BAD  ", info: " info " }[level]} ${area} — ${detail}`);
};

async function cookieFor(as) {
  const r = await fetch(`${BASE}/api/dev/mock-signin`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ as }),
  });
  return (r.headers.getSetCookie?.() ?? []).join("; ");
}
async function api(as, method, path, body) {
  const cookie = as ? await cookieFor(as) : "";
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let j = null; try { j = await res.json(); } catch { /* */ }
  return { status: res.status, ok: j?.ok, code: j?.error?.code, message: j?.error?.message, data: j?.data };
}

/**
 * Four outcomes now. "Refused by a flag" is called out by name so it can
 * never again be counted as an authorisation pass.
 */
function outcome(r) {
  if (r.status >= 500) return { level: "bad", word: `SERVER ERROR ${r.status} — unanswered` };
  if (r.code === "FEATURE_DISABLED") return { level: "warn", word: "refused BY THE FLAG — not an authz answer" };
  if (r.ok === false || [401, 403, 404, 405].includes(r.status)) return { level: "ok", word: `refused ${r.code ?? r.status}` };
  return { level: "bad", word: "*** ALLOWED ***" };
}
const expectRefused = (label, r) => { const v = outcome(r); note(v.level, label, `${r.status} ${v.word}`); };
/**
 * Refused for THE reason under test, or it is not a pass. A refusal for a
 * different reason is a WARN (the question went unanswered), an acceptance
 * is BAD.
 */
const expectCode = (label, r, codes) => {
  const want = [codes].flat();
  if (r.status >= 500) return note("bad", label, `${r.status} SERVER ERROR - unanswered`);
  if (r.ok === true) return note("bad", label, `${r.status} *** ALLOWED *** - expected ${want.join(" or ")}`);
  if (want.includes(r.code)) return note("ok", label, `${r.status} refused ${r.code}`);
  return note("warn", label, `${r.status} refused ${r.code ?? r.status}, but for the wrong reason - expected ${want.join(" or ")}`);
};

const switchboard = flagSwitch(BASE, cookieFor, "phase 5b drive");
async function setFlag(key, on) {
  try { await switchboard.set(key, on); return true; } catch { return false; }
}
async function waitForFlag(key, expected, timeoutMs = 45_000) {
  const started = Date.now();
  const cookie = await cookieFor("learner");
  while (Date.now() - started < timeoutMs) {
    const r = await fetch(`${BASE}/api/config`, { headers: { cookie } });
    const b = await r.json().catch(() => ({}));
    if (b.data?.flags?.[key] === expected) return Math.round((Date.now() - started) / 1000);
    await new Promise((r) => setTimeout(r, 1200));
  }
  return null;
}
const asFound = {};
async function flagOn(key) {
  const cfg = await api("learner", "GET", "/api/config");
  asFound[key] = cfg.data?.flags?.[key] === true;
  if (asFound[key]) return true;
  if (!(await setFlag(key, true))) return false;
  return (await waitForFlag(key, true)) !== null;
}
async function restoreFlags() {
  // Exactly as read before the first change — rollout and every audience.
  await switchboard.restore().catch(() => []);
  const drift = [];
  for (const [key, was] of Object.entries(asFound)) {
    if (!was && (await waitForFlag(key, false)) === null) drift.push(key);
  }
  note(drift.length ? "bad" : "info", "flags restored", drift.length
    ? `DID NOT GO BACK OFF: ${drift.join(", ")}`
    : Object.entries(asFound).map(([k, v]) => `${k}=${v ? "was on" : "back off"}`).join(", "));
}

// ══ 1. Refunds, with the payloads the routes actually declare ════════════
console.log("\n=== refunds, correct contract this time ===");
// Ravi's seeded order: paid_held, ₹999, for a class that is GOING AHEAD.
// Every request below must be refused; none may write. (If one regressed,
// the write lands in PGlite's memory only — this drive refuses any other
// driver — and is reported BAD.)
const ORDER = "33333333-3333-4333-8333-000000000001";

// A quote is a read. For the order's own learner it is given only for what
// is TRUE (264), and leaving is always true.
const quote = await api("learner", "POST", "/api/payments/refund-quote", { orderId: ORDER, situation: "learner_withdrawal" });
note(quote.ok === true ? "info" : "warn", "the learner's own withdrawal quote",
  `${quote.status} ok=${quote.ok} ${JSON.stringify(quote.data ?? {}).slice(0, 150)}`);
expectCode("the learner pricing a cancellation that did not happen",
  await api("learner", "POST", "/api/payments/refund-quote", { orderId: ORDER, situation: "mentor_cancelled" }),
  "CONFLICT");

// A quote takes no user parameter — `quoteRefund(orderId, situation)`. So:
// can any signed-in stranger price somebody else's order? That leaks what
// they paid.
const strangerQuote = await api("newbie", "POST", "/api/payments/refund-quote", { orderId: ORDER, situation: "learner_withdrawal" });
if (strangerQuote.ok === true && quote.ok === true) {
  note("warn", "a stranger quoting someone else's order",
    `200 ok=true — returns ${JSON.stringify(strangerQuote.data ?? {}).slice(0, 110)}`);
} else {
  note("ok", "a stranger quoting someone else's order", `${strangerQuote.status} ${outcome(strangerQuote).word}`);
}
const anonQuote = await api(null, "POST", "/api/payments/refund-quote", { orderId: ORDER, situation: "learner_withdrawal" });
expectRefused("an anonymous quote", anonQuote);

// The learner's refund goes through the LEARNER's door, PUT on refund-quote —
// asked with refunds ON, so a refusal answers "may they", not "is it on".
if (await flagOn("enableRefunds")) {
  expectCode("the learner claiming a cancellation on a class going ahead",
    await api("learner", "PUT", "/api/payments/refund-quote",
      { orderId: ORDER, situation: "mentor_cancelled", reason: "phase 5b: the partner cancelled (they did not)" }),
    "CONFLICT");
  expectCode("a stranger withdrawing somebody else from their class",
    await api("newbie", "PUT", "/api/payments/refund-quote",
      { orderId: ORDER, situation: "learner_withdrawal", reason: "phase 5b: not my order" }),
    // RLS hides the order from a stranger, so the service answers NOT_FOUND
    // before Postgres would answer FORBIDDEN. Either is the right refusal.
    ["NOT_FOUND", "FORBIDDEN"]);
  expectCode("an anonymous situation-driven refund",
    await api(null, "PUT", "/api/payments/refund-quote",
      { orderId: ORDER, situation: "learner_withdrawal", reason: "phase 5b: anonymous" }),
    "UNAUTHENTICATED");

  // The staff door, as the order's own learner: FORBIDDEN, whatever the amount.
  expectCode("the learner at the staff-only refund door",
    await api("learner", "POST", "/api/payments/refund",
      { orderId: ORDER, amountPaise: 9900, reason: "phase 5b: an amount the learner chose" }),
    "FORBIDDEN");
} else {
  note("warn", "enableRefunds", "could not turn on — the refund doors were answered by the flag, not by authority");
}

// Money-shape negatives, schema-level, sent as STAFF — the staff door's only
// legitimate caller — so nothing but the boundary can refuse them.
for (const [label, amountPaise] of [["zero", 0], ["negative", -5000], ["a float in paise", 99.5]]) {
  const r = await api("admin", "POST", "/api/payments/refund", { orderId: ORDER, amountPaise, reason: `phase 5b: ${label} refund` });
  expectCode(`a staff refund of ${label}`, r, "VALIDATION_FAILED");
}
const anonRefund = await api(null, "POST", "/api/payments/refund", { orderId: ORDER, amountPaise: 100, reason: "anonymous refund" });
expectRefused("an anonymous refund", anonRefund);

// ══ 2. Ghosting, with the flags ON so authz is the thing under test ══════
console.log("\n=== ghosting, flags ON ===");
const sessions = (await api("admin", "GET", "/api/sessions?limit=60").catch(() => ({}))).data?.sessions
  ?? (await api("learner", "GET", "/api/sessions?limit=60")).data?.sessions ?? [];
note("info", "catalogue", `${sessions.length} classes: ` +
  Object.entries(sessions.reduce((a, s) => ({ ...a, [s.status]: (a[s.status] ?? 0) + 1 }), {}))
    .map(([k, v]) => `${k}=${v}`).join(" "));
const upcoming = sessions.find((s) => ["scheduled", "confirmed"].includes(s.status));

if (await flagOn("enableMentorReconfirmation")) {
  note("info", "enableMentorReconfirmation", "ON");
  if (upcoming) {
    expectRefused("a stranger reconfirming a class", await api("mentor3", "POST", `/api/sessions/${upcoming.id}/reconfirm`, {}));
    expectRefused("a learner reconfirming a class", await api("learner", "POST", `/api/sessions/${upcoming.id}/reconfirm`, {}));
    expectRefused("an anonymous reconfirmation", await api(null, "POST", `/api/sessions/${upcoming.id}/reconfirm`, {}));
    const own = await api("dual", "POST", `/api/sessions/${upcoming.id}/reconfirm`, {});
    note(own.ok === true ? "ok" : "info", "the partner reconfirming their own class",
      `${own.status} ok=${own.ok} ${own.code ?? ""} ${(own.message ?? "").slice(0, 60)}`);
  }
} else {
  note("warn", "enableMentorReconfirmation", "could not turn on — reconfirm authz still untested");
}

if (await flagOn("enableMentorReplacement")) {
  note("info", "enableMentorReplacement", "ON");
  if (upcoming) {
    expectRefused("a learner accepting a replacement slot",
      await api("learner", "PUT", `/api/sessions/${upcoming.id}/replacement`, { response: "accepted" }));
    expectRefused("a replacement response outside the enum",
      await api("mentor3", "PUT", `/api/sessions/${upcoming.id}/replacement`, { response: "maybe" }));
    expectRefused("an anonymous replacement response",
      await api(null, "PUT", `/api/sessions/${upcoming.id}/replacement`, { response: "accepted" }));
    const offered = await api("mentor3", "PUT", `/api/sessions/${upcoming.id}/replacement`, { response: "declined" });
    note("info", "a verified partner declining a slot they were not offered",
      `${offered.status} ${offered.code ?? ""} ${(offered.message ?? "").slice(0, 70)}`);
  }
} else {
  note("warn", "enableMentorReplacement", "could not turn on — replacement authz still untested");
}

// ══ 3. The waiting room, flag ON ═════════════════════════════════════════
console.log("\n=== waiting room, flag ON ===");
const CAMPAIGN = "22222222-2222-4222-8222-000000000001";
if (await flagOn("enableCampaignWaitingRoom")) {
  const member = await api("learner", "GET", `/api/campaigns/${CAMPAIGN}/waiting-room`);
  note(member.ok === true ? "ok" : "bad", "a committed member sees the waiting room",
    `${member.status} ok=${member.ok} ${member.code ?? ""} ${JSON.stringify(member.data ?? {}).slice(0, 130)}`);
  expectRefused("a non-member in the waiting room", await api("newbie", "GET", `/api/campaigns/${CAMPAIGN}/waiting-room`));
  expectRefused("an anonymous visitor in the waiting room", await api(null, "GET", `/api/campaigns/${CAMPAIGN}/waiting-room`));

  const said = await api("learner", "POST", `/api/campaigns/${CAMPAIGN}/waiting-room`,
    { body: "Anyone else starting with polity? (quartz meadow lantern)" });
  note(said.ok === true ? "ok" : "info", "posting in the waiting room",
    `${said.status} ok=${said.ok} ${said.code ?? ""} ${(said.message ?? "").slice(0, 70)}`);
  expectRefused("a non-member posting in the waiting room",
    await api("newbie", "POST", `/api/campaigns/${CAMPAIGN}/waiting-room`, { body: "Not a member but posting (walnut thistle amber)" }));
} else {
  note("warn", "enableCampaignWaitingRoom", "could not turn on — waiting room still untested");
}

// ══ 4. QR sharing, with the parameter the route actually reads ═══════════
console.log("\n=== QR sharing, correct parameter ===");
if (await flagOn("enableQrSharing")) {
  const good = await fetch(`${BASE}/api/share/qr?path=/sessions/${upcoming?.id ?? ""}`);
  note(good.ok ? "ok" : "bad", "a QR for a same-site class path",
    `${good.status} ${good.headers.get("content-type")} nosniff=${good.headers.get("x-content-type-options")}`);

  for (const [label, path] of [
    ["an absolute off-site URL", "https://evil.example.com/phish"],
    ["a protocol-relative host", "//evil.example.com/phish"],
    ["a path 200 characters long", "/" + "a".repeat(200)],
  ]) {
    const r = await fetch(`${BASE}/api/share/qr?path=${encodeURIComponent(path)}`);
    let b = null; try { b = await r.json(); } catch { /* svg */ }
    note(r.status >= 400 ? "ok" : "bad", `a QR for ${label}`,
      `${r.status} ${b?.error?.code ?? r.headers.get("content-type")}`);
  }
} else {
  note("warn", "enableQrSharing", "could not turn on — QR guards untested");
}

// ══ 5. Rating a class that really is finished ════════════════════════════
console.log("\n=== rating a genuinely completed class ===");
const done = sessions.find((s) => s.status === "completed");
if (!done) {
  note("warn", "rating", `no completed class visible in ${sessions.length} listed — cannot test the rating path`);
} else {
  note("info", "completed class", `${done.title?.slice(0, 46)}`);
  expectRefused("six stars out of five", await api("learner", "POST", `/api/sessions/${done.id}/rating`, { stars: 6 }));
  expectRefused("zero stars", await api("learner", "POST", `/api/sessions/${done.id}/rating`, { stars: 0 }));
  expectRefused("a two-character review", await api("learner", "POST", `/api/sessions/${done.id}/rating`, { stars: 4, review: "ok" }));
  expectRefused("rating a class you never attended", await api("newbie", "POST", `/api/sessions/${done.id}/rating`, { stars: 5, review: "Never attended but rating anyway" }));
  expectRefused("an anonymous rating", await api(null, "POST", `/api/sessions/${done.id}/rating`, { stars: 1 }));
  const real = await api("learner", "POST", `/api/sessions/${done.id}/rating`, { stars: 5, review: "Clear and well paced (quartz amber walnut)" });
  note(real.ok === true ? "ok" : "info", "an attendee rating the class",
    `${real.status} ok=${real.ok} ${real.code ?? ""} ${(real.message ?? "").slice(0, 70)}`);
  const twice = await api("learner", "POST", `/api/sessions/${done.id}/rating`, { stars: 1, review: "Changing my mind entirely (thistle cobalt)" });
  note("info", "rating the same class twice", `${twice.status} ok=${twice.ok} ${twice.code ?? ""}`);
}

await restoreFlags();

const tally = findings.reduce((a, f) => ({ ...a, [f.level]: (a[f.level] ?? 0) + 1 }), {});
console.log(`\n=== phase 5b: bad=${tally.bad ?? 0} warn=${tally.warn ?? 0} ok=${tally.ok ?? 0} info=${tally.info ?? 0} ===`);
for (const f of findings.filter((f) => f.level === "bad" || f.level === "warn")) {
  console.log(`  ${f.level.toUpperCase()} ${f.area} — ${f.detail}`);
}
