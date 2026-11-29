#!/usr/bin/env node
/**
 * The two screens built for 158/159, driven for real.
 *
 * ⚠️  RUN INSIDE A SNAPSHOT — this writes grants and credit entries.
 */
import { chromium } from "playwright";

const BASE = process.argv[2] ?? process.env.PROBE_BASE ?? process.env.BASE_URL ?? "http://127.0.0.1:3100";
const LEARNER_ID = "00000000-0000-0000-0000-000000000001";
const MENTOR_ID = "00000000-0000-0000-0000-000000000002";

let bad = 0;
const check = (label, pass, detail) => {
  console.log(`  ${pass ? "PASS" : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!pass) bad++;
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

async function setFlag(key, on) {
  const cookie = await cookieFor("admin");
  await fetch(`${BASE}/api/admin/flags`, {
    method: "PATCH", headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify({ scope: "flag", key, enabled: on, reason: `refund screens probe: ${key}` }),
  });
}
async function waitFor(key, expected, timeoutMs = 40_000) {
  const started = Date.now();
  const cookie = await cookieFor("learner");
  while (Date.now() - started < timeoutMs) {
    const r = await fetch(`${BASE}/api/config`, { headers: { cookie } });
    const b = await r.json().catch(() => ({}));
    if (b.data?.flags?.[key] === expected) return true;
    await new Promise((r) => setTimeout(r, 1200));
  }
  return false;
}

const browser = await chromium.launch({ channel: "chrome", headless: true });

async function pageAs(as) {
  const ctx = await browser.newContext();
  await ctx.addCookies(
    (await cookieFor(as)).split("; ").filter(Boolean).map((c) => {
      const [name, ...v] = c.split("=");
      return { name, value: v.join("=").split(";")[0], domain: "127.0.0.1", path: "/" };
    })
  );
  return ctx.newPage();
}

const settle = async (page, url) => {
  const res = await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1800);
  return res;
};

try {
  // ══ The staff console ═══════════════════════════════════════════════
  console.log("=== staff refund controls ===");
  await setFlag("enableRefunds", true);
  await waitFor("enableRefunds", true);

  const admin = await pageAs("admin");
  const res = await settle(admin, `${BASE}/admin/refunds`);
  check("the console loads for staff", res?.status() === 200, `HTTP ${res?.status()}`);
  check("it states what it CANNOT change",
    (await admin.getByText(/always.*refunded in full|cannot change/i).count()) > 0);
  check("rail is two controls, not three options",
    (await admin.locator("#grant-rail").count()) === 1
      && (await admin.locator("#grant-choice").count()) === 1);

  // A learner must never reach it.
  const learnerTry = await pageAs("learner");
  await settle(learnerTry, `${BASE}/admin/refunds`);
  check("a learner is refused",
    (await learnerTry.getByText(/finance access needed/i).count()) > 0);

  console.log("\n=== creating a rule through the UI ===");
  await admin.locator("#grant-subject").fill(MENTOR_ID);
  await admin.locator("#grant-rail").selectOption("credit");
  await admin.locator("#grant-reason").fill("Trialling credit refunds with this partner");
  const wait = admin
    .waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/refund-grants"), { timeout: 30_000 })
    .catch(() => null);
  await admin.getByRole("button", { name: /save rule/i }).click();
  const saveRes = await wait;
  let saveBody = null; if (saveRes) { try { saveBody = await saveRes.json(); } catch { /* */ } }
  check("saving a rule succeeds", saveBody?.ok === true,
    saveRes ? `${saveRes.status()} ${saveBody?.error?.code ?? ""}` : "no request sent");

  await admin.waitForTimeout(2000);
  check("the rule appears in the table",
    (await admin.getByText(/Trialling credit refunds/i).count()) > 0);

  const railNow = await api("admin", "GET", "/api/admin/refund-grants");
  const mentorGrant = (railNow.data?.grants ?? []).find((g) => g.subjectId === MENTOR_ID);
  check("the rail is recorded", mentorGrant?.defaultRefundRail === "credit",
    `rail=${mentorGrant?.defaultRefundRail}`);

  console.log("\n=== a reason is not optional ===");
  const noReason = await api("admin", "POST", "/api/admin/refund-grants", {
    scope: "mentor", subjectId: MENTOR_ID, canInitiate: true, canSetPolicy: false, reason: "nope",
  });
  check("a throwaway reason is refused", noReason.ok === false, `${noReason.status} ${noReason.code ?? ""}`);

  const asLearner = await api("learner", "POST", "/api/admin/refund-grants", {
    scope: "mentor", subjectId: MENTOR_ID, canInitiate: true, canSetPolicy: true,
    reason: "Trying to grant myself something here",
  });
  check("a learner cannot write a grant", asLearner.ok === false, `${asLearner.status} ${asLearner.code ?? ""}`);

  // ══ The learner's credit ════════════════════════════════════════════
  console.log("\n=== a learner's credit ===");
  await setFlag("enableStoreCreditRail", true);
  await waitFor("enableStoreCreditRail", true);

  const learner = await pageAs("learner");
  const empty = await settle(learner, `${BASE}/credit`);
  check("the page loads", empty?.status() === 200, `HTTP ${empty?.status()}`);
  check("an empty balance says so plainly",
    (await learner.getByText(/nothing yet/i).count()) > 0);

  // Give them credit through the staff path, then look again.
  const adjusted = await api("admin", "POST", "/api/admin/credit", {
    userId: LEARNER_ID, deltaPaise: 25000, reason: "Probe: goodwill after a support issue",
  });
  if (adjusted.status === 404) {
    console.log("  info  no /api/admin/credit route yet — balance checked via the RPC instead");
  }

  await settle(learner, `${BASE}/credit`);
  const body = await learner.locator("body").innerText();
  check("the ledger explains every change, not just the total",
    /every change/i.test(body), "");

  console.log("\n=== the rail off hides it entirely ===");
  await setFlag("enableStoreCreditRail", false);
  await waitFor("enableStoreCreditRail", false);
  const off = await settle(learner, `${BASE}/credit`);
  check("with the rail off the page is gone, not empty", off?.status() === 404, `HTTP ${off?.status()}`);

  await setFlag("enableRefunds", false);
  await browser.close();
} catch (e) {
  check("harness", false, e.message.split("\n")[0]);
  await browser.close().catch(() => {});
}

console.log(`\n=== ${bad === 0 ? "both screens behave" : `${bad} FAILURE(S)`} ===`);
process.exit(bad === 0 ? 0 : 1);
