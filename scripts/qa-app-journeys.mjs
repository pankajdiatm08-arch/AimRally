#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE APP, ON THE REAL SUPABASE QA PROJECT, SIGNED IN THE REAL WAY
 * ═══════════════════════════════════════════════════════════════════════
 *  Every other journey runs on PGlite and signs in through
 *  `/api/dev/mock-signin`, which a Supabase-backed server rightly does not
 *  have. This one drives a server whose `/api/health` says
 *  `driver: "supabase"` — real Postgres, real RLS, real GoTrue — and signs
 *  in through the actual `/login` form with the QA test personas that
 *  `scripts/qa-test-personas.mjs` prepared (credentials in .env.local).
 *
 *  By default it READS. No class is joined, paid for or published: this is
 *  the owner's QA project and the point is to prove the shipped surfaces
 *  work against it, not to fill it with test debris.
 *
 *  `--payments` adds ONE opt-in money lane: the app, REAL Razorpay (test
 *  keys — no real money) and Supabase QA together. It needs a server with
 *  `PAYMENTS_DRY_RUN` unset and the Razorpay test keys, refuses otherwise,
 *  switches `enablePayments` on through the admin API (audited) and puts
 *  the flag back exactly in `finally`. It LEAVES BEHIND one captured test
 *  order for the QA learner on the paid seed class, with its ledger and
 *  notification rows — which is what a QA project is for. A re-run reuses
 *  that order (checkout is idempotent), and the replay check covers it.
 *
 *  ⚠️  WHAT THIS LANE IS — A SIMULATED CAPTURE-EVENT INTEGRATION TEST.
 *
 *      The ORDER is real: created at Razorpay with the test keys and read
 *      back from Razorpay's API. The CAPTURE is not: no payment sheet is
 *      driven and Razorpay never captures anything. This script builds a
 *      `payment.captured` event in Razorpay's envelope and signs it with the
 *      real webhook secret, which proves our webhook path (signature check,
 *      forgery refused, idempotent replay, ledger, orders page) — not that
 *      a provider-originated payment, refund or settlement reconciles. The
 *      7 Oct external review asked for that distinction to be stated, and
 *      the owner chose to keep this test and label it rather than add a
 *      provider-driven lane now. Labelled so in every step name and in
 *      STATUS / GO_LIVE.
 *
 *  Every step is photographed, pass or fail, at 390 and 1280:
 *    screenshots/supabase-qa/NN-<persona>-<step>-w<width>--<pass|fail>.png
 *  A page error or a 5xx is a failure even when the text check passes.
 *
 *  Exit 0 all pass · 1 any failure · 2 could not run (server not on the
 *  Supabase driver, or no QA credentials).
 *
 *  Usage: node scripts/qa-app-journeys.mjs [baseUrl] [--payments]   (default :3300)
 * ═══════════════════════════════════════════════════════════════════════
 */
import { chromium } from "playwright";
import { createHmac } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { flagSwitch } from "./lib/flag-switch.mjs";

const BASE = (process.argv.find((a) => a.startsWith("http")) ?? "http://127.0.0.1:3300").replace(/\/$/, "");
// `QA_SHOTS_DIR` puts a run under a dated parent (screenshots/<YYYYMMDD-HHMM>/…)
// so successive evidence sets sit side by side instead of overwriting.
const OUT = process.env.QA_SHOTS_DIR ?? join("screenshots", "supabase-qa");

const env = Object.fromEntries(
  (existsSync(".env.local") ? readFileSync(".env.local", "utf8") : "")
    .split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l))
    .map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }),
);
const cred = (who) => ({ email: env[`QA_TEST_${who}_EMAIL`], password: env[`QA_TEST_${who}_PASSWORD`] });

const health = await fetch(`${BASE}/api/health`).then((r) => r.json()).catch(() => null);
if (health?.data?.driver !== "supabase") {
  console.error(`  ${BASE} is not a Supabase-driver server (driver: ${health?.data?.driver ?? "unreachable"}) — this journey proves nothing elsewhere`);
  process.exit(2);
}
for (const who of ["LEARNER", "PARTNER", "ADMIN"]) {
  if (!cred(who).email || !cred(who).password) { console.error(`  QA_TEST_${who}_* missing — run scripts/qa-test-personas.mjs --apply`); process.exit(2); }
}

