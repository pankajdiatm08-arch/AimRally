#!/usr/bin/env node
/**
 * CAN A BRAND-NEW PERSON ACTUALLY CREATE AN ACCOUNT?
 *
 * Reported: "unable to create a user via email or phone". A previous drive
 * of this reported sign-up working, but it only asserted that
 * `POST /api/auth/phone-signin/send` answered `200 ok=true` — which is the
 * FIRST step of one of the two routes. Sending a code is not creating an
 * account, and "the endpoint answered" is not "a person got in".
 *
 * So this walks the whole thing, in a clean browser with no cookies, the way
 * somebody arriving at the site would — and reports the exact step that
 * stops them.
 */
import { chromium } from "playwright";

const BASE = process.argv[2] ?? process.env.PROBE_BASE ?? process.env.BASE_URL ?? "http://127.0.0.1:3100";

const note = (level, area, detail) =>
  console.log(`${{ ok: "  ok  ", bad: " BAD  ", warn: " WARN ", info: " info " }[level]} ${area} — ${detail}`);

async function api(method, path, body, cookie = "") {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let j = null; try { j = await res.json(); } catch { /* html */ }
  return {
    status: res.status, ok: j?.ok, code: j?.error?.code, message: j?.error?.message,
    data: j?.data, cookies: res.headers.getSetCookie?.() ?? [],
  };
}

const browser = await chromium.launch({ channel: "chrome", headless: true });
const ctx = await browser.newContext();          // no cookies: a stranger
const page = await ctx.newPage();

const settle = async (url) => {
  const res = await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1800);
  return res;
};

try {
  // ── What does a stranger actually see? ────────────────────────────────
  console.log("=== the sign-in page, as a stranger ===");
  await settle(`${BASE}/login`);
  const body = await page.locator("body").innerText();

  const emailField = await page.locator('input[type="email"], #email').count();
  const passwordField = await page.locator('input[type="password"]').count();
  const phoneLink = await page.getByRole("link", { name: /phone/i }).count();
  const googleBtn = await page.getByRole("button", { name: /google/i }).count()
    + await page.getByRole("link", { name: /google/i }).count();

  note("info", "what is offered",
    `email field: ${emailField} · password: ${passwordField} · phone link: ${phoneLink} · google: ${googleBtn}`);

  // The word a new person looks for.
  const saysCreate = /create an account|sign up|new here|register|first time/i.test(body);
  note(saysCreate ? "ok" : "bad", "is creating an account offered at all",
    saysCreate ? "the page mentions signing up" : "*** NOTHING on this page tells a new person how to start ***");

  // ── Email ─────────────────────────────────────────────────────────────
  console.log("\n=== creating an account by email ===");
  const fresh = `probe.walnut.meadow@example.com`;
  if (emailField > 0) {
    await page.locator('input[type="email"], #email').first().fill(fresh);
    const submit = page.getByRole("button", { name: /continue|send|sign in|email/i }).first();
    const wait = page
      .waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/api/"), { timeout: 25_000 })
      .catch(() => null);
    await submit.click().catch(() => {});
    const res = await wait;
    let j = null; if (res) { try { j = await res.json(); } catch { /* */ } }
    note(j?.ok === true ? "ok" : "bad", "email submit",
      res ? `${new URL(res.url()).pathname} → ${res.status()} ok=${j?.ok} ${j?.error?.code ?? ""} ${(j?.error?.message ?? "").slice(0, 70)}`
          : "NO request left the page");
    await page.waitForTimeout(1500);
    const after = await page.locator("body").innerText();
    note("info", "what the page says next", after.replace(/\s+/g, " ").slice(0, 200));
  } else {
    note("bad", "email submit", "there is no email field on the sign-in page");
  }

  // ── Phone ─────────────────────────────────────────────────────────────
  console.log("\n=== creating an account by phone ===");
  const phoneRes = await settle(`${BASE}/login/phone`);
  note(phoneRes?.status() === 200 ? "ok" : "bad", "the phone page loads", `HTTP ${phoneRes?.status()}`);

  const phoneInput = await page.locator('input[type="tel"], #phone').count();
  note(phoneInput > 0 ? "ok" : "bad", "a phone field exists", `${phoneInput} found`);

  const NUMBER = "9876500011";
  if (phoneInput > 0) {
    await page.locator('input[type="tel"], #phone').first().fill(NUMBER);
    const wait = page
      .waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/api/auth"), { timeout: 25_000 })
      .catch(() => null);
    await page.getByRole("button", { name: /send|continue|get code/i }).first().click().catch(() => {});
    const res = await wait;
    let j = null; if (res) { try { j = await res.json(); } catch { /* */ } }
    note(j?.ok === true ? "ok" : "bad", "requesting a code",
      res ? `${new URL(res.url()).pathname} → ${res.status()} ok=${j?.ok} ${j?.error?.code ?? ""}` : "NO request sent");

    // The step that actually matters: can the code be used to get IN?
    await page.waitForTimeout(1500);
    const codeField = await page.locator('#code, input[name="code"], input[inputmode="numeric"]').count();
    note(codeField > 0 ? "ok" : "bad", "a code field appears", `${codeField} found`);

    if (codeField > 0) {
      // In mock mode the code is fixed or logged. Try the documented one.
      for (const guess of ["000000", "123456"]) {
        await page.locator('#code, input[name="code"], input[inputmode="numeric"]').first().fill(guess);
        const w = page
          .waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/api/auth"), { timeout: 25_000 })
          .catch(() => null);
        await page.getByRole("button", { name: /verify|continue|sign in/i }).first().click().catch(() => {});
        const r2 = await w;
        let j2 = null; if (r2) { try { j2 = await r2.json(); } catch { /* */ } }
        note(j2?.ok === true ? "ok" : "info", `verifying with ${guess}`,
          r2 ? `${r2.status()} ok=${j2?.ok} ${j2?.error?.code ?? ""} ${(j2?.error?.message ?? "").slice(0, 60)}` : "no response");
        if (j2?.ok === true) break;
        await page.waitForTimeout(800);
      }
    }
  }

  // ── Did a session actually happen? ────────────────────────────────────
  console.log("\n=== is anybody signed in at the end of it? ===");
  const cookies = await ctx.cookies();
  note("info", "cookies now held", cookies.map((c) => c.name).join(", ") || "none");
  await settle(`${BASE}/discover`);
  const signedIn = !(await page.getByRole("link", { name: /^sign in$/i }).count());
  note(signedIn ? "ok" : "bad", "the browser ends up signed in",
    signedIn ? "no sign-in prompt on /discover" : "still a stranger");

  // ── The direct registration API, bypassing the UI ─────────────────────
  console.log("\n=== the registration API on its own ===");
  const reg = await api("POST", "/api/register/learner", {
    fullName: "Walnut Meadow", email: fresh, timezone: "Asia/Kolkata",
  });
  note(reg.ok === true ? "ok" : "info", "POST /api/register/learner",
    `${reg.status} ok=${reg.ok} ${reg.code ?? ""} ${(reg.message ?? "").slice(0, 90)}`);

  await browser.close();
} catch (e) {
  note("bad", "harness", e.message.split("\n")[0]);
  await browser.close().catch(() => {});
}
