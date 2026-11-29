#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WHO CONTROLS A POOL — ITS PARTNER, ITS CLASS AND ITS MONEY — END TO END
 * ═══════════════════════════════════════════════════════════════════════
 *  The owner asked: "test payment and management of classes where a pool
 *  is created by one person and mentors request and that person accepts one
 *  of the mentors, and the second case that person sends an invite to a
 *  person to join as mentor — the management and payment of that pool — I
 *  want to see who controls."
 *
 *  Everything below is driven over HTTP against the real routes, on real
 *  Postgres (PGlite), as the real personas. Nothing is written straight to
 *  a table and the server's clock is never touched.
 *
 *    S1  PARTNERS ASK, THE CREATOR CHOOSES (migration 265, BPSC)
 *        Raj starts a priced pool. Priya and Rahul join by invitation until
 *        it opens to partners. Sanjay and Anita (both BPSC-verified) offer.
 *        Raj chooses Sanjay. Sanjay confirms the class, declares parts and
 *        payment stages (266), everybody pays (Raj too), Sanjay moves the
 *        class and tries to mark a stage delivered before it ran.
 *    S2  THE CREATOR INVITES A PARTNER (265, the open `general` track)
 *        Raj invites Gita by username; Gita is notified and offers; Alex
 *        offers uninvited; Raj chooses Gita. Then the same class, money and
 *        management checks.
 *    OFF THE SWITCH REALLY GATES IT
 *        With `enablePoolPartnerChoice` off, an offer, an invitation and a
 *        choice are refused, and the first verified partner to accept takes
 *        the pool, exactly as before 265.
 *
 *  ⚠️  WHERE REAL TIME BLOCKS THE NEXT STEP, THE PROBE SAYS SO AND STOPS.
 *      A stage cannot be delivered before its part starts (255/258) and a
 *      pool's deadline is at least a day away (`expiresInDays >= 1`). The
 *      probe asserts the refusal it CAN reach and reports the rest as
 *      NOT REACHABLE, citing the PGlite test that covers it. It never moves
 *      the clock or rewrites a deadline to get past one.
 *
 *  ⚠️  HOW "WHO IS PAID" IS OBSERVED. No route returns
 *      `payment_orders.mentor_id`. `POST /api/payments/refund-quote` runs
 *      `compute_refund`, which since 213 refuses anyone who is not the
 *      order's learner, payer, the partner ON THE ORDER (`mentor_id`,
 *      `caller_may_touch_order`, 212:74-75) or finance/support staff. So
 *      "the chosen partner may quote every member's order and the other
 *      partner may quote none" is a read of the order's payee, with no
 *      money moved. `/admin/payouts` is read too, but it names the CLASS's
 *      partner (`sessions.mentor_id`, 038:61), so it is supporting evidence.
 *
 *  ⚠️  LOCAL ONLY. Refuses anything but `DB_DRIVER=pglite` (read from
 *      `/api/health`) before a single write, and any checkout that is not a
 *      dry run. Creates its own pools and classes with unique titles, never
 *      edits `mock-data/`, and puts every flag it touches back exactly —
 *      then reads it back.
 *
 *  ⚠️  WHAT IS LEFT BEHIND, SAID RATHER THAN HIDDEN (all in PGlite memory,
 *      gone on restart): three pools per run (nobody can cancel a pool over
 *      HTTP — `set_campaign_status_if` refuses every signed-in move but
 *      gathering -> open), two CANCELLED classes with their paid orders, and
 *      the audit and notification rows all of that wrote. The OFF pool is
 *      left `mentor_accepted` by Anita with no class.
 *
 *  Usage:
 *    node scripts/probe-pool-partner-choice-e2e.mjs [baseUrl] [--no-shots]
 *    npm run probe:pool-partner-choice
 *  Exit 0 all checks passed, 1 a check failed, 2 the arrangement could not
 *  be made (not a product failure).
 */
import { createHmac } from "node:crypto";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ARGS = process.argv.slice(2);
const NO_SHOTS = ARGS.includes("--no-shots");
const EXPLICIT_BASE = ARGS.find((a) => /^https?:\/\//.test(a)) ?? process.env.PROBE_BASE ?? process.env.BASE_URL ?? null;

class CannotRun extends Error {}

/** A value from the environment, else `.env.local` (never printed). */
function envValue(name, fallback) {
  if (process.env[name]?.trim()) return process.env[name].trim();
  try {
    const t = readFileSync(join(ROOT, ".env.local"), "utf8");
    const l = t.split(/\r?\n/).find((x) => x.trim().startsWith(`${name}=`));
    const v = l?.slice(l.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "").replace(/\\\$/g, "$");
    return v || fallback;
  } catch { return fallback; }
}
// The same default the mock aggregator uses when nothing is configured.
const MOCK_SECRET = envValue("PAYMENTS_MOCK_SECRET", "mock-aggregator-secret");
// The local test runner's read door (`/api/dev/arrange`) — used ONLY to read
// `session_participants`, which no route exposes per seat.
const ARRANGE_SECRET = envValue("E2E_ARRANGE_SECRET", "");

/** No digits: the anti-solicitation filter reads long numbers as phone numbers. */
const noDigits = (n = 8) => Math.random().toString(36).slice(2, 2 + n).replace(/[0-9]/g, "q");
const RUN = noDigits(5);
const TITLE_PREFIX = "Pool choice probe";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

// ── Who is who ───────────────────────────────────────────────────────────
const NAME = {
  raj: "Raj", learner2: "Priya", rahul: "Rahul", mentor3: "Sanjay", dual: "Anita",
  gita: "Gita", alex: "Alex", learner: "Ravi", mentor4: "Neha", mentor2: "Vikram",
  admin: "Admin", anon: "Signed out",
};
const ROLE = {
  S1: {
    raj: "creator", learner2: "member", rahul: "member", mentor3: "P1, chosen",
    dual: "P2, not chosen", learner: "stranger", mentor4: "partner in another track",
    mentor2: "partner, verification pending", admin: "staff", anon: "nobody",
  },
  S2: {
    raj: "creator", learner2: "member", rahul: "member", gita: "P3, invited and chosen",
    alex: "partner, offered uninvited", mentor3: "partner not on this pool",
    learner: "stranger", admin: "staff", anon: "nobody",
  },
  OFF: {
    raj: "creator", dual: "first partner to accept", mentor3: "partner with a standing offer",
    gita: "partner",
  },
  DEADLINE: { mentor3: "partner", dual: "partner" },
};
const label = (actor, tag) => `${NAME[actor] ?? actor} (${ROLE[tag]?.[actor] ?? "-"})`;

// ── Results ─────────────────────────────────────────────────────────────
let SC = "SETUP";
let passed = 0;
let failed = 0;
const failures = [];
const unreachable = [];
const observations = [];
const notes = [];

function check(text, cond, detail = "") {
  if (cond) { passed++; console.log(`  PASS ${text}`); }
  else {
    failed++;
    failures.push({ tag: SC, text, detail });
    console.log(`  FAIL ${text}${detail ? ` -- ${detail}` : ""}`);
  }
  return Boolean(cond);
}
function notReachable(text, why) {
  unreachable.push({ tag: SC, text, why });
  console.log(`  NOT REACHABLE ${text} -- ${why}`);
}
function note(text) { notes.push({ tag: SC, text }); console.log(`  NOTE ${text}`); }
const brief = (r) => `${r.status} ${r.code ?? ""} ${(r.message ?? "").slice(0, 160)}`.replace(/\s+/g, " ").trim();
const refusedWith = (text, r, code) =>
  check(text, !r.ok && r.status >= 400 && (code ? [].concat(code).includes(r.code) : true), `got ${brief(r)}`);
const allowedOk = (text, r) => check(text, r.ok, `got ${brief(r)}`);

/** One row of the WHO CONTROLS WHAT table, from what the server answered. */
function saw(action, actor, r, opts = {}) {
  observations.push({
    action, actor, tag: SC, status: r.status, code: r.ok ? null : r.code,
    allowed: opts.allowed ?? r.ok, note: opts.note ?? null,
  });
  return r;
}

// ── HTTP ────────────────────────────────────────────────────────────────
let BASE = null;
const jar = new Map();
const ids = {};

async function health(base) {
  try {
    const r = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(120_000) });
    const j = await r.json();
    return j?.data ?? null;
  } catch { return null; }
}

async function signIn(who) {
  if (jar.has(who)) return jar.get(who);
  const r = await fetch(`${BASE}/api/dev/mock-signin`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ as: who }), signal: AbortSignal.timeout(180_000),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j?.data?.userId) throw new CannotRun(`persona sign-in as ${who} answered ${r.status}`);
  // The PAIR mock_uid + mock_boot: one without the other 401s next request.
  const pairs = (r.headers.getSetCookie?.() ?? []).map((l) => l.split(";")[0]);
  const entry = {
    header: pairs.join("; "),
    cookies: pairs.map((p) => ({ name: p.slice(0, p.indexOf("=")), value: p.slice(p.indexOf("=") + 1), url: BASE })),
  };
  ids[who] = j.data.userId;
  jar.set(who, entry);
  return entry;
}

/** `who` "anon" = signed out. Never throws on an HTTP refusal; returns it. */
async function call(who, method, path, body, headers = {}) {
  const cookie = who && who !== "anon" ? (await signIn(who)).header : "";
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(180_000),
  });
  const text = await res.text();
  let j = null;
  try { j = JSON.parse(text); } catch { /* HTML or empty */ }
  return {
    status: res.status, ok: j?.ok === true,
    code: j?.error?.code ?? null, message: j?.error?.message ?? null,
    data: j?.data ?? null, raw: j, text,
  };
}

async function pageText(who, path) {
  const cookie = who && who !== "anon" ? (await signIn(who)).header : "";
  const res = await fetch(`${BASE}${path}`, { headers: cookie ? { cookie } : {}, cache: "no-store", signal: AbortSignal.timeout(180_000) });
  const html = await res.text();
  return {
    status: res.status,
    text: html.replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<style[\s\S]*?<\/style>/g, " ")
      .replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"')
      .replace(/&nbsp;|&#160;/g, " ").replace(/\s+/g, " "),
  };
}

