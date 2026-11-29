#!/usr/bin/env node
/**
 * The double-click races, against the REAL Supabase QA database.
 *
 * Outside review, 12 Oct: "was the race test run against the real QA
 * database? Behind PGlite (single connection) the two requests would just
 * queue." Right: `probe-race-conditions.mjs` signs in through the local-only
 * `mock-signin` and runs on PGlite, where concurrency is reasoned, not shown.
 * This one signs in through the real `/login` (QA test personas, credentials
 * in .env.local), fires five identical requests at once at a Supabase-driver
 * server, and asserts on the RESULTING ROWS, read straight from QA Postgres —
 * five 200s are fine if one seat or one order exists afterwards.
 *
 *   node scripts/probe-race-conditions-qa.mjs <base>   (a DB_DRIVER=supabase server)
 *
 * Cases: five simultaneous checkouts for one seat (at most one open order),
 * five simultaneous enrolments in one free class (at most one seat row).
 * `enablePayments` is switched on as the admin for the checkout case and
 * restored exactly (lib/flag-switch.mjs). QA only: refuses any other driver.
 */
import { chromium } from "playwright";
import pg from "pg";
import { connectPg, envLocal } from "./lib/db-backup.mjs";
import { flagSwitch } from "./lib/flag-switch.mjs";

const BASE = process.argv[2] ?? "http://localhost:3300";
const env = { ...envLocal(), ...process.env };
const BURST = 5;
const WHO = "RAHUL"; // a learner the QA app journeys do not use, so the two never collide
let bad = 0;
const check = (label, pass, detail) => { console.log(`  ${pass ? "PASS" : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`); if (!pass) bad++; };

const health = await fetch(`${BASE}/api/health`).then((r) => r.json()).catch(() => null);
if (health?.data?.driver !== "supabase") { console.error(`refused: ${BASE} is not a Supabase-driver server`); process.exit(2); }
for (const w of [WHO, "ADMIN"]) if (!env[`QA_TEST_${w}_EMAIL`] || !env[`QA_TEST_${w}_PASSWORD`]) { console.error(`QA_TEST_${w}_* missing`); process.exit(2); }

const { client: db } = await connectPg(pg, env.SUPABASE_DB_URL_QA, "probe-race-conditions-qa");
const { rows: [marker] } = await db.query("select value from public.environment_marker limit 1").catch(() => ({ rows: [] }));
if (marker && marker.value !== "qa") { console.error("refused: not the QA database"); process.exit(2); }