mkdirSync(OUT, { recursive: true });
for (const f of readdirSync(OUT)) if (f.endsWith(".png")) unlinkSync(join(OUT, f));

const PARTNER_ID = "00000000-0000-0000-0000-000000000002";
let n = 0, pass = 0, fail = 0;
const failures = [];

async function step(page, persona, name, width, fn) {
  n++;
  const errors = [];
  const onErr = (e) => errors.push(String(e.message ?? e).slice(0, 160));
  page.on("pageerror", onErr);
  let ok = false, detail = "";
  try {
    const r = await fn();
    ok = r.ok; detail = r.detail ?? "";
  } catch (e) {
    ok = false; detail = String(e.message ?? e).split("\n")[0].slice(0, 200);
  }
  await page.waitForTimeout(400);
  page.off("pageerror", onErr);
  if (errors.length) { ok = false; detail = `${detail} page error: ${errors[0]}`.trim(); }
  const file = join(OUT, `${String(n).padStart(2, "0")}-${persona}-${name}-w${width}--${ok ? "pass" : "fail"}.png`);
  await page.screenshot({ path: file, fullPage: false }).catch(() => {});
  if (ok) pass++; else { fail++; failures.push(`${persona} ${name} @${width}: ${detail}`); }
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${persona.padEnd(9)} ${name.padEnd(28)} @${width}  ${detail}`);
  return ok;
}

const visit = async (page, path) => {
  const res = await page.goto(BASE + path, { waitUntil: "domcontentloaded", timeout: 120_000 });
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});
  return res?.status() ?? 0;
};
const text = (page) => page.locator("body").innerText().then((t) => t.replace(/\s+/g, " "));

async function signIn(page, who) {
  await visit(page, "/login");
  const { email, password } = cred(who);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await Promise.all([
    page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60_000 }),
    page.getByRole("button", { name: "Sign in", exact: true }).click(),
  ]);
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});
  const me = await page.evaluate(async () => (await fetch("/api/me", { cache: "no-store" })).status);
  return { ok: me === 200, detail: `landed on ${new URL(page.url()).pathname}, /api/me ${me}` };
}

const browser = await chromium.launch();
console.log(`\n  Supabase QA journeys — ${BASE} (driver supabase)\n`);

// `--prime` only sets up a stale test-mode order; the read-only tour is the
// main run's job, against the live server that follows it.
for (const width of process.argv.includes("--prime") ? [] : [390, 1280]) {
  const ctx = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 } });
  const page = await ctx.newPage();

  // ── Signed out ──────────────────────────────────────────────────────────
  await step(page, "anonymous", "landing", width, async () => {
    const s = await visit(page, "/"); const t = await text(page);
    return { ok: s === 200 && /AimRally/.test(t), detail: `HTTP ${s}` };
  });
  await step(page, "anonymous", "discover", width, async () => {
    const s = await visit(page, "/discover");
    const links = await page.locator('a[href^="/sessions/"], a[href^="/campaigns/"]').count();
    return { ok: s === 200 && links > 0, detail: `HTTP ${s}, ${links} class/pool link(s)` };
  });
  await step(page, "anonymous", "search-bpsc", width, async () => {
    const s = await visit(page, "/search?q=bpsc");
    const links = await page.locator('a[href^="/sessions/"]').count();
    return { ok: s === 200 && links > 0, detail: `HTTP ${s}, ${links} result link(s)` };
  });
  await step(page, "anonymous", "partner-profile", width, async () => {
    const s = await visit(page, `/mentors/${PARTNER_ID}`); const t = await text(page);
    return { ok: s === 200 && /Qualifier|verified/i.test(t), detail: `HTTP ${s}` };
  });
  await step(page, "anonymous", "login-form", width, async () => {
    const s = await visit(page, "/login");
    const pw = await page.locator("#password").count();
    return { ok: s === 200 && pw === 1, detail: `HTTP ${s}, password field ${pw ? "shown" : "absent"}` };
  });

  // ── Learner ─────────────────────────────────────────────────────────────
  await step(page, "learner", "sign-in", width, () => signIn(page, "LEARNER"));
  await step(page, "learner", "discover", width, async () => {
    const s = await visit(page, "/discover");
    const links = await page.locator('a[href^="/sessions/"], a[href^="/campaigns/"]').count();
    return { ok: s === 200 && links > 0, detail: `HTTP ${s}, ${links} link(s)` };
  });
  let firstClass = null;
  await step(page, "learner", "open-class", width, async () => {
    await visit(page, "/search?q=bpsc");
    firstClass = await page.locator('a[href^="/sessions/"]').first().getAttribute("href");
    const s = await visit(page, firstClass ?? "/sessions/none");
    return { ok: s === 200 && Boolean(firstClass), detail: `${firstClass} HTTP ${s}` };
  });
  await step(page, "learner", "checkout-closed", width, async () => {
    // Payments are OFF on QA, so checkout must say so — not crash, not charge.
    const s = await visit(page, `${firstClass}/checkout`); const t = await text(page);
    return { ok: s < 500 && !/Application error|Internal Server Error/i.test(t), detail: `HTTP ${s}` };
  });
  await step(page, "learner", "learning-profile", width, async () => {
    const s = await visit(page, "/settings/profile"); const t = await text(page);
    // Admin switch is OFF on QA: the personalization switch must not render.
    const sw = /More personalized recommendations/i.test(t);
    return { ok: s === 200 && !sw, detail: `HTTP ${s}, personalization switch ${sw ? "VISIBLE (flag is off!)" : "absent, as it must be"}` };
  });
  await step(page, "learner", "notifications", width, async () => {
    const s = await visit(page, "/notifications");
    return { ok: s === 200, detail: `HTTP ${s}` };
  });
  await step(page, "learner", "cannot-open-admin", width, async () => {
    const s = await visit(page, "/admin/flags"); const t = await text(page);
    return { ok: !/Release controls/.test(t), detail: `HTTP ${s}, ${/Release controls/.test(t) ? "ADMIN CONSOLE SHOWN" : "refused"}` };
  });
  await ctx.clearCookies();

  // ── Verified partner ────────────────────────────────────────────────────
  await step(page, "partner", "sign-in", width, () => signIn(page, "PARTNER"));
  await step(page, "partner", "demand", width, async () => {
    const s = await visit(page, "/mentor/demand"); const t = await text(page);
    return { ok: s === 200 && !/Application error/i.test(t), detail: `HTTP ${s}` };
  });
  await step(page, "partner", "own-public-profile", width, async () => {
    const s = await visit(page, `/mentors/${PARTNER_ID}`);
    return { ok: s === 200, detail: `HTTP ${s}` };
  });
  await ctx.clearCookies();

  // ── Staff admin ─────────────────────────────────────────────────────────
  await step(page, "admin", "sign-in", width, () => signIn(page, "ADMIN"));
  await step(page, "admin", "consoles-index", width, async () => {
    const s = await visit(page, "/admin");
    return { ok: s === 200, detail: `HTTP ${s}` };
  });
  await step(page, "admin", "flag-console", width, async () => {
    const s = await visit(page, "/admin/flags");
    // The count line replaces "Loading controls…" once the first response lands.
    await page.getByText(/controls shown/).first().waitFor({ timeout: 30_000 }).catch(() => {});
    const t = await text(page);
    return { ok: s === 200 && /controls shown/.test(t), detail: `HTTP ${s}` };
  });
  await step(page, "admin", "verifications", width, async () => {
    const s = await visit(page, "/admin/verifications");
    return { ok: s === 200, detail: `HTTP ${s}` };
  });
  await ctx.close();
}

/* ── Opt-in: the app + REAL Razorpay (test keys) + Supabase QA ─────────────
 *
 * Same paid seed class the PGlite money journey uses. Two browser contexts,
 * because the flag is flipped AS the admin while checkout runs AS the
 * learner, and each request must carry its own session cookies.
 */
/*
 * `--session <id>` picks the class to try first (one the QA learner has
 * already paid for is skipped — see the lane below). `--prime` runs ONLY checkout, against a DRY-RUN server: it
 * leaves an unpaid order bound to `mock_order_…` — the exact state that,
 * before 233, stranded a learner once the live gateway took over. Run it,
 * restart the server live, then run `--payments` on the same session.
 */
const sessionArg = process.argv.indexOf("--session");
const PRIME = process.argv.includes("--prime");
if (PRIME) {
  const session = sessionArg === -1 ? null : process.argv[sessionArg + 1];
  if (!session) { console.error("  --prime needs --session <id>"); process.exit(2); }
  const width = 1280;
  const adminCtx = await browser.newContext({ viewport: { width, height: 900 } });
  const learnerCtx = await browser.newContext({ viewport: { width, height: 900 } });
  const adminPage = await adminCtx.newPage();
  const page = await learnerCtx.newPage();
  const cookieOf = async (ctx) => (await ctx.cookies(BASE)).map((c) => `${c.name}=${c.value}`).join("; ");
  const sw = flagSwitch(BASE, () => cookieOf(adminCtx), "qa-razorpay-prime");
  try {
    await step(adminPage, "admin", "prime-sign-in", width, () => signIn(adminPage, "ADMIN"));
    await step(adminPage, "admin", "prime-server-is-dry-run", width, async () => {
      const j = await fetch(`${BASE}/api/admin/flags`, { headers: { cookie: await cookieOf(adminCtx) } }).then((r) => r.json()).catch(() => ({}));
      const rd = j?.data?.paymentsReadiness;
      return { ok: rd?.dryRun === true, detail: `dryRun ${rd?.dryRun}` };
    });
    await sw.set("enablePayments", true);
    await step(page, "learner", "prime-sign-in", width, () => signIn(page, "LEARNER"));
    await step(page, "learner", "prime-test-mode-order", width, async () => {
      const res = await fetch(`${BASE}/api/payments/checkout`, {
        method: "POST", headers: { "content-type": "application/json", cookie: await cookieOf(learnerCtx) },
        body: JSON.stringify({ sessionId: session }),
      });
      const body = await res.json().catch(() => ({}));
      const d = body.data ?? {};
      return { ok: body.ok === true && String(d.gatewayOrderId).startsWith("mock_order_") && d.dryRun === true, detail: `${res.status} ${d.gatewayOrderId} dryRun ${d.dryRun}` };
    });
  } finally {
    await sw.restore().catch(() => {});
    await adminCtx.close();
    await learnerCtx.close();
  }
}

if (process.argv.includes("--payments")) {
  const PAID_SESSION = sessionArg === -1 ? "11111111-1111-4111-8111-000000000009" : process.argv[sessionArg + 1];
  const width = 1280;
  const adminCtx = await browser.newContext({ viewport: { width, height: 900 } });
  const learnerCtx = await browser.newContext({ viewport: { width, height: 900 } });
  const adminPage = await adminCtx.newPage();
  const page = await learnerCtx.newPage();
  const cookieOf = async (ctx) => (await ctx.cookies(BASE)).map((c) => `${c.name}=${c.value}`).join("; ");
  const sw = flagSwitch(BASE, () => cookieOf(adminCtx), "qa-razorpay-lane");
  const rzAuth = "Basic " + Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString("base64");
  // Letters only: the anti-solicitation scan reads long digit runs as phone numbers.
  const letters = () => Array.from({ length: 12 }, () => "abcdefghijkmnpqrstuvwxyz"[Math.floor(Math.random() * 24)]).join("");
  const signHook = (raw) => createHmac("sha256", env.RAZORPAY_WEBHOOK_SECRET ?? "").update(raw).digest("hex");
  const postHook = async (raw, signature) => {
    const r = await fetch(`${BASE}/api/payments/webhook`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-razorpay-signature": signature },
      body: raw, // the SAME string that was signed — an HMAC is over exact bytes
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };

  try {
    await step(adminPage, "admin", "pay-sign-in", width, () => signIn(adminPage, "ADMIN"));
    const ready = await step(adminPage, "admin", "pay-gateway-is-real", width, async () => {
      if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET || !env.RAZORPAY_WEBHOOK_SECRET) {
        return { ok: false, detail: "RAZORPAY_* test keys are not in .env.local" };
      }
      const j = await fetch(`${BASE}/api/admin/flags`, { headers: { cookie: await cookieOf(adminCtx) } }).then((r) => r.json()).catch(() => ({}));
      const rd = j?.data?.paymentsReadiness;
      if (!rd) return { ok: false, detail: "no paymentsReadiness in /api/admin/flags" };
      // A dry-run server would "pass" every step below against the mock aggregator.
      const real = rd.dryRun === false && rd.credentialsPresent === true && rd.webhookSecretPresent === true && !rd.blockedBy;
      return { ok: real, detail: `dryRun ${rd.dryRun}, keys ${rd.credentialsPresent}, webhook secret ${rd.webhookSecretPresent}${rd.blockedBy ? ` — ${rd.blockedBy}` : ""}` };
    });

    if (ready) {
      await sw.set("enablePayments", true);
      await step(page, "learner", "pay-sign-in", width, () => signIn(page, "LEARNER"));
      await step(page, "learner", "pay-checkout-page", width, async () => {
        const s = await visit(page, `/sessions/${PAID_SESSION}/checkout`); const t = await text(page);
        return { ok: s === 200 && !/Application error|Internal Server Error/i.test(t), detail: `HTTP ${s}` };
      });

      // ⚠️  A RE-RUN NEEDS A CLASS THE LEARNER HAS NOT PAID FOR. This lane once
      //     re-used its order ("checkout is idempotent"), but since 267 a seat
      //     paid in full is refused at checkout ("nothing left to pay for"),
      //     and a fresh capture event against an order already captured is a
      //     SECOND payment that 267 refunds — at the real gateway, for a
      //     payment that never happened. So the lane walks the priced, future,
      //     public classes with a seat left, starting with `--session` (or the
      //     seed class), and uses the first one whose checkout opens an order.
      //     One order per run, as before; a class already paid for is skipped.
      const checkout = async (sessionId) => {
        const res = await fetch(`${BASE}/api/payments/checkout`, {
          method: "POST",
          headers: { "content-type": "application/json", cookie: await cookieOf(learnerCtx) },
          body: JSON.stringify({ sessionId }),
        });
        return { status: res.status, body: await res.json().catch(() => ({})) };
      };
      const listed = await fetch(`${BASE}/api/sessions`).then((r) => r.json()).catch(() => ({}));
      const soon = Date.now() + 2 * 86_400_000; // clear of any start-time cut-off
      const candidates = [PAID_SESSION, ...((listed?.data?.sessions ?? [])
        .filter((s) => s.id !== PAID_SESSION && s.status === "scheduled" && s.visibility === "public"
          && s.pricePaise > 0 && s.seatsLeft > 0 && Date.parse(s.scheduledAt) > soon)
        .map((s) => s.id))];

      let order = null;
      let paidSession = null;
      const skipped = [];
      await step(page, "learner", "pay-checkout-creates-order", width, async () => {
        for (const sessionId of candidates) {
          const r = await checkout(sessionId);
          if (r.status === 409) { skipped.push(`${sessionId.slice(-4)}: ${r.body?.error?.message ?? "409"}`); continue; }
          // Checkout answers 201 Created (and 200 when it hands back an existing unpaid order).
          if ((r.status !== 200 && r.status !== 201) || r.body.ok !== true) return { ok: false, detail: `checkout ${sessionId.slice(-4)} ${r.status}: ${JSON.stringify(r.body).slice(0, 200)}` };
          const d = r.body.data ?? {};
          order = { orderId: d.orderId, gatewayOrderId: d.gatewayOrderId, amountPaise: d.amountPaise, dryRun: d.dryRun };
          paidSession = sessionId;
          const ok = d.dryRun === false && /^order_[A-Za-z0-9]+$/.test(String(d.gatewayOrderId)) && Number.isInteger(d.amountPaise) && d.amountPaise > 0;
          return { ok, detail: `class …${sessionId.slice(-4)}: ${d.gatewayOrderId} · ${d.amountPaise} paise · dryRun ${d.dryRun}${skipped.length ? ` (skipped ${skipped.length} already paid)` : ""}` };
        }
        return { ok: false, detail: `no class left that the QA learner has not paid for (${candidates.length} tried: ${skipped.join("; ").slice(0, 200)})` };
      });
      // Every skip must be the "already paid" refusal, in words a learner can read.
      if (skipped.length) {
        await step(page, "learner", "pay-already-paid-is-said-plainly", width, async () => {
          const plain = skipped.every((s) => /already paid for your place in this class|already been settled/.test(s));
          return { ok: plain, detail: plain ? `${skipped.length} class(es) refused in plain words (paid, or settled)` : skipped.join("; ").slice(0, 220) };
        });
      }

      if (order?.gatewayOrderId) {
        await step(page, "learner", "pay-razorpay-holds-order", width, async () => {
          const r = await fetch(`https://api.razorpay.com/v1/orders/${order.gatewayOrderId}`, { headers: { Authorization: rzAuth } });
          const o = await r.json().catch(() => ({}));
          const ok = r.status === 200 && o.amount === order.amountPaise && o.currency === "INR" && o.receipt === order.orderId;
          return { ok, detail: `Razorpay ${r.status}: ${o.amount} ${o.currency}, receipt ${o.receipt === order.orderId ? "= our order id" : o.receipt}, ${o.status}` };
        });

        const event = {
          event: "payment.captured",
          payload: { payment: { entity: { id: `pay_${letters()}`, order_id: order.gatewayOrderId, amount: order.amountPaise, currency: "INR", status: "captured" } } },
        };
        const raw = JSON.stringify(event);
        const good = signHook(raw);
        await step(page, "learner", "pay-simulated-forged-event-refused", width, async () => {
          const forged = (good[0] === "a" ? "b" : "a") + good.slice(1);
          const r = await postHook(raw, forged);
          return { ok: r.status === 400 && r.body?.ok === false, detail: `HTTP ${r.status} ${JSON.stringify(r.body).slice(0, 80)}` };
        });
        // SIMULATED: we sign and post the capture event ourselves (see header).
        await step(page, "learner", "pay-simulated-capture-event-accepted", width, async () => {
          const r = await postHook(raw, good);
          // On a re-run the order may already be captured: then this event is new
          // (fresh pay_ id) but moves nothing, which the replay step also asserts.
          return { ok: r.status === 200 && r.body?.ok === true, detail: `HTTP ${r.status} duplicate ${r.body?.duplicate} movedMoney ${r.body?.movedMoney}` };
        });
        await step(page, "learner", "pay-simulated-replay-moves-nothing", width, async () => {
          const r = await postHook(raw, good);
          return { ok: r.status === 200 && r.body?.duplicate === true && r.body?.movedMoney !== true, detail: `HTTP ${r.status} duplicate ${r.body?.duplicate} movedMoney ${r.body?.movedMoney}` };
        });
        await step(page, "learner", "pay-orders-shows-it", width, async () => {
          const s = await visit(page, "/orders"); const t = await text(page);
          const rupees = (order.amountPaise / 100).toLocaleString("en-IN");
          return { ok: s === 200 && t.includes(rupees), detail: `HTTP ${s}, ₹${rupees} ${t.includes(rupees) ? "shown" : "NOT shown"}` };
        });
        // NEGATIVE: once captured, the same seat cannot be paid for twice, and
        // the refusal says why instead of "conflicts with the current state".
        await step(page, "learner", "pay-second-checkout-refused-plainly", width, async () => {
          const r = await checkout(paidSession);
          const msg = r.body?.error?.message ?? "";
          return { ok: r.status === 409 && /already paid for your place in this class/.test(msg), detail: `HTTP ${r.status}: ${msg.slice(0, 120)}` };
        });
        // And the checkout page for it shows the receipt, not a Pay button.
        await step(page, "learner", "pay-checkout-page-shows-receipt", width, async () => {
          const s = await visit(page, `/sessions/${paidSession}/checkout`); const t = await text(page);
          const ok = s === 200 && /You.re in/.test(t) && t.includes(order.orderId) && !/\bPay ₹/.test(t);
          return { ok, detail: `HTTP ${s}, receipt ${/You.re in/.test(t) ? "shown" : "NOT shown"}, reference ${t.includes(order.orderId) ? "shown" : "NOT shown"}` };
        });
      }
    }
  } finally {
    const restored = await sw.restore().catch((e) => { console.log(`  !! flag restore failed: ${e.message}`); return []; });
    if (restored.length) console.log(`  restored: ${restored.join(", ")}`);
    await adminCtx.close();
    await learnerCtx.close();
  }
}

await browser.close();
console.log(`\n  ${pass} passed, ${fail} failed of ${n} step(s) — screenshots in ${OUT}\n`);
for (const f of failures) console.log(`  FAIL ${f}`);
process.exit(fail ? 1 : 0);