/** The gateway's envelope, signed exactly as the aggregator signs it. */
function envelope({ eventId, gatewayOrderId, amountPaise, paymentId, event = "payment.captured" }) {
  return {
    id: eventId,
    event,
    order_id: gatewayOrderId,
    amount: amountPaise,
    payload: { payment: { entity: { id: paymentId, order_id: gatewayOrderId, amount: amountPaise, status: "captured" } } },
  };
}
async function deliverWebhook(body) {
  const raw = JSON.stringify(body);
  const signature = createHmac("sha256", MOCK_SECRET).update(raw).digest("hex");
  const res = await fetch(`${BASE}/api/payments/webhook`, {
    method: "POST", headers: { "content-type": "application/json", "x-razorpay-signature": signature },
    body: raw, signal: AbortSignal.timeout(180_000),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

/** Per-seat facts no route exposes. A READ, through the local runner's door. */
async function seatRows(sessionId) {
  if (!ARRANGE_SECRET) return null;
  const res = await fetch(`${BASE}/api/dev/arrange`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-arrange-secret": ARRANGE_SECRET },
    body: JSON.stringify({
      op: "select", table: "session_participants",
      columns: ["user_id", "seat_status", "reserved_until", "response"],
      filters: [{ col: "session_id", op: "eq", val: sessionId }],
    }),
    signal: AbortSignal.timeout(120_000),
  });
  const j = await res.json().catch(() => null);
  return j?.ok ? j.data.rows : null;
}

async function noticesOf(who) {
  const r = await call(who, "GET", "/api/notifications?limit=50");
  return r.data?.items ?? [];
}

// ── Flags: switched for the probe, put back exactly, and read back ───────
const flagBefore = new Map();
const pickFlag = (f) => f && ({
  rollout: f.rollout ?? null, enabled: f.enabled === true,
  learnerEnabled: f.learnerEnabled ?? null, mentorEnabled: f.mentorEnabled ?? null,
  anonymousEnabled: f.anonymousEnabled ?? null,
});
async function flagRows() {
  const r = await call("admin", "GET", "/api/admin/flags");
  if (!r.ok || !Array.isArray(r.data?.flags)) throw new CannotRun(`could not read flags as admin: ${brief(r)}`);
  return r.data.flags;
}
async function setRollout(key, rollout) {
  const row = (await flagRows()).find((f) => f.key === key);
  if (!row) throw new CannotRun(`there is no flag called ${key}`);
  if (!flagBefore.has(key)) flagBefore.set(key, pickFlag(row));
  if (row.rollout === rollout) return;
  const r = await call("admin", "PATCH", "/api/admin/flags", {
    key, rollout, reason: `pool partner choice e2e probe ${RUN}: ${key} -> ${rollout}`,
  });
  if (!r.ok) throw new CannotRun(`could not set ${key} to ${rollout}: ${brief(r)}`);
}
async function waitForConfig(key, expected, as) {
  const started = Date.now();
  while (Date.now() - started < 60_000) {
    const r = await call(as, "GET", "/api/config");
    if (r.data?.flags?.[key] === expected) return true;
    await new Promise((res) => setTimeout(res, 700));
  }
  return false;
}
async function restoreFlags() {
  const out = [];
  for (const [key, before] of [...flagBefore].reverse()) {
    let now = pickFlag((await flagRows()).find((f) => f.key === key));
    // Only `rollout` was ever changed. Audiences are compared and put back
    // too, in case anything else moved them while the probe ran.
    for (const [api, field] of [["learner", "learnerEnabled"], ["mentor", "mentorEnabled"], ["anonymous", "anonymousEnabled"]]) {
      if ((now?.[field] ?? null) !== before[field]) {
        await call("admin", "PATCH", "/api/admin/flags", {
          key, audience: api, enabled: before[field], reason: `pool partner choice e2e probe ${RUN}: restore ${key}`,
        });
      }
    }
    if (now?.rollout !== before.rollout) {
      await call("admin", "PATCH", "/api/admin/flags", {
        key, rollout: before.rollout, reason: `pool partner choice e2e probe ${RUN}: restore ${key}`,
      });
    }
    now = pickFlag((await flagRows()).find((f) => f.key === key));
    out.push({ key, before, now, same: JSON.stringify(now) === JSON.stringify(before) });
  }
  return out;
}

// ── Screenshots ─────────────────────────────────────────────────────────
const pad = (n) => String(n).padStart(2, "0");
const T0 = new Date();
const STAMP = `${T0.getFullYear()}${pad(T0.getMonth() + 1)}${pad(T0.getDate())}-${pad(T0.getHours())}${pad(T0.getMinutes())}`;
const SHOT_DIR = join(ROOT, "screenshots", STAMP, "pool-partner-choice-e2e");
const shots = [];
let browser = null;
let shotNo = 0;

async function launchBrowser() {
  const { chromium } = require("@playwright/test");
  try { return await chromium.launch({ headless: true }); }
  catch (e) {
    console.log(`  (bundled Chromium would not start: ${String(e?.message ?? e).split("\n")[0]} - trying installed Chrome)`);
    return chromium.launch({ channel: "chrome", headless: true });
  }
}

async function shoot(name, who, path, caption) {
  if (NO_SHOTS) return;
  try {
    if (!browser) { browser = await launchBrowser(); mkdirSync(SHOT_DIR, { recursive: true }); }
    shotNo += 1;
    for (const width of [1280, 390]) {
      const context = await browser.newContext({
        viewport: { width, height: width === 390 ? 844 : 900 },
        timezoneId: "Asia/Kolkata", locale: "en-IN",
      });
      if (who !== "anon") await context.addCookies((await signIn(who)).cookies);
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(String(e?.message ?? e).split("\n")[0].slice(0, 160)));
      let status = null;
      try {
        const resp = await page.goto(`${BASE}${path}`, { waitUntil: "load", timeout: 180_000 });
        status = resp?.status() ?? null;
        await page.waitForTimeout(1500);
      } catch (e) {
        errors.push(`navigation: ${String(e?.message ?? e).split("\n")[0]}`);
      }
      const textLength = await page.evaluate(() => document.body?.innerText?.trim().length ?? 0).catch(() => 0);
      const file = `${pad(shotNo)}-${name}-w${width}.png`;
      // Grow the viewport to the page instead of `fullPage`: a full-page
      // capture paints a fixed element (the phone's bottom bar) where the
      // first viewport ended, over the middle of the page.
      for (let i = 0; i < 2; i++) {
        const h = await page.evaluate(() => Math.ceil(document.documentElement.scrollHeight)).catch(() => 0);
        if (h > 0) await page.setViewportSize({ width, height: Math.min(h, 16_000) });
        await page.waitForTimeout(300);
      }
      await page.screenshot({ path: join(SHOT_DIR, file) }).catch((e) => errors.push(`screenshot: ${e.message}`));
      shots.push({ file, who, tag: SC, path, caption, width, status, textLength, errors });
      console.log(`  SHOT ${file} (${label(who, SC)}, ${path}) HTTP ${status}, ${textLength} chars${errors.length ? `, ${errors.length} page error(s)` : ""}`);
      // A page with no text is a wedged or mid-compile server, not a screen.
      if (textLength < 40) note(`screenshot ${file} has almost no text (${textLength} chars) - the page may not have rendered`);
      await context.close();
    }
  } catch (e) {
    note(`screenshot ${name} could not be taken: ${String(e?.message ?? e).split("\n")[0]}`);
  }
}

// ── Small domain helpers ─────────────────────────────────────────────────
const offersOn = (who, poolId) => call(who, "GET", `/api/campaigns/${poolId}/offers`);
const offer = (who, poolId, outline) => call(who, "POST", `/api/campaigns/${poolId}/offers`, { outline });
const accept = (who, poolId, outline) => call(who, "POST", `/api/campaigns/${poolId}/accept`, { outline });
const choose = (who, poolId, offerId) => call(who, "POST", `/api/campaigns/${poolId}/offers/${offerId}/choose`);
const pool = (who, poolId) => call(who, "GET", `/api/campaigns/${poolId}`);
const klass = (who, sessionId) => call(who, "GET", `/api/sessions/${sessionId}`);
const quote = (who, orderId) => call(who, "POST", "/api/payments/refund-quote", { orderId, situation: "learner_withdrawal" });

const OUTLINES = {
  mentor3: "Week one: a diagnostic answer from each of you and a plan for every member. Week two: timed drills with written feedback, then a full mock under exam conditions.",
  dual: "Two parts: model answers for the GS papers with a walk-through, then a marked mock and a short debrief for every member.",
  gita: "Three short parts: what to study first and why, a practice set with written feedback, and a review call to close.",
  alex: "A practical plan: one planning call, one hands-on working session, and one review of what you built.",
  mentor4: "A plan from a partner verified in another track - this should be refused.",
  mentor2: "A plan from a partner whose verification is still pending - this should be refused.",
  raj: "Teaching my own pool - this should be refused.",
  learner2: "A member offering to teach - this should be refused.",
};

async function createPool(tag, { verticalKey, perLearnerPaise, floorLearners, topic }) {
  const title = `${TITLE_PREFIX} ${RUN} ${tag} - ${topic} (safe to ignore)`;
  const r = saw("Start a pool", "raj", await call("raj", "POST", "/api/campaigns", {
    title, verticalKey,
    description: `A pool the e2e probe creates to show who controls the partner, the class and the money. Run ${RUN}.`,
    perLearnerPaise, viabilityPaise: perLearnerPaise * floorLearners, floorLearners, expiresInDays: 14,
  }));
  if (!r.ok || !r.data?.campaign?.id) throw new CannotRun(`Raj could not start a pool: ${brief(r)}`);
  return r.data.campaign;
}

async function inviteAndJoin(poolId, inviter, invitee) {
  const inv = saw("Invite a learner into the pool", inviter,
    await call(inviter, "POST", `/api/campaigns/${poolId}/invites`, { inviteeUserId: ids[invitee] }));
  const token = inv.data?.invite?.token;
  if (!inv.ok || !token) throw new CannotRun(`${NAME[inviter]} could not invite ${NAME[invitee]}: ${brief(inv)}`);
  const acc = saw("Join a pool by invitation", invitee, await call(invitee, "POST", `/api/invites/${token}/accept`));
  if (!acc.ok) throw new CannotRun(`${NAME[invitee]} could not join by invitation: ${brief(acc)}`);
  check(`${NAME[invitee]} joined by ${NAME[inviter]}'s invitation and nothing was charged`, acc.data?.paymentCaptured === false,
    JSON.stringify(acc.data?.paymentCaptured));
  return acc.data.campaign;
}

/** Confirm on a free slot: a partner cannot hold two classes inside each other's buffer. */
async function confirmClass(partner, poolId) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const at = new Date(Date.now() + (12 + attempt) * DAY);
    at.setUTCHours(3 + ((attempt * 5) % 12), attempt % 2 ? 30 : 0, 0, 0);
    const r = await call(partner, "POST", `/api/campaigns/${poolId}/confirm`, {
      scheduledAt: at.toISOString(), durationMinutes: 60, timezone: "Asia/Kolkata", mode: "video",
    });
    if (r.code === "SCHEDULE_CONFLICT") continue;
    return { r, scheduledAt: at.toISOString() };
  }
  throw new CannotRun(`${NAME[partner]} has no free slot in the next three weeks (SCHEDULE_CONFLICT every time)`);
}

