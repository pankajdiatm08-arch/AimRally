#!/usr/bin/env node
/**
 * ══════════════════════════════════════════════════════════════════════════
 *  PHASE 5 — BUSINESS CONTRADICTIONS, THE WAY BACK, AND THE IDLE TIMEOUT
 * ══════════════════════════════════════════════════════════════════════════
 *  Three questions, all raised by looking at the product rather than at the
 *  code:
 *
 *  1. Is a feature offered to somebody who cannot possibly deliver it?
 *     Advisory — a workplace product — was invited on every verified
 *     partner's profile, including exam coaches. Checked here BOTH ways:
 *     gone for an exam partner, still there for a technology partner. A
 *     one-sided check would pass just as well if the gate refused everyone.
 *
 *  2. Can a person get back? Every page reached by clicking into something
 *     needs a way out that is not the browser's own button.
 *
 *  3. Does the idle timeout behave, and does it explain itself without
 *     naming our machinery?
 *
 *  ⚠️  `networkidle` IS NOT USED. Pages here poll; it never fires. That cost
 *      a 30s timeout in phase 4.
 */
import { chromium } from "playwright";

const BASE = process.argv[2] ?? "http://127.0.0.1:3100";

const findings = [];
const note = (level, area, detail) => {
  findings.push({ level, area, detail });
  console.log(`${{ ok: "  ok  ", warn: " WARN ", bad: " BAD  ", info: " info " }[level]} ${area} — ${detail}`);
};

const EXAM_PARTNER = "00000000-0000-0000-0000-000000000002"; // Anita — BPSC
/**
 * ⚠️  THERE IS NO TECHNOLOGY PARTNER IN THE DEMO DATA. Every seeded partner
 *     is an exam qualifier (bpsc, cuet, bpsc), so after this fix NOBODY in
 *     the demo can take an advisory request — and this probe cannot show
 *     the positive case in a browser at all.
 *
 *     That absence is a finding in its own right, and it is very likely why
 *     the contradiction survived: the feature was only ever seen offered by
 *     people who could not deliver it. Reported below rather than papered
 *     over with a partner who is secretly the same category.
 *
 *     The two-sided proof — identical request, exam partner refused,
 *     technology partner accepted — lives in
 *     src/lib/advisory/applicability.test.ts, where the fixture can have a
 *     technology domain.
 */
const SECOND_PARTNER = "00000000-0000-0000-0000-000000000008"; // Sanjay — BPSC too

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
  let j = null; try { j = await res.json(); } catch { /* html */ }
  return { status: res.status, ok: j?.ok, code: j?.error?.code, message: j?.error?.message, data: j?.data };
}

async function contextFor(browser, as) {
  const ctx = await browser.newContext();
  if (as) {
    await ctx.addCookies(
      (await cookieFor(as)).split("; ").filter(Boolean).map((c) => {
        const [name, ...v] = c.split("=");
        return { name, value: v.join("=").split(";")[0], domain: "127.0.0.1", path: "/" };
      })
    );
  }
  return ctx;
}

const settle = async (page, url) => {
  const res = await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1500);
  return res;
};

const browser = await chromium.launch({ channel: "chrome", headless: true });