const browser = await chromium.launch();
async function signedIn(who) {
  const ctx = await browser.newContext(); const page = await ctx.newPage();
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded", timeout: 120000 });
  await page.locator("#email").fill(env[`QA_TEST_${who}_EMAIL`]);
  await page.locator("#password").fill(env[`QA_TEST_${who}_PASSWORD`]);
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60000 }), page.getByRole("button", { name: "Sign in", exact: true }).click()]);
  const cookie = (await ctx.cookies(BASE)).map((c) => `${c.name}=${c.value}`).join("; ");
  return { ctx, cookie };
}
const call = async (cookie, method, path, body) => {
  const r = await fetch(`${BASE}${path}`, { method, headers: { "content-type": "application/json", cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => ({})); return { status: r.status, ok: j.ok, code: j.error?.code, data: j.data };
};
const burst = (cookie, method, path, body) => Promise.all(Array.from({ length: BURST }, () => call(cookie, method, path, body)));
const summarise = (rs) => `${rs.filter((r) => r.ok === true).length}/${rs.length} accepted${[...new Set(rs.filter((r) => r.ok !== true).map((r) => r.code ?? r.status))].map((c) => `, ${c}`).join("")}`;

const learner = await signedIn(WHO);
const admin = await signedIn("ADMIN");
const { rows: [me] } = await db.query("select id from auth.users where lower(email) = lower($1)", [env[`QA_TEST_${WHO}_EMAIL`]]);
console.log(`\n  races on real Supabase QA — ${BASE}, as ${WHO.toLowerCase()} (${String(me?.id).slice(0, 8)}…)\n`);

const sw = flagSwitch(BASE, async () => admin.cookie, "race-probe-qa");
try {
  // ── Five checkouts at once for one seat ───────────────────────────────
  console.log("=== five simultaneous checkouts for ONE seat ===");
  const { rows: paid } = await db.query(`
    select s.id, s.title from public.sessions s
     where s.price_paise > 0 and s.status = 'scheduled' and s.scheduled_at > now() + interval '1 day' and s.visibility = 'public'
       and not exists (select 1 from public.payment_orders o where o.session_id = s.id and o.learner_id = $1)
       and not exists (select 1 from public.session_participants p where p.session_id = s.id and p.user_id = $1)
     order by s.scheduled_at limit 5`, [me.id]);
  await sw.set("enablePayments", true);
  let raced = false;
  for (const s of paid) {
    const rs = await burst(learner.cookie, "POST", "/api/payments/checkout", { sessionId: s.id });
    if (rs.every((r) => r.code === "FEATURE_DISABLED" || r.code === "VALIDATION_FAILED")) continue;
    raced = true;
    const { rows: [n] } = await db.query("select count(*)::int c, count(distinct gateway_order_id)::int g from public.payment_orders where session_id = $1 and learner_id = $2", [s.id, me.id]);
    const ids = new Set(rs.filter((r) => r.ok === true).map((r) => r.data?.gatewayOrderId).filter(Boolean));
    console.log(`  "${s.title}": ${summarise(rs)}`);
    check("the requests reached checkout (not stopped by a flag)", true);
    check("at most ONE payment order exists for the seat", n.c <= 1, `${n.c} order row(s), ${n.g} gateway order(s)`);
    check("every accepted response names the same gateway order", ids.size <= 1, `${ids.size} distinct`);
    break;
  }
  if (!raced) check("found a priced future class to race on", false, `${paid.length} candidate(s), all refused before the logic`);
  await sw.restore();

  // ── Five enrolments at once in one free class ─────────────────────────
  console.log("\n=== five simultaneous enrolments in ONE free class ===");
  const { rows: free } = await db.query(`
    select s.id, s.title, s.capacity from public.sessions s
     where s.price_paise = 0 and s.status = 'scheduled' and s.scheduled_at > now() + interval '1 day' and s.visibility = 'public'
       and not exists (select 1 from public.session_participants p where p.session_id = s.id and p.user_id = $1)
     order by s.scheduled_at limit 5`, [me.id]);
  let enrolled = false;
  for (const s of free) {
    const { rows: [b] } = await db.query("select count(*)::int c from public.session_participants where session_id = $1 and seat_status <> 'released'", [s.id]);
    if (b.c >= s.capacity) continue;
    const rs = await burst(learner.cookie, "POST", `/api/sessions/${s.id}/enrol`, {});
    const { rows: [mine] } = await db.query("select count(*)::int c from public.session_participants where session_id = $1 and user_id = $2", [s.id, me.id]);
    const { rows: [a] } = await db.query("select count(*)::int c from public.session_participants where session_id = $1 and seat_status <> 'released'", [s.id]);
    console.log(`  "${s.title}": ${summarise(rs)}`);
    check("the requests reached enrolment", rs.some((r) => r.ok === true || (r.code && r.code !== "FEATURE_DISABLED")), rs.map((r) => r.code ?? r.status).join(", "));
    check("exactly ONE seat row exists for the learner", mine.c === 1, `${mine.c} row(s)`);
    check("the class lost at most one seat", a.c - b.c <= 1, `${b.c} → ${a.c}`);
    // Leave QA as found: give the seat back through the product's own path.
    const w = await call(learner.cookie, "POST", `/api/sessions/${s.id}/withdraw`, {});
    console.log(`  cleanup: withdraw ${w.ok ? "done" : `${w.status} ${w.code ?? ""}`}`);
    enrolled = true; break;
  }
  if (!enrolled) check("found a free future class with a seat", false, `${free.length} candidate(s)`);
} finally {
  await sw.restore().catch(() => {});
  await learner.ctx.close(); await admin.ctx.close(); await browser.close(); await db.end();
}
console.log(`\n=== ${bad === 0 ? "concurrency holds on real Postgres" : `${bad} FAILURE(S)`} ===`);
process.exit(bad === 0 ? 0 : 1);