async function moveClass(partner, sessionId, fromIso) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const at = new Date(Date.parse(fromIso) + DAY + attempt * 3 * HOUR);
    const r = await call(partner, "POST", `/api/sessions/${sessionId}/reschedule`, {
      scheduledAt: at.toISOString(), reason: "The group asked for the following day; same time, same plan.",
    });
    if (r.code === "SCHEDULE_CONFLICT") continue;
    return { r, scheduledAt: at.toISOString() };
  }
  return { r: { ok: false, status: 409, code: "SCHEDULE_CONFLICT", message: "every candidate slot clashed" }, scheduledAt: null };
}

/** The 48-hour members' window, from the seats themselves. */
async function checkMembersWindow(sessionId, memberKeys, confirmedAt) {
  const rows = await seatRows(sessionId);
  if (!rows) {
    note("the per-seat hold could not be read (no E2E_ARRANGE_SECRET, or the arrange door is closed) - relying on SESSION_FULL for strangers instead");
    return;
  }
  for (const m of memberKeys) {
    const row = rows.find((x) => x.user_id === ids[m]);
    const until = row?.reserved_until ? Date.parse(row.reserved_until) : NaN;
    const hours = (until - confirmedAt) / HOUR;
    check(`${NAME[m]}'s seat is KEPT for them about 48 hours (members' window), not the 15-minute checkout hold`,
      row?.seat_status === "reserved" && hours > 47.5 && hours < 48.6,
      row ? `seat ${row.seat_status}, held ${Number.isFinite(hours) ? hours.toFixed(2) : "?"}h` : "no seat row");
  }
}