try {
  const learnerCtx = await contextFor(browser, "learner");
  const page = await learnerCtx.newPage();

  // ══ 1. The advisory contradiction ═══════════════════════════════════════
  console.log("\n=== is a workplace feature offered by an exam coach? ===");

  await settle(page, `${BASE}/mentors/${EXAM_PARTNER}`);
  const examCta = await page.getByRole("link", { name: /ask this/i }).count();
  const examTitle = (await page.locator("h1").first().textContent())?.trim();
  const examField = (await page.locator("p.text-lg").first().textContent())?.trim();
  note(examCta === 0 ? "ok" : "bad", "exam partner's profile",
    `${examTitle} — "${examField}" · advisory invitations: ${examCta}` +
    (examCta === 0 ? " (correctly absent)" : " *** STILL OFFERED ***"));

  await settle(page, `${BASE}/mentors/${SECOND_PARTNER}`);
  const otherCta = await page.getByRole("link", { name: /ask this/i }).count();
  const otherField = (await page.locator("p.text-lg").first().textContent())?.trim();
  note("info", "second partner's profile",
    `"${otherField}" · advisory invitations: ${otherCta} (also an exam field — see the note in this file)`);
  note("warn", "demo dataset",
    "every seeded partner is an exam qualifier, so no one in the demo can take an advisory request — " +
    "which is probably why the feature was only ever seen offered by people who could not deliver it");

  // The server half — a crafted request must be refused even with no button.
  const crafted = await api("learner", "POST", "/api/advisory", {
    kind: "onboarding_readiness",
    title: "Prepare for my first 30 days as a data analyst",
    goal: "I want a plan for my first month so I am useful quickly.",
    contextSummary: "Joining a mid-sized product company next month.",
    preferredPartnerId: EXAM_PARTNER,
    language: "en", mode: "video", visibility: "selected_partner",
    durationMinutes: 45, budgetMaxPaise: 150000, confidentialityAcknowledged: true,
    timezone: "Asia/Kolkata",
  });
  /**
   * ⚠️  THE CODE MUST BE THE RIGHT ONE, NOT MERELY A REFUSAL.
   *
   *     The first run of this reported a clean pass on `422
   *     VALIDATION_FAILED — confirm the confidential-information boundary`.
   *     That is not the domain check: the payload said `confidentialityAck`
   *     where the schema wants `confidentialityAcknowledged`, so the request
   *     died at validation and never reached the rule under test. A probe
   *     that accepts ANY refusal as proof goes on passing long after the
   *     thing it guards has gone.
   */
  note(crafted.code === "ADVISORY_NOT_OFFERED" ? "ok" : "bad",
    "crafted advisory request at an exam coach",
    `${crafted.status} ${crafted.code ?? "(no code)"} — ${(crafted.message ?? "").slice(0, 80)}` +
    (crafted.code === "ADVISORY_NOT_OFFERED" ? "" : "  *** NOT the refusal under test ***"));

  // And the link-in explains rather than showing a form doomed to fail.
  await settle(page, `${BASE}/advisory/new?partner=${EXAM_PARTNER}`);
  const explained = await page.getByText(/does not take these requests/i).count();
  const formShown = await page.locator("#advisory-title").count();
  note(explained && !formShown ? "ok" : formShown ? "bad" : "warn",
    "advisory form reached by link for the wrong partner",
    formShown ? "*** the form is shown and will be refused on submit ***"
      : explained ? "explained before any typing, with their classes offered instead"
      : "neither the form nor an explanation");

  // ══ 2. The way back ════════════════════════════════════════════════════
  console.log("\n=== can a person get back? ===");
  const DEEP = [
    ["/mentors/" + EXAM_PARTNER, "a partner profile"],
    ["/sessions/11111111-1111-4111-8111-000000000001", "a class page"],
    ["/campaigns/22222222-2222-4222-8222-000000000001", "a pool page"],
    ["/settings/notifications", "notification settings"],
    ["/orders", "your payments"],
    ["/certificates", "certificates"],
    ["/institutions", "institutions"],
    ["/advisory", "advisory list"],
  ];
  for (const [path, label] of DEEP) {
    const res = await settle(page, `${BASE}${path}`);
    if ((res?.status() ?? 0) >= 400) { note("info", `back link — ${label}`, `page ${res?.status()}, skipped`); continue; }
    // A "way back" is any in-page link that goes somewhere shallower: an
    // explicit back link, a breadcrumb, or a nav entry. The browser's own
    // button does not count — a person arriving from a shared link has no
    // history to go back to.
    const backish = await page.getByRole("link", { name: /^back\b|back to|← /i }).count();
    const navHome = await page.getByRole("link", { name: /discover|browse|home|dashboard/i }).count();
    note(backish > 0 ? "ok" : navHome > 0 ? "warn" : "bad", `back link — ${label}`,
      backish > 0 ? `${backish} explicit back link`
        : navHome > 0 ? `no back link; ${navHome} nav link(s) only`
        : "NO way back inside the page");
  }

  // ══ 3. The idle timeout ════════════════════════════════════════════════
  console.log("\n=== the idle timeout ===");
  const settings = await api("admin", "GET", "/api/admin/session-timeout");
  note(settings.ok ? "info" : "warn", "idle policy",
    settings.ok ? JSON.stringify(settings.data).slice(0, 160) : `${settings.status} ${settings.code ?? ""}`);

  const keepAlive = await api("learner", "POST", "/api/auth/keep-alive");
  note(keepAlive.ok === true ? "ok" : "warn", "keep-alive while working",
    `${keepAlive.status} ok=${keepAlive.ok} ${JSON.stringify(keepAlive.data ?? {}).slice(0, 90)}`);

  const anonKeepAlive = await api(null, "POST", "/api/auth/keep-alive");
  note(anonKeepAlive.ok === false || anonKeepAlive.status === 401 ? "ok" : "bad",
    "keep-alive without a session", `${anonKeepAlive.status} ${anonKeepAlive.code ?? ""}`);

  // The copy a person actually reads when it happens.
  await settle(page, `${BASE}/login?reason=idle`);
  const idleCopy = await page.locator("body").innerText();
  const saysWhy = /signed out|inactiv|idle|for your security|left this open/i.test(idleCopy);
  const namesMachinery = /cookie|middleware|token|flag|session policy/i.test(idleCopy);
  note(saysWhy && !namesMachinery ? "ok" : !saysWhy ? "warn" : "bad", "idle sign-out copy",
    `${saysWhy ? "explains what happened" : "no explanation on the sign-in page"}` +
    `${namesMachinery ? " but NAMES OUR MACHINERY" : ", in the person's terms"}`);

  await browser.close();
} catch (e) {
  note("bad", "harness", e.message.split("\n")[0]);
  await browser.close().catch(() => {});
}

const tally = findings.reduce((a, f) => ({ ...a, [f.level]: (a[f.level] ?? 0) + 1 }), {});
console.log(`\n=== phase 5: bad=${tally.bad ?? 0} warn=${tally.warn ?? 0} ok=${tally.ok ?? 0} info=${tally.info ?? 0} ===`);
for (const f of findings.filter((f) => f.level === "bad" || f.level === "warn")) {
  console.log(`  ${f.level.toUpperCase()} ${f.area} — ${f.detail}`);
}