// ═══════════════════════════════════════════════════════════════════════
//  The class and its money — the same checks for both scenarios
// ═══════════════════════════════════════════════════════════════════════
async function runClass({ poolId, partner, bystanders, members, price, withParts, webhookFor, secondNotice, shotPrefix, receiptFor }) {
  const creator = "raj";
  let secondNoticeOrder = null;

  // ── Confirm the pool into a class ─────────────────────────────────────
  console.log(`\n  -- ${SC}: the chosen partner turns the pool into a class --`);
  const futureAt = new Date(Date.now() + 20 * DAY).toISOString();
  for (const who of [creator, ...bystanders]) {
    const r = saw("Confirm the pool into a class (date and time)", who,
      await call(who, "POST", `/api/campaigns/${poolId}/confirm`, { scheduledAt: futureAt, durationMinutes: 60, timezone: "Asia/Kolkata", mode: "video" }));
    refusedWith(`${label(who, SC)} cannot confirm the class`, r, "FORBIDDEN");
  }
  {
    const r = saw("Confirm the pool into a class (date and time)", "learner2",
      await call("learner2", "POST", `/api/campaigns/${poolId}/confirm`, { scheduledAt: futureAt, durationMinutes: 60 }));
    refusedWith(`${label("learner2", SC)} cannot confirm the class (no partner role)`, r, "FORBIDDEN");
  }
  const confirmedAt = Date.now();
  const { r: conf, scheduledAt } = await confirmClass(partner, poolId);
  saw("Confirm the pool into a class (date and time)", partner, conf);
  if (!conf.ok || !conf.data?.session?.id) throw new CannotRun(`${NAME[partner]} could not confirm the class: ${brief(conf)}`);
  const sessionId = conf.data.session.id;
  check(`${label(partner, SC)} confirmed the class; it needs payment`, conf.data.paymentRequired === true, JSON.stringify({ free: conf.data.free }));

  const view = await klass("learner2", sessionId);
  const s = view.data?.session ?? {};
  check("the class is taught by the chosen partner", s.mentorId === ids[partner], `mentorId ${s.mentorId}`);
  check("the class costs exactly the pool's locked per-member price", s.pricePaise === price, `price ${s.pricePaise}`);
  check("the class has exactly one seat per member, and none left for anybody else", s.capacity === members.length && s.seatsLeft === 0,
    `capacity ${s.capacity}, seatsLeft ${s.seatsLeft}`);
  check("the plan the creator chose travels into the class description",
    typeof s.description === "string" && s.description.includes("Plan agreed with the group:") && s.description.includes(OUTLINES[partner].slice(0, 40)),
    String(s.description).slice(0, 160));

  // ── Seats: the members' window ────────────────────────────────────────
  await checkMembersWindow(sessionId, members, confirmedAt);
  for (const m of members) {
    const n = (await noticesOf(m)).filter((x) => x.eventType === "session_confirmed" && x.entityId === sessionId);
    check(`${NAME[m]} is told the class is confirmed (session_confirmed)`, n.length === 1, `${n.length} notices`);
  }
  {
    const r = saw("Pay for a seat (checkout)", "learner", await call("learner", "POST", "/api/payments/checkout", { sessionId }));
    refusedWith(`${label("learner", SC)} cannot buy a seat during the members' window - the class is full to everyone else`, r, "SESSION_FULL");
  }

  // ── Parts (S1) ─────────────────────────────────────────────────────────
  const parts = [];
  if (withParts) {
    console.log(`\n  -- ${SC}: parts --`);
    const r0 = saw("Add parts to the class", creator, await call(creator, "POST", `/api/sessions/${sessionId}/milestones`, { title: "Part by the creator", pricePaise: 100, durationMinutes: 10 }));
    refusedWith(`${label(creator, SC)} cannot add a part to the class`, r0, "FORBIDDEN");
    const half = Math.floor(price / 200) * 100;
    for (const [title, pricePaise] of [["Part one - diagnostic and plan", half], ["Part two - drills and a full mock", price - half]]) {
      const r = saw("Add parts to the class", partner, await call(partner, "POST", `/api/sessions/${sessionId}/milestones`, { title, pricePaise, durationMinutes: 30 }));
      allowedOk(`${label(partner, SC)} adds "${title}"`, r);
      if (r.data?.milestone?.id) parts.push(r.data.milestone);
    }
    check("the parts add up to the class price exactly", parts.reduce((a, p) => a + p.pricePaise, 0) === price,
      parts.map((p) => p.pricePaise).join(" + "));
  }

  // ── Payment stages (266), before anybody pays ──────────────────────────
  console.log(`\n  -- ${SC}: payment stages, before anybody pays --`);
  const base = `/api/sessions/${sessionId}/payment-stages`;
  {
    const r = await call(partner, "GET", base);
    allowedOk(`${label(partner, SC)} reads the class's payment stages`, r);
    check("nothing is locked yet: stages may be added and restructured", r.data?.authoring?.canAdd === true && r.data?.authoring?.canRestructure === true,
      JSON.stringify(r.data?.authoring));
  }
  for (const who of [creator, ...bystanders]) {
    const r = saw("Author payment stages (add, rename, move, remove)", who, await call(who, "POST", base, { label: "A stage someone else declares" }));
    refusedWith(`${label(who, SC)} cannot declare a payment stage on this class`, r, "FORBIDDEN");
  }
  for (const who of ["learner2", "admin"]) {
    const r = saw("Author payment stages (add, rename, move, remove)", who, await call(who, "POST", base, { label: "A stage someone else declares" }));
    refusedWith(`${label(who, SC)} cannot declare a payment stage (the door is partner-only)`, r, "FORBIDDEN");
  }
  const stage = {};
  const add = async (key, text, chapterId = null) => {
    const r = saw("Author payment stages (add, rename, move, remove)", partner, await call(partner, "POST", base, { label: text, chapterId }));
    allowedOk(`${label(partner, SC)} adds the stage "${text}"`, r);
    stage[key] = r.data?.stageId ?? null;
    return r;
  };
  if (withParts) {
    await add("A", "Diagnostic and plan", parts[0]?.id ?? null);
    await add("B", "Drills and feedback", parts[1]?.id ?? null);
    const c = await add("C", "A stage added by mistake");
    check("stages are numbered 1..3 in the order added", (c.data?.stages ?? []).map((x) => x.tranche).join(",") === "1,2,3",
      (c.data?.stages ?? []).map((x) => `${x.tranche}:${x.label}`).join(" | "));
    const mv = saw("Author payment stages (add, rename, move, remove)", partner, await call(partner, "PATCH", `${base}/${stage.C}`, { action: "move", position: 1 }));
    allowedOk(`${label(partner, SC)} moves a stage to the front before anybody has paid`, mv);
    check("moving renumbers every stage so tranche = position", (mv.data?.stages ?? [])[0]?.id === stage.C && (mv.data?.stages ?? []).map((x) => x.tranche).join(",") === "1,2,3",
      (mv.data?.stages ?? []).map((x) => `${x.tranche}:${x.label}`).join(" | "));
    const rm = saw("Author payment stages (add, rename, move, remove)", partner, await call(partner, "DELETE", `${base}/${stage.C}`));
    allowedOk(`${label(partner, SC)} removes a stage before anybody has paid`, rm);
    check("the rest close up: tranches 1..2", (rm.data?.stages ?? []).map((x) => x.tranche).join(",") === "1,2",
      (rm.data?.stages ?? []).map((x) => `${x.tranche}:${x.label}`).join(" | "));
    const rn = saw("Author payment stages (add, rename, move, remove)", partner, await call(partner, "PATCH", `${base}/${stage.B}`, { action: "rename", label: "Drills, feedback and a full mock" }));
    allowedOk(`${label(partner, SC)} renames a stage before anybody has paid`, rn);
    check("each stage covers the part it was linked to",
      (rn.data?.stages ?? []).find((x) => x.id === stage.A)?.chapterId === parts[0]?.id
      && (rn.data?.stages ?? []).find((x) => x.id === stage.B)?.chapterId === parts[1]?.id,
      (rn.data?.stages ?? []).map((x) => `${x.label}->${x.chapterId}`).join(" | "));
  } else {
    await add("A", "Orientation and study plan");
    const b = await add("B", "Practice set and review");
    check("stages are numbered 1..2", (b.data?.stages ?? []).map((x) => x.tranche).join(",") === "1,2",
      (b.data?.stages ?? []).map((x) => `${x.tranche}:${x.label}`).join(" | "));
  }
  await shoot(`${shotPrefix}-class-manage-payment-stages`, partner, `/sessions/${sessionId}/manage`,
    `${label(partner, SC)} on the class's manage page: the payment stages they declared, before anybody has paid.`);

  // ── Members pay ────────────────────────────────────────────────────────
  console.log(`\n  -- ${SC}: every member pays for their own seat --`);
  await shoot(`${shotPrefix}-member-checkout`, receiptFor, `/sessions/${sessionId}/checkout`,
    `${label(receiptFor, SC)} at checkout for their seat (before paying).`);
  const orders = {};
  for (const m of members) {
    const co = saw("Pay for a seat (checkout)", m, await call(m, "POST", "/api/payments/checkout", { sessionId }));
    if (co.code === "RATE_LIMITED") throw new CannotRun(`${NAME[m]} has opened too many checkouts this hour (RATE_LIMITED) - wait or restart the PGlite server`);
    if (!co.ok || !co.data?.orderId) throw new CannotRun(`checkout as ${NAME[m]}: ${brief(co)}`);
    if (co.data.dryRun !== true) throw new CannotRun("payments on this server are NOT in dry run; this probe will not touch a live gateway");
    check(`${label(m, SC)} opens a seat order at the pool's locked price`, co.data.amountPaise === price, `amount ${co.data.amountPaise}`);
    orders[m] = co.data;
  }
  check("every member's order is for the same amount - the creator's is no different", new Set(members.map((m) => orders[m].amountPaise)).size === 1,
    members.map((m) => `${NAME[m]} ${orders[m].amountPaise}`).join(", "));
  {
    const someoneElse = members.find((m) => m !== creator);
    const r = saw("Capture a seat payment (local aggregator)", someoneElse,
      await call(someoneElse, "POST", "/api/dev/payments/simulate", { orderId: orders[creator].orderId, outcome: "captured" }));
    // 404, not 403: somebody else's order is indistinguishable from none.
    refusedWith(`${label(someoneElse, SC)} cannot pay off the creator's order (it is not even visible to them)`, r, ["NOT_FOUND", "FORBIDDEN"]);
  }
  for (const m of members) {
    const o = orders[m];
    if (m === webhookFor) {
      // The gateway's own envelope, signed here, so the SAME event can be
      // delivered twice — `/api/dev/payments/simulate` mints a fresh id per call.
      const paymentId = `pay_${noDigits(12)}`;
      const ev = envelope({ eventId: `evt_${noDigits(14)}`, gatewayOrderId: o.gatewayOrderId, amountPaise: o.amountPaise, paymentId });
      const first = await deliverWebhook(ev);
      saw("Capture a seat payment (local aggregator)", m, { status: first.status, ok: first.json?.ok === true, code: null }, { note: "signed gateway webhook" });
      check(`${NAME[m]}'s capture (a signed gateway webhook) moves the money once`, first.status === 200 && first.json?.movedMoney === true, JSON.stringify(first.json));
      const replay = await deliverWebhook(ev);
      check("a REPLAY of that capture (the same event id) is a duplicate and moves no money",
        replay.status === 200 && replay.json?.duplicate === true && replay.json?.movedMoney !== true, JSON.stringify(replay.json));
      if (secondNotice) {
        // Razorpay sends `order.paid` after `payment.captured` for every
        // payment: a new event id, the SAME payment. Nothing is owed twice.
        const paid = await deliverWebhook(envelope({ eventId: `evt_${noDigits(14)}`, gatewayOrderId: o.gatewayOrderId, amountPaise: o.amountPaise, paymentId, event: "order.paid" }));
        check("the gateway's order.paid for the SAME payment is accepted (200), not errored", paid.status === 200, JSON.stringify(paid.json));
        check("...and is reported as moving no money - nothing on the order changes",
          paid.json?.movedMoney !== true, `${JSON.stringify(paid.json)} - record_payment_event sets moved_money true on every capture/order.paid, even when the order was already paid_held (supabase/migrations/188_a_seat_is_taken_by_paying.sql:321-324, 429)`);
        secondNoticeOrder = o.orderId;
      }
    } else {
      const cap = saw("Capture a seat payment (local aggregator)", m,
        await call(m, "POST", "/api/dev/payments/simulate", { orderId: o.orderId, outcome: "captured" }));
      check(`${NAME[m]}'s capture moves the money`, cap.ok && cap.data?.movedMoney === true, brief(cap) + " " + JSON.stringify(cap.data));
    }
    const v = await klass(m, sessionId);
    check(`${NAME[m]} holds their seat after paying`, v.data?.enrolled === true, JSON.stringify(v.data?.enrolled));
  }
  {
    const rows = await seatRows(sessionId);
    if (rows) {
      check("every member's seat is now confirmed and no longer on a hold",
        members.every((m) => { const row = rows.find((x) => x.user_id === ids[m]); return row?.seat_status === "confirmed" && row.reserved_until === null; }),
        rows.map((x) => `${x.seat_status}/${x.reserved_until}`).join(" | "));
    }
  }
  await shoot(`${shotPrefix}-member-paid-receipt`, receiptFor, `/sessions/${sessionId}/checkout`,
    `${label(receiptFor, SC)}'s paid receipt for the seat.`);
  {
    const receipt = await pageText(receiptFor, `/sessions/${sessionId}/checkout`);
    check(`${NAME[receiptFor]}'s receipt says the payment went through and shows an amount and a reference`,
      /payment went through/i.test(receipt.text) && /Amount paid/i.test(receipt.text) && /Reference [0-9a-f]{8}-/.test(receipt.text),
      receipt.text.slice(0, 200));
  }

  // ── Who is paid ────────────────────────────────────────────────────────
  console.log(`\n  -- ${SC}: who every order pays (the payee) --`);
  const quotes = {};
  for (const m of members) {
    const own = await quote(m, orders[m].orderId);
    quotes[m] = own;
    allowedOk(`${NAME[m]} can see their own order's money`, own);
    const q = saw("Read an order's money (refund quote) - only its payer, learner, payee or finance staff", partner, await quote(partner, orders[m].orderId),
      { note: `on ${NAME[m]}'s order` });
    check(`the chosen partner ${NAME[partner]} IS the payee on ${NAME[m]}'s order`, q.ok, `got ${brief(q)}`);
    for (const other of bystanders) {
      const r = saw("Read an order's money (refund quote) - only its payer, learner, payee or finance staff", other, await quote(other, orders[m].orderId),
        { note: `on ${NAME[m]}'s order` });
      refusedWith(`${label(other, SC)} is NOT the payee on ${NAME[m]}'s order`, r, "FORBIDDEN");
    }
  }
  {
    const someone = members.find((m) => m !== creator);
    const r1 = saw("Read an order's money (refund quote) - only its payer, learner, payee or finance staff", creator, await quote(creator, orders[someone].orderId),
      { note: `on ${NAME[someone]}'s order` });
    refusedWith(`the creator receives nothing from ${NAME[someone]}'s seat - Raj cannot even see that order`, r1, "FORBIDDEN");
    const r2 = saw("Read an order's money (refund quote) - only its payer, learner, payee or finance staff", someone, await quote(someone, orders[creator].orderId),
      { note: "on the creator's order" });
    refusedWith(`${NAME[someone]} cannot see the creator's order - it is just another member's`, r2, "FORBIDDEN");
  }
  check("the creator's order carries the same refund terms as every other member's",
    new Set(members.map((m) => `${quotes[m].data?.refundPaise}|${quotes[m].data?.basis}`)).size === 1,
    members.map((m) => `${NAME[m]}: ${quotes[m].data?.refundPaise} (${quotes[m].data?.basis})`).join("; "));
  {
    const page = await pageText("admin", "/admin/payouts");
    const nameOf = { mentor3: "Sanjay Iyer", gita: "Gita Nair" }[partner];
    const mine = page.text.split(/(?=Pool choice probe )/).filter((chunk) => chunk.includes(RUN) && chunk.includes(SC === "S1" ? " S1 " : " S2 "));
    const named = mine.filter((chunk) => chunk.includes(`${nameOf} · paid by`) || chunk.includes(`${nameOf} &middot; paid by`));
    check(`finance staff's release console lists exactly ${members.length} held orders on this class (one per member${secondNoticeOrder ? ", none added by the second gateway notice" : ""}), each naming ${NAME[partner]}`,
      page.status === 200 && mine.length === members.length && named.length === members.length,
      `found ${mine.length} held orders for this class, ${named.length} naming ${nameOf}`);
  }

  // ── Stages after payment ───────────────────────────────────────────────
  console.log(`\n  -- ${SC}: payment stages once members have paid --`);
  {
    const r = await call(partner, "GET", base);
    check("money is now held, so stages can be added but not restructured",
      r.data?.authoring?.moneyHeld === true && r.data?.authoring?.canAdd === true && r.data?.authoring?.canRestructure === false,
      JSON.stringify(r.data?.authoring));
    const rn = saw("Author payment stages (add, rename, move, remove)", partner, await call(partner, "PATCH", `${base}/${stage.A}`, { action: "rename", label: "A different name after payment" }),
      { note: "rename after payment" });
    refusedWith(`${label(partner, SC)} cannot rename a stage members paid for`, rn, "PAYMENT_STAGES_LOCKED_PAID");
    const rm = saw("Author payment stages (add, rename, move, remove)", partner, await call(partner, "DELETE", `${base}/${stage.A}`), { note: "remove after payment" });
    refusedWith(`${label(partner, SC)} cannot remove a stage members paid for`, rm, "PAYMENT_STAGES_LOCKED_PAID");
    const mv = saw("Author payment stages (add, rename, move, remove)", partner, await call(partner, "PATCH", `${base}/${stage.B}`, { action: "move", position: 1 }), { note: "move after payment" });
    refusedWith(`${label(partner, SC)} cannot reorder stages members paid for`, mv, "PAYMENT_STAGES_LOCKED_PAID");
    const ad = saw("Author payment stages (add, rename, move, remove)", partner, await call(partner, "POST", base, { label: "Review call after the class" }), { note: "add after payment" });
    allowedOk(`${label(partner, SC)} can still ADD a stage until the class begins`, ad);
    stage.D = ad.data?.stageId ?? null;
  }
  if (withParts) {
    await shoot(`${shotPrefix}-class-manage-after-payment`, partner, `/sessions/${sessionId}/manage`,
      `${label(partner, SC)} on the manage page after every member paid: stages can be added, not renamed, moved or removed.`);
  }

  // ── Marking a stage delivered ──────────────────────────────────────────
  console.log(`\n  -- ${SC}: marking a stage delivered --`);
  {
    const r = saw("Mark a payment stage delivered", creator, await call(creator, "POST", `/api/sessions/${sessionId}/milestones/${stage.A}/complete`));
    refusedWith(`${label(creator, SC)} cannot mark a stage delivered`, r, "FORBIDDEN");
    const b = saw("Mark a payment stage delivered", bystanders[0], await call(bystanders[0], "POST", `/api/sessions/${sessionId}/milestones/${stage.A}/complete`));
    refusedWith(`${label(bystanders[0], SC)} cannot mark a stage delivered`, b, "FORBIDDEN");
    const early = saw("Mark a payment stage delivered", partner, await call(partner, "POST", `/api/sessions/${sessionId}/milestones/${stage.A}/complete`),
      { note: "before the class starts" });
    refusedWith(`${label(partner, SC)} cannot mark a stage delivered before ${withParts ? "its part" : "the class"} starts, and is told why`,
      early, "TOO_EARLY");
    check("the refusal says why: the teaching it covers has not begun", /not started|begun/i.test(early.message ?? ""), early.message ?? "");
    if (stage.D) {
      const whole = await call(partner, "POST", `/api/sessions/${sessionId}/milestones/${stage.D}/complete`);
      refusedWith(`${label(partner, SC)} cannot mark the whole-class stage delivered before the class starts`, whole, "TOO_EARLY");
    }
    notReachable(`${label(partner, SC)} marking a stage delivered AFTER its part began (and the release that follows)`,
      "needs the class to actually start and the partner to be in its live room; this probe never moves the clock. Covered on real Postgres by "
      + "src/lib/db/pglite/deliveryAndSessionWrites.test.ts:183 (\"marks Part 1 once Part 1 has begun\"), :171 and :192 (the refusals before/while), "
      + "and src/lib/db/pglite/paymentStages266.test.ts:232 (\"once the class has begun: cannot add a stage\")");
  }

  // ── Moving the class ───────────────────────────────────────────────────
  console.log(`\n  -- ${SC}: moving the class --`);
  for (const who of [creator, "learner2", ...bystanders]) {
    const r = saw("Move the class (reschedule)", who, await call(who, "POST", `/api/sessions/${sessionId}/reschedule`, {
      scheduledAt: new Date(Date.parse(scheduledAt) + DAY).toISOString(), reason: "Someone other than the partner tries to move it.",
    }));
    refusedWith(`${label(who, SC)} cannot move the class`, r, "FORBIDDEN");
  }
  const moved = await moveClass(partner, sessionId, scheduledAt);
  saw("Move the class (reschedule)", partner, moved.r);
  allowedOk(`${label(partner, SC)} moves the class to the next day`, moved.r);
  if (moved.r.ok) {
    const rows = await seatRows(sessionId);
    if (rows) {
      check("every member must reconfirm the new time (response reset to pending)",
        members.every((m) => rows.find((x) => x.user_id === ids[m])?.response === "pending"),
        rows.map((x) => `${x.user_id.slice(-2)}:${x.response}`).join(" "));
    }
    for (const m of members) {
      const n = (await noticesOf(m)).filter((x) => x.eventType === "session_rescheduled" && String(x.entityId).startsWith(`${sessionId}:`));
      check(`${NAME[m]} is told the class moved (session_rescheduled)`, n.length >= 1, `${n.length} notices`);
    }
    const resp = saw("Reconfirm the new time", "learner2", await call("learner2", "POST", `/api/sessions/${sessionId}/respond`, { response: "accepted" }));
    allowedOk(`${label("learner2", SC)} accepts the new time`, resp);
    const after = await seatRows(sessionId);
    if (after) {
      check("only Priya has reconfirmed; the others are still pending",
        after.find((x) => x.user_id === ids.learner2)?.response === "accepted"
        && members.filter((m) => m !== "learner2").every((m) => after.find((x) => x.user_id === ids[m])?.response === "pending"),
        after.map((x) => `${x.user_id.slice(-2)}:${x.response}`).join(" "));
    }
  }

  // ── Cancelling ─────────────────────────────────────────────────────────
  for (const who of [creator, "learner2"]) {
    const r = saw("Cancel the class", who, await call(who, "POST", `/api/sessions/${sessionId}/cancel`, { reason: "Someone other than the partner tries to cancel it." }));
    refusedWith(`${label(who, SC)} cannot cancel the class`, r, "FORBIDDEN");
  }

  return { sessionId, partner, tag: SC };
}

// ═══════════════════════════════════════════════════════════════════════
//  MAIN
// ═══════════════════════════════════════════════════════════════════════
const classesMade = [];

async function main() {
  console.log("\n═══ Who controls a pool: its partner, its class and its money ═══\n");

  for (const candidate of EXPLICIT_BASE ? [EXPLICIT_BASE] : ["http://127.0.0.1:4300", "http://127.0.0.1:3000"]) {
    const base = candidate.replace(/\/$/, "");
    const h = await health(base);
    if (h) {
      BASE = base;
      if (h.driver !== "pglite") {
        console.error(`\n  refused: this probe writes pools, classes, orders and seats. The driver at ${base} is ${JSON.stringify(h.driver)}.\n`
          + "  Run it against DB_DRIVER=pglite (npm run dev:pglite), whose writes vanish on restart.\n");
        process.exit(2);
      }
      break;
    }
  }
  if (!BASE) throw new CannotRun(`no server answered /api/health at ${EXPLICIT_BASE ?? "127.0.0.1:4300 or :3000"}`);
  console.log(`  server ${BASE} (pglite) · run ${RUN} · screenshots ${NO_SHOTS ? "off" : SHOT_DIR}`);
  if (!ARRANGE_SECRET) console.log("  (no E2E_ARRANGE_SECRET: per-seat holds and responses will not be read directly)");

  // Everyone signs in first, so every id is known before it is needed.
  for (const p of ["admin", "raj", "learner2", "rahul", "mentor3", "dual", "gita", "alex", "learner", "mentor4", "mentor2"]) await signIn(p);

  // Warm the routes with content checks: a cold Turbopack route can take
  // longer than a flag poll waits, and an empty 200 is a wedged server.
  for (const [who, path] of [["admin", "/api/admin/flags"], ["learner2", "/api/config"], ["raj", "/api/campaigns?scope=mine"],
    ["raj", "/api/notifications?limit=1"], ["mentor3", "/api/sessions?scope=mentor"]]) {
    const r = await call(who, "GET", path);
    if (!r.ok) throw new CannotRun(`warm-up ${path} as ${who} answered ${brief(r)} with ${r.text.length} bytes`);
  }

  // A run that crashed before its clean-up leaves its class in flight, and a
  // partner may hold only a few. Cancel any this probe left behind.
  for (const partner of ["mentor3", "gita"]) {
    const r = await call(partner, "GET", "/api/sessions?scope=mentor");
    for (const s of r.data?.sessions ?? []) {
      if (String(s.title ?? "").startsWith(TITLE_PREFIX) && ["scheduled", "confirmed"].includes(s.status)) {
        const c = await call(partner, "POST", `/api/sessions/${s.id}/cancel`, { reason: "Pool choice probe: clearing a class an earlier run left in flight" });
        console.log(`  cleared an earlier run's class ${s.id.slice(0, 8)} (${NAME[partner]}): ${brief(c)}`);
      }
    }
  }

  // ── Switches ───────────────────────────────────────────────────────────
  console.log("\n── Switches (snapshotted; restored and read back at the end) ──");
  await setRollout("enablePayments", "all");
  await setRollout("enablePaymentStageAuthoring", "all");
  await setRollout("enableStandaloneChapterPricing", "all");
  // 265: read for the WHOLE platform. `rollout = all` is the switch; its
  // audiences are explicit false on purpose and are left alone.
  await setRollout("enablePoolPartnerChoice", "all");
  for (const [key, as] of [["enablePayments", "learner2"], ["enablePaymentStageAuthoring", "mentor3"], ["enableStandaloneChapterPricing", "mentor3"]]) {
    if (!(await waitForConfig(key, true, as))) throw new CannotRun(`${key} did not read ON for ${as} within 60s`);
  }
  for (const [key, before] of flagBefore) console.log(`  ${key}: was rollout=${before.rollout} -> all`);

  // ══ S1 ══════════════════════════════════════════════════════════════════
  SC = "S1";
  console.log("\n══ S1 · partners ask, the creator chooses (BPSC) ══");
  const PRICE1 = 49900;
  const s1 = await createPool("S1", { verticalKey: "bpsc", perLearnerPaise: PRICE1, floorLearners: 3, topic: "BPSC answer writing" });
  check("S1 starts gathering learners with the creator as its first member", s1.status === "gathering_learners" && s1.learnerCount === 1,
    `${s1.status}, ${s1.learnerCount} member(s)`);
  {
    const r = saw("Invite a learner into the pool", "learner", await call("learner", "POST", `/api/campaigns/${s1.id}/invites`, { inviteeUserId: ids.rahul }));
    refusedWith(`${label("learner", SC)} cannot invite people into somebody else's pool`, r, "FORBIDDEN");
  }
  const afterB = await inviteAndJoin(s1.id, "raj", "learner2");
  check("with two of three members the pool is still gathering", afterB.status === "gathering_learners" && afterB.learnerCount === 2,
    `${afterB.status}, ${afterB.learnerCount}`);
  const afterC = await inviteAndJoin(s1.id, "learner2", "rahul");
  check("the third member's join opens the pool to partners", afterC.status === "open_to_mentors" && afterC.learnerCount === 3,
    `${afterC.status}, ${afterC.learnerCount}`);
  for (const m of ["raj", "learner2", "rahul"]) {
    const n = (await noticesOf(m)).filter((x) => x.eventType === "pool_reached_floor" && x.entityId === s1.id);
    check(`${NAME[m]} is told the pool reached its floor`, n.length === 1, `${n.length} notices`);
  }
  {
    const v = await offersOn("mentor3", s1.id);
    check("for a BPSC partner the pool is in creator-chooses mode: offer, not accept",
      v.data?.view?.choiceMode === true && v.data?.view?.canOffer === true && v.data?.view?.canAccept === false,
      JSON.stringify({ choiceMode: v.data?.view?.choiceMode, canOffer: v.data?.view?.canOffer, canAccept: v.data?.view?.canAccept, refusal: v.data?.view?.refusal }));
  }

  console.log("\n  -- S1: who may offer --");
  const o1 = saw("Offer to teach an open pool", "mentor3", await offer("mentor3", s1.id, OUTLINES.mentor3));
  allowedOk(`${label("mentor3", SC)} offers to teach, with a plan`, o1);
  const offerP1 = o1.data?.offerId;
  {
    const a = saw("Take the pool directly (POST /accept)", "dual", await accept("dual", s1.id, OUTLINES.dual),
      { allowed: false, note: "became an offer; the pool was not taken" });
    check(`${label("dual", SC)} pressing ACCEPT does not take the pool - it becomes an offer`, a.ok && a.data?.offered === true && Boolean(a.data?.offerId), brief(a) + " " + JSON.stringify(a.data));
    const after = await pool("raj", s1.id);
    check("...and the pool is still open with nobody named to teach it", after.data?.campaign?.status === "open_to_mentors" && !after.data?.campaign?.mentorId,
      `${after.data?.campaign?.status}, mentor ${after.data?.campaign?.mentorId}`);
    saw("Offer to teach an open pool", "dual", a, { note: "via /accept" });
  }
  const offerP2 = (await offersOn("dual", s1.id)).data?.view?.myOffer?.id ?? null;
  check("Anita's offer exists and is hers alone to see", Boolean(offerP2));
  for (const [who, code] of [["raj", "OWN_POOL"], ["learner2", "FORBIDDEN"], ["mentor4", "NOT_VERIFIED_IN_DOMAIN"], ["mentor2", "FORBIDDEN"]]) {
    const r = saw("Offer to teach an open pool", who, await offer(who, s1.id, OUTLINES[who]));
    refusedWith(`${label(who, SC)} cannot offer to teach this pool`, r, code);
  }
  {
    const r = saw("Take the pool directly (POST /accept)", "raj", await accept("raj", s1.id, OUTLINES.raj));
    refusedWith(`${label("raj", SC)} cannot accept their own pool, though they hold a partner role`, r, "OWN_POOL");
    const twice = saw("Offer to teach an open pool", "mentor3", await offer("mentor3", s1.id, OUTLINES.mentor3), { note: "a second live offer" });
    refusedWith(`${label("mentor3", SC)} cannot hold two live offers on one pool`, twice, "CONFLICT");
  }
  for (const [partnerKey, offerId] of [["mentor3", offerP1], ["dual", offerP2]]) {
    const n = (await noticesOf("raj")).filter((x) => x.eventType === "pool_offer_received" && x.entityId === `${s1.id}:${offerId}`);
    check(`Raj is told ${NAME[partnerKey]} offered (pool_offer_received)`, n.length === 1, `${n.length} notices`);
  }

  console.log("\n  -- S1: who may read the offers --");
  for (const who of ["raj", "admin", "learner2", "learner", "mentor3", "anon"]) {
    const r = await offersOn(who, s1.id);
    const n = r.data?.view?.offers?.length ?? 0;
    saw("Read every offer on the pool", who, r, { allowed: r.ok && n > 0, note: r.ok ? `sees ${n} offer(s)` : null });
    if (who === "raj") check("the creator reads both offers, with each partner's plan", r.ok && n === 2 && r.data.view.canChoose === true
      && r.data.view.offers.every((o) => o.status === "open" && o.outline.length >= 10 && o.holdsTrackCredential === true), JSON.stringify(r.data?.view?.offers?.map((o) => [o.partnerName, o.status])));
    if (who === "admin") check("staff read both offers", r.ok && n === 2, `sees ${n}`);
    if (who === "learner2") check("a member cannot read the offers", r.ok && n === 0 && r.data.view.canChoose === false, `sees ${n}`);
    if (who === "learner") check("a stranger cannot read the offers", r.ok && n === 0, `sees ${n}`);
    if (who === "mentor3") check("a partner sees only their own offer", r.ok && n === 0 && r.data.view.myOffer?.id === offerP1, `sees ${n}, myOffer ${r.data?.view?.myOffer?.id}`);
    if (who === "anon") refusedWith("signed out, the offers are not readable at all", r, "UNAUTHENTICATED");
  }
  await shoot("s1-pool-creator-sees-offers", "raj", `/campaigns/${s1.id}`,
    "S1 - Raj (the creator) on his pool page: both partners' offers and plans, with the choice his to make.");
  await shoot("s1-pool-partner-has-offered", "mentor3", `/campaigns/${s1.id}`,
    "S1 - Sanjay (a BPSC partner) on the same pool after offering: his plan is with the creator; he cannot take the pool himself.");

  console.log("\n  -- S1: who may choose --");
  for (const [who, offerId] of [["learner2", offerP1], ["dual", offerP1], ["dual", offerP2], ["admin", offerP1], ["learner", offerP1], ["mentor3", offerP1]]) {
    const own = (who === "dual" && offerId === offerP2) || (who === "mentor3" && offerId === offerP1);
    const r = saw("Choose the partner", who, await choose(who, s1.id, offerId),
      { note: own ? "their own offer" : "Sanjay's offer" });
    refusedWith(`${label(who, SC)} cannot choose the pool's partner`, r, "FORBIDDEN");
  }
  const pick1 = saw("Choose the partner", "raj", await choose("raj", s1.id, offerP1), { note: "chose Sanjay" });
  allowedOk(`${label("raj", SC)} chooses Sanjay`, pick1);
  check("choosing locks the pool to Sanjay at the members' price", pick1.data?.campaign?.status === "mentor_accepted"
    && pick1.data?.campaign?.mentorId === ids.mentor3 && pick1.data?.campaign?.perLearnerPaise === PRICE1, JSON.stringify({ s: pick1.data?.campaign?.status, m: pick1.data?.campaign?.mentorId }));
  {
    const again = saw("Choose the partner", "raj", await choose("raj", s1.id, offerP2), { note: "a second choice" });
    refusedWith("a second partner cannot be chosen for a pool already taken", again, "CAMPAIGN_CLOSED");
    const v = await offersOn("raj", s1.id);
    const list = v.data?.view?.offers ?? [];
    check("Sanjay's offer is chosen and Anita's is closed (no longer listed as open)",
      list.length === 1 && list[0].id === offerP1 && list[0].status === "chosen", JSON.stringify(list.map((o) => [o.partnerName, o.status])));
    const anita = await offersOn("dual", s1.id);
    check("Anita has no open offer left on the pool", anita.ok && anita.data?.view?.myOffer === null, JSON.stringify(anita.data?.view?.myOffer));
    const w = saw("Withdraw an offer", "dual", await call("dual", "DELETE", `/api/campaigns/${s1.id}/offers/${offerP2}`), { note: "after it closed" });
    refusedWith("Anita cannot withdraw an offer that has already closed", w, "CONFLICT");
    const n1 = (await noticesOf("mentor3")).filter((x) => x.eventType === "pool_offer_chosen" && x.entityId === `${s1.id}:${offerP1}`);
    check("Sanjay is told he was chosen (pool_offer_chosen)", n1.length === 1, `${n1.length}`);
    const n2 = (await noticesOf("dual")).filter((x) => x.eventType === "pool_offer_closed" && x.entityId === `${s1.id}:${offerP2}`);
    check("Anita is told her offer closed (pool_offer_closed)", n2.length === 1, `${n2.length}`);
    for (const m of ["raj", "learner2", "rahul"]) {
      const n = (await noticesOf(m)).filter((x) => x.eventType === "mentor_accepted_campaign" && x.entityId === s1.id);
      check(`${NAME[m]} is told who will teach and that the price is locked`, n.length === 1, `${n.length}`);
    }
    const pub = await pool("learner2", s1.id);
    check("the pool page names Sanjay as its partner, for a member", pub.data?.mentor?.userId === ids.mentor3, JSON.stringify(pub.data?.mentor));
  }
  await shoot("s1-pool-chosen-creator-view", "raj", `/campaigns/${s1.id}`,
    "S1 - Raj's pool page after choosing: Sanjay is the partner and the price is locked.");

  const c1 = await runClass({
    poolId: s1.id, partner: "mentor3", bystanders: ["dual"], members: ["raj", "learner2", "rahul"],
    price: PRICE1, withParts: true, webhookFor: "learner2", secondNotice: true, shotPrefix: "s1", receiptFor: "learner2",
  });
  classesMade.push(c1);

  // ══ S2 ══════════════════════════════════════════════════════════════════
  SC = "S2";
  console.log("\n══ S2 · the creator invites a partner (general track) ══");
  const PRICE2 = 29900;
  const s2 = await createPool("S2", { verticalKey: "general", perLearnerPaise: PRICE2, floorLearners: 3, topic: "study plan for working learners" });
  await inviteAndJoin(s2.id, "raj", "learner2");
  const opened2 = await inviteAndJoin(s2.id, "raj", "rahul");
  check("S2 is open to partners once three members are in", opened2.status === "open_to_mentors", opened2.status);

  console.log("\n  -- S2: who may invite a partner --");
  const nobody = `nobody${noDigits(6)}`;
  for (const [who, username, code, why] of [
    ["learner2", "gita", "FORBIDDEN", "a member who did not start the pool"],
    ["learner", "gita", "FORBIDDEN", "a stranger"],
    ["raj", "ravi", "PARTNER_NOT_ELIGIBLE", "a learner with no active partner role (Ravi, outside the pool)"],
    ["raj", "rahul", "OWN_POOL", "a member of the pool (Rahul)"],
    ["raj", "priya", "OWN_POOL", "a member of the pool"],
    ["raj", "raj", "OWN_POOL", "the creator himself"],
    ["raj", nobody, "NOT_FOUND", "a username nobody has"],
  ]) {
    const r = saw("Invite a named partner to offer", who, await call(who, "POST", `/api/campaigns/${s2.id}/partner-invites`, { username }),
      { note: `invited ${username === nobody ? "an unknown name" : `@${username}`}` });
    refusedWith(`${label(who, SC)} inviting ${why} is refused`, r, code);
  }
  const inv = saw("Invite a named partner to offer", "raj", await call("raj", "POST", `/api/campaigns/${s2.id}/partner-invites`, { username: "@Gita" }),
    { note: "invited @gita" });
  check(`${label("raj", SC)} invites Gita by username`, inv.status === 201 && inv.data?.invited === true && inv.data?.partnerId === ids.gita, brief(inv) + " " + JSON.stringify(inv.data));
  const inv2 = await call("raj", "POST", `/api/campaigns/${s2.id}/partner-invites`, { username: "gita" });
  check("inviting Gita again changes nothing (200, invited: false)", inv2.status === 200 && inv2.data?.invited === false, brief(inv2) + " " + JSON.stringify(inv2.data));
  {
    const n = (await noticesOf("gita")).filter((x) => x.eventType === "pool_partner_invited" && x.entityId === `${s2.id}:${ids.gita}`);
    check("Gita is notified she was invited - once, though invited twice (pool_partner_invited)", n.length === 1, `${n.length} notices; ${n[0]?.subject ?? ""}`);
    const v = await offersOn("gita", s2.id);
    check("Gita's pool view says she was invited and may offer", v.data?.view?.invitedMe === true && v.data?.view?.canOffer === true,
      JSON.stringify({ invitedMe: v.data?.view?.invitedMe, canOffer: v.data?.view?.canOffer, refusal: v.data?.view?.refusal }));
    const p = await pool("raj", s2.id);
    check("an invitation decides nothing: the pool is still open with no partner", p.data?.campaign?.status === "open_to_mentors" && !p.data?.campaign?.mentorId,
      `${p.data?.campaign?.status}, ${p.data?.campaign?.mentorId}`);
    const cv = await offersOn("raj", s2.id);
    check("the creator sees the invitation, not yet answered", (cv.data?.view?.invites ?? []).some((i) => i.partnerId === ids.gita && i.offered === false),
      JSON.stringify(cv.data?.view?.invites));
  }
  await shoot("s2-pool-invited-partner-view", "gita", `/campaigns/${s2.id}`,
    "S2 - Gita on the pool she was invited to, before offering: the invitation is shown; the choice is still the creator's.");

  console.log("\n  -- S2: offers --");
  const og = saw("Offer to teach an open pool", "gita", await offer("gita", s2.id, OUTLINES.gita), { note: "invited" });
  allowedOk(`${label("gita", SC)} offers, with a plan`, og);
  const oa = saw("Offer to teach an open pool", "alex", await offer("alex", s2.id, OUTLINES.alex), { note: "uninvited" });
  allowedOk(`${label("alex", SC)} offers too, uninvited`, oa);
  {
    const cv = await offersOn("raj", s2.id);
    const list = cv.data?.view?.offers ?? [];
    check("the creator sees both offers; Gita's is marked invited and Alex's is not",
      list.length === 2 && list.find((o) => o.id === og.data?.offerId)?.invited === true && list.find((o) => o.id === oa.data?.offerId)?.invited === false,
      JSON.stringify(list.map((o) => [o.partnerName, o.invited])));
    const n = (await noticesOf("raj")).filter((x) => x.eventType === "pool_offer_received" && x.entityId === `${s2.id}:${og.data?.offerId}`);
    check("Raj is told the invited partner offered", n.length === 1, `${n.length}`);
  }
  await shoot("s2-pool-creator-invite-and-offers", "raj", `/campaigns/${s2.id}`,
    "S2 - Raj's pool page: his invitation to Gita, Gita's offer (marked invited) and Alex's uninvited offer.");
  for (const [who, offerId] of [["gita", og.data?.offerId], ["alex", og.data?.offerId], ["learner2", og.data?.offerId]]) {
    const r = saw("Choose the partner", who, await choose(who, s2.id, offerId), { note: who === "gita" ? "her own offer" : "Gita's offer" });
    refusedWith(`${label(who, SC)} cannot choose the pool's partner`, r, "FORBIDDEN");
  }
  const pick2 = saw("Choose the partner", "raj", await choose("raj", s2.id, og.data?.offerId), { note: "chose Gita" });
  allowedOk(`${label("raj", SC)} chooses Gita, the partner he invited`, pick2);
  check("the pool is Gita's at the members' price", pick2.data?.campaign?.status === "mentor_accepted" && pick2.data?.campaign?.mentorId === ids.gita,
    JSON.stringify({ s: pick2.data?.campaign?.status, m: pick2.data?.campaign?.mentorId }));
  {
    const n = (await noticesOf("alex")).filter((x) => x.eventType === "pool_offer_closed" && x.entityId === `${s2.id}:${oa.data?.offerId}`);
    check("Alex is told his offer closed", n.length === 1, `${n.length}`);
  }
  await shoot("s2-pool-chosen-creator-view", "raj", `/campaigns/${s2.id}`,
    "S2 - Raj's pool page after choosing Gita.");

  const c2 = await runClass({
    poolId: s2.id, partner: "gita", bystanders: ["mentor3", "alex"], members: ["raj", "learner2", "rahul"],
    price: PRICE2, withParts: false, webhookFor: "rahul", secondNotice: false, shotPrefix: "s2", receiptFor: "rahul",
  });
  classesMade.push(c2);

  // ══ Deadline (only if a pool past its deadline already exists) ═════════
  SC = "DEADLINE";
  console.log("\n══ A pool past its deadline ══");
  const mine = (await call("raj", "GET", "/api/campaigns?scope=mine")).data?.campaigns ?? [];
  const late = mine.find((c) => c.status === "open_to_mentors" && Date.parse(c.expiresAt) <= Date.now());
  if (late) {
    const r = saw("Offer to teach an open pool", "mentor3", await offer("mentor3", late.id, OUTLINES.mentor3), { note: "past the deadline" });
    refusedWith("nobody can offer on a pool past its deadline", r, "POOL_DEADLINE_PASSED");
  } else {
    notReachable("offering on, choosing for and accepting a pool past its deadline",
      "a pool's deadline is at least one day out (createCampaignSchema: expiresInDays >= 1) and this probe never rewrites a deadline or the clock; "
      + "no past-deadline open pool exists on this server. Covered on real Postgres by src/lib/db/pglite/poolPartnerChoice265.test.ts:232 "
      + "(\"refuses accepting a pool past its deadline with POOL_DEADLINE_PASSED\") and :460 (\"closes the choice at the deadline\"), and by "
      + "265's in-migration proof (265:1632-1646, 1907-1912)");
  }

  // ══ OFF ═════════════════════════════════════════════════════════════════
  SC = "OFF";
  console.log("\n══ OFF · the switch really gates it ══");
  const s0 = await createPool("OFF", { verticalKey: "bpsc", perLearnerPaise: 19900, floorLearners: 1, topic: "first come, first served" });
  check("a one-member pool at its own marker opens to partners at once", s0.status === "open_to_mentors", s0.status);
  const standing = saw("Offer to teach an open pool", "mentor3", await offer("mentor3", s0.id, OUTLINES.mentor3), { note: "while the switch is on" });
  allowedOk("while the switch is on, Sanjay leaves a standing offer", standing);
  await setRollout("enablePoolPartnerChoice", "none");
  {
    const v = await offersOn("dual", s0.id);
    check("with the switch off, a partner is offered ACCEPT, not offer", v.data?.view?.choiceMode === false && v.data?.view?.canAccept === true && v.data?.view?.canOffer === false,
      JSON.stringify({ choiceMode: v.data?.view?.choiceMode, canAccept: v.data?.view?.canAccept, canOffer: v.data?.view?.canOffer }));
  }
  {
    const r = saw("Offer to teach an open pool", "dual", await offer("dual", s0.id, OUTLINES.dual));
    refusedWith("with the switch off, an offer is refused", r, "FEATURE_DISABLED");
    const i = saw("Invite a named partner to offer", "raj", await call("raj", "POST", `/api/campaigns/${s0.id}/partner-invites`, { username: "gita" }));
    refusedWith("with the switch off, the creator cannot invite a partner", i, "FEATURE_DISABLED");
    const c = saw("Choose the partner", "raj", await choose("raj", s0.id, standing.data?.offerId), { note: "a standing offer" });
    refusedWith("with the switch off, the creator cannot choose even a standing offer", c, "FEATURE_DISABLED");
    const own = saw("Take the pool directly (POST /accept)", "raj", await accept("raj", s0.id, OUTLINES.raj));
    refusedWith("the creator still cannot accept their own pool", own, "OWN_POOL");
  }
  const first = saw("Take the pool directly (POST /accept)", "dual", await accept("dual", s0.id, OUTLINES.dual), { note: "first come" });
  check("with the switch off, the first verified partner to accept takes the pool",
    first.ok && first.data?.offered === false && first.data?.campaign?.status === "mentor_accepted" && first.data?.campaign?.mentorId === ids.dual,
    brief(first) + " " + JSON.stringify({ offered: first.data?.offered, s: first.data?.campaign?.status, m: first.data?.campaign?.mentorId }));
  {
    const second = saw("Take the pool directly (POST /accept)", "mentor3", await accept("mentor3", s0.id, OUTLINES.mentor3), { note: "second" });
    refusedWith("the second partner to accept is refused", second, "CAMPAIGN_CLOSED");
    const v = await offersOn("mentor3", s0.id);
    if (v.data?.view?.myOffer) {
      note(`Sanjay's standing offer is still "open" on a pool Anita has taken: mentor_accept_campaign (supabase/migrations/265_*.sql:547-549) moves the pool but closes no standing offer. `
        + "Harmless today (the page shows the offer panel only while the pool is open, and choose refuses CAMPAIGN_CLOSED), but the offer reads as live in pool_partner_view.myOffer");
    }
    const w = saw("Withdraw an offer", "mentor3", await call("mentor3", "DELETE", `/api/campaigns/${s0.id}/offers/${standing.data?.offerId}`), { note: "switch off" });
    allowedOk("a partner can still withdraw their own offer with the switch off", w);
  }
}

// ═══════════════════════════════════════════════════════════════════════
//  Report
// ═══════════════════════════════════════════════════════════════════════
const ACTION_ORDER = [
  "Start a pool",
  "Invite a learner into the pool",
  "Join a pool by invitation",
  "Invite a named partner to offer",
  "Offer to teach an open pool",
  "Take the pool directly (POST /accept)",
  "Read every offer on the pool",
  "Choose the partner",
  "Withdraw an offer",
  "Confirm the pool into a class (date and time)",
  "Add parts to the class",
  "Author payment stages (add, rename, move, remove)",
  "Pay for a seat (checkout)",
  "Capture a seat payment (local aggregator)",
  "Read an order's money (refund quote) - only its payer, learner, payee or finance staff",
  "Mark a payment stage delivered",
  "Move the class (reschedule)",
  "Reconfirm the new time",
  "Cancel the class",
];

function whoTable() {
  const rows = [];
  const actions = [...new Set([...ACTION_ORDER, ...observations.map((o) => o.action)])].filter((a) => observations.some((o) => o.action === a));
  for (const action of actions) {
    const group = (allowed) => {
      const seen = new Map();
      for (const o of observations.filter((x) => x.action === action && x.allowed === allowed)) {
        const k = `${label(o.actor, o.tag)} [${o.tag}] ${o.status}${o.code ? ` ${o.code}` : ""}${o.note ? ` - ${o.note}` : ""}`;
        seen.set(k, (seen.get(k) ?? 0) + 1);
      }
      return [...seen].map(([k, n]) => (n > 1 ? `${k} (x${n})` : k));
    };
    rows.push({ action, allowed: group(true), refused: group(false) });
  }
  return rows;
}

function printTable(rows) {
  console.log("\n══ WHO CONTROLS WHAT (observed over HTTP in this run) ══");
  console.log("  S1 = partners ask, the creator chooses · S2 = the creator invites a partner · OFF = enablePoolPartnerChoice off");
  for (const r of rows) {
    console.log(`\n  ${r.action}`);
    console.log(`    allowed: ${r.allowed.length ? r.allowed.join("\n             ") : "-"}`);
    console.log(`    refused: ${r.refused.length ? r.refused.join("\n             ") : "-"}`);
  }
}

function writeReadme(rows, flagReport) {
  if (NO_SHOTS || shots.length === 0) return null;
  mkdirSync(SHOT_DIR, { recursive: true });
  const lines = [];
  lines.push("# Pool partner choice, end to end - who controls a pool");
  lines.push("");
  lines.push(`Captured ${T0.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST by \`scripts/probe-pool-partner-choice-e2e.mjs\` (run \`${RUN}\`) against ${BASE} (DB_DRIVER=pglite).`);
  lines.push(`Result: ${passed} passed, ${failed} failed, ${unreachable.length} not reachable without waiting for real time.`);
  lines.push("");
  lines.push("- **S1** - Raj starts a priced BPSC pool; Priya and Rahul join by invitation; Sanjay and Anita offer; Raj chooses Sanjay, who runs the class and is paid.");
  lines.push("- **S2** - Raj invites Gita by username; Gita (and Alex, uninvited) offer; Raj chooses Gita, who runs the class and is paid.");
  lines.push("");
  lines.push("## Screens");
  lines.push("");
  lines.push("| File | Who is looking | Page | What it shows | HTTP |");
  lines.push("|---|---|---|---|---|");
  for (const s of shots) {
    lines.push(`| \`${s.file}\` | ${label(s.who, s.tag)} | \`${s.path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, (m) => `${m.slice(0, 8)}...`)}\` | ${s.caption} (${s.width}px) | ${s.status ?? "-"}${s.errors.length ? ` - ${s.errors.length} page error(s)` : ""} |`);
  }
  lines.push("");
  lines.push("## Who controls what (observed)");
  lines.push("");
  lines.push("| Action | Allowed | Refused |");
  lines.push("|---|---|---|");
  for (const r of rows) lines.push(`| ${r.action} | ${r.allowed.join("<br>") || "-"} | ${r.refused.join("<br>") || "-"} |`);
  if (failures.length) {
    lines.push("");
    lines.push("## Failed checks");
    lines.push("");
    for (const f of failures) lines.push(`- [${f.tag}] ${f.text}${f.detail ? ` - ${f.detail}` : ""}`);
  }
  if (notes.length) {
    lines.push("");
    lines.push("## Notes");
    lines.push("");
    for (const n of notes) lines.push(`- [${n.tag}] ${n.text}`);
  }
  if (unreachable.length) {
    lines.push("");
    lines.push("## Not reachable in a probe without waiting for real time");
    lines.push("");
    for (const u of unreachable) lines.push(`- [${u.tag}] ${u.text} - ${u.why}`);
  }
  if (flagReport?.length) {
    lines.push("");
    lines.push("## Switches touched, and put back");
    lines.push("");
    for (const f of flagReport) lines.push(`- \`${f.key}\`: rollout ${f.before.rollout} -> all -> ${f.now?.rollout} (${f.same ? "restored exactly" : "DRIFTED"})`);
  }
  const file = join(SHOT_DIR, "README.md");
  writeFileSync(file, lines.join("\n") + "\n", "utf8");
  return file;
}

let exitCode = 0;
let flagReport = [];
try {
  await main();
} catch (e) {
  if (e instanceof CannotRun) {
    console.log(`\n  CANNOT RUN [${SC}] ${e.message}`);
    exitCode = 2;
  } else {
    console.log(`\n  CRASHED [${SC}] ${e?.stack ?? e}`);
    exitCode = 1;
  }
} finally {
  // Classes first (they hold the partners' slots), then flags.
  if (BASE) {
    console.log("\n── Clean-up ──");
    const prev = SC;
    for (const made of classesMade) {
      SC = made.tag;
      const r = saw("Cancel the class", made.partner, await call(made.partner, "POST", `/api/sessions/${made.sessionId}/cancel`, {
        reason: "Pool choice probe clean-up: a disposable class is withdrawn from the catalogue",
      }).catch((err) => ({ ok: false, status: 0, code: String(err) })), { note: "clean-up" });
      console.log(`  ${label(made.partner, made.tag)} cancels the ${made.tag} class: ${brief(r)}${r.ok ? `, abandonment flag ${r.data?.abandonmentFlagged === true}` : ""}`);
      if (r.ok && r.data?.abandonmentFlagged === true) note(`cancelling the ${made.tag} class raised an abandonment flag against ${NAME[made.partner]}`);
    }
    SC = prev;
    try {
      flagReport = await restoreFlags();
      for (const f of flagReport) {
        console.log(`  ${f.same ? "restored" : "DRIFTED "} ${f.key}: ${JSON.stringify(f.now)}`);
        if (!f.same) { failed++; failures.push({ tag: "CLEANUP", text: `flag ${f.key} did not come back as it was`, detail: `${JSON.stringify(f.before)} -> ${JSON.stringify(f.now)}` }); }
      }
    } catch (e) {
      failed++;
      failures.push({ tag: "CLEANUP", text: "flags could not be restored", detail: String(e?.message ?? e) });
      console.log(`  FAIL flags could not be restored: ${e?.message ?? e}`);
    }
  }
  if (browser) await browser.close().catch(() => {});

  const rows = whoTable();
  printTable(rows);
  const readme = writeReadme(rows, flagReport);

  if (notes.length) {
    console.log("\n══ Notes ══");
    for (const n of notes) console.log(`  [${n.tag}] ${n.text}`);
  }
  if (unreachable.length) {
    console.log("\n══ Not reachable without waiting for real time ══");
    for (const u of unreachable) console.log(`  [${u.tag}] ${u.text}\n      ${u.why}`);
  }
  if (failures.length) {
    console.log("\n══ Failures ══");
    for (const f of failures) console.log(`  [${f.tag}] ${f.text}${f.detail ? `\n      ${f.detail}` : ""}`);
  }
  if (readme) console.log(`\n  screenshots + README: ${dirname(readme)}`);
  if (exitCode === 0 && failed > 0) exitCode = 1;
  console.log(`\n  ${exitCode === 0 ? "PASS" : exitCode === 2 ? "CANNOT RUN" : "FAIL"} - ${passed} passed, ${failed} failed, ${unreachable.length} not reachable\n`);
  process.exit(exitCode);
}
