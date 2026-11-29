#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  EXPLORATORY UI DRIVE — a real browser, real clicks, real network
 * ═══════════════════════════════════════════════════════════════════════
 *  Not a test suite. This drives the running app the way a person would,
 *  reports what it actually observes, and flips feature flags to compare
 *  the SAME screen with a capability on and off.
 *
 *  ⚠️  USES THE INSTALLED CHROME (`channel: "chrome"`). Playwright's own
 *      browser download fails behind this machine's TLS-inspecting proxy
 *      (SELF_SIGNED_CERT_IN_CHAIN). Driving the installed Chrome is the fix
 *      that does not involve disabling certificate validation.
 *
 *  ⚠️  EVERY FINDING IS EVIDENCE, NOT AN OPINION. Each line carries the
 *      HTTP status, the console errors, or the payload that produced it —
 *      because "the page looked fine" is exactly the claim this whole
 *      exercise exists to stop me making.
 *
 *  Usage:  node scripts/explore-ui.mjs [baseURL]
 */
import { chromium } from "playwright";

const BASE = process.argv[2] ?? "http://127.0.0.1:3100";
const findings = [];
const note = (level, area, detail) => {
  findings.push({ level, area, detail });
  const tag = { ok: "  ok  ", warn: " WARN ", bad: " BAD  ", info: " info " }[level];
  console.log(`${tag} ${area} — ${detail}`);
};

/** Console errors and failed requests, per page visit. */
function watch(page) {
  const consoleErrors = [];
  const apiCalls = [];
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text().slice(0, 200));
  });
  // Name the 404 rather than reporting "a resource failed": a missing icon
  // and a missing script are very different problems.
  page.on("requestfailed", (r) => consoleErrors.push(`FAILED ${r.url()}`));
  page.on("response", (res) => {
    if (res.status() === 404 && !res.url().includes("/api/")) {
      consoleErrors.push(`404 ${new URL(res.url()).pathname}`);
    }
  });
  page.on("response", async (res) => {
    const url = res.url();
    if (!url.includes("/api/")) return;
    let body = null;
    try { body = await res.json(); } catch { /* not json */ }
    apiCalls.push({
      method: res.request().method(),
      path: new URL(url).pathname,
      status: res.status(),
      requestBody: (() => { try { return JSON.parse(res.request().postData() ?? "null"); } catch { return res.request().postData(); } })(),
      ok: body?.ok,
      errorCode: body?.error?.code,
      errorMessage: body?.error?.message,
    });
  });
  return { consoleErrors, apiCalls };
}

async function signIn(page, as) {
  const res = await page.request.post(`${BASE}/api/dev/mock-signin`, { data: { as } });
  if (!res.ok()) throw new Error(`sign-in ${as} failed: ${res.status()}`);
  return (await res.json()).data?.redirectTo ?? "/discover";
}

/** Visit a page and report what the browser actually got. */
async function visit(page, path, label) {
  const w = watch(page);
  let status = 0;
  try {
    const res = await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded", timeout: 90_000 });
    status = res?.status() ?? 0;
  } catch (e) {
    note("bad", label, `navigation threw: ${e.message.slice(0, 140)}`);
    return { status: 0, ...w };
  }
  const title = (await page.title().catch(() => "")) || "(no title)";
  const h1 = await page.locator("h1").first().textContent().catch(() => null);
  const notFound = await page.getByText(/could not find that page/i).count().catch(() => 0);

  if (status >= 500) note("bad", label, `HTTP ${status} at ${path}`);
  else if (notFound > 0) note("warn", label, `renders NOT FOUND at ${path} (HTTP ${status})`);
  else note("ok", label, `HTTP ${status} · h1="${(h1 ?? "").trim().slice(0, 60)}"`);

  const fivexx = w.apiCalls.filter((c) => c.status >= 500);
  for (const c of fivexx) note("bad", label, `API ${c.method} ${c.path} → ${c.status}`);
  if (w.consoleErrors.length) {
    note("warn", label, `${w.consoleErrors.length} console error(s): ${w.consoleErrors[0]}`);
  }
  return { status, title, h1, ...w };
}

/**
 * ⚠️  `scope` AND `reason` ARE BOTH REQUIRED — my first attempt sent
 *     neither and got a bare "422 Required", which looked like a broken
 *     endpoint rather than a bad payload. `reason` is not politeness: the
 *     flag console writes it to the audit log, so every switch flip has an
 *     account of who and why.
 */
async function setFlag(page, key, on) {
  const res = await page.request.patch(`${BASE}/api/admin/flags`, {
    data: {
      scope: "flag",
      key,
      enabled: on,
      reason: `exploratory UI drive: toggling ${key} to observe the difference`,
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok() || body.ok === false) {
    note("warn", "flags", `could not set ${key}=${on}: ${res.status()} ${body?.error?.message ?? ""}`);
    return false;
  }
  note("info", "flags", `${key} → ${on ? "ON" : "OFF"}`);
  return true;
}

const main = async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  try {
    // ── Anonymous: what a stranger sees ──────────────────────────────
    console.log("\n=== ANONYMOUS ===");
    await visit(page, "/", "landing");
    await visit(page, "/discover", "discover");
    await visit(page, "/login", "login");
    await visit(page, "/mentors/00000000-0000-0000-0000-000000000002", "public partner profile");
    await visit(page, "/manifest.webmanifest", "PWA manifest");

    // Is the sign-in page honest — does it offer a method that works?
    await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
    const phoneLink = await page.getByRole("link", { name: /phone/i }).count();
    note(phoneLink > 0 ? "ok" : "warn", "login",
      phoneLink > 0 ? "offers phone sign-in (the offline-capable route)"
                    : "no phone option — offline there may be no working door");

    // ── Learner journey ──────────────────────────────────────────────
    console.log("\n=== LEARNER (Ravi) ===");
    await signIn(page, "learner");
    await visit(page, "/", "learner home");
    await visit(page, "/progress", "progress");
    await visit(page, "/orders", "orders");
    await visit(page, "/settings/profile", "profile settings");

    // Back link — the thing reported missing twice.
    await page.goto(`${BASE}/progress`, { waitUntil: "domcontentloaded" });
    const back = await page.getByRole("link", { name: /back to home/i }).count();
    note(back > 0 ? "ok" : "bad", "back navigation",
      back > 0 ? "'Back to home' link present on /progress" : "no back link rendered on /progress");

    // ── Session detail + booking ─────────────────────────────────────
    console.log("\n=== SESSION + BOOKING ===");
    const free = "11111111-1111-4111-8111-000000000001";
    const s = await visit(page, `/sessions/${free}`, "session detail (free)");
    if (s.status === 200) {
      const joinBtn = page.getByRole("button", { name: /join|take a seat|book/i }).first();
      if (await joinBtn.count()) {
        const w = watch(page);
        await joinBtn.click().catch(() => {});
        await page.waitForTimeout(2500);
        const enrol = w.apiCalls.find((c) => c.path.includes("/enrol") || c.path.includes("/seats"));
        if (enrol) {
          note(enrol.ok ? "ok" : "warn", "booking",
            `${enrol.method} ${enrol.path} → ${enrol.status} ok=${enrol.ok} ${enrol.errorCode ?? ""}`);
        } else {
          note("warn", "booking", "join clicked but no enrol/seat API call observed");
        }
      } else {
        note("info", "booking", "no join control rendered for this learner/session");
      }
    }

    // ── PAYMENTS: the same screen, flag off then on ──────────────────
    console.log("\n=== PAYMENTS OFF → ON (same screen) ===");
    const paid = "11111111-1111-4111-8111-000000000002";
    const offView = await visit(page, `/sessions/${paid}/checkout`, "checkout · payments OFF");
    const payWordsOff = await page.getByText(/pay|₹/i).count().catch(() => 0);
    note("info", "checkout OFF", `payment-ish elements visible: ${payWordsOff}`);

    await signIn(page, "admin");
    const flipped = await setFlag(page, "enablePayments", true);
    if (flipped) {
      note("info", "flags", "waiting out the 30s config cache…");
      await page.waitForTimeout(32_000);
      await signIn(page, "learner");
      const onView = await visit(page, `/sessions/${paid}/checkout`, "checkout · payments ON");
      const payWordsOn = await page.getByText(/pay|₹/i).count().catch(() => 0);
      note(payWordsOn !== payWordsOff ? "ok" : "warn", "payments flag",
        `visible payment elements OFF=${payWordsOff} ON=${payWordsOn} — ${payWordsOn !== payWordsOff ? "the screen changed" : "NO observable difference"}`);
      if (onView.status >= 500) note("bad", "payments flag", `checkout 500s with payments ON`);

      // Put it back. Leaving money switched on in a shared dataset is not
      // a state to hand back to whoever opens the app next.
      await signIn(page, "admin");
      await setFlag(page, "enablePayments", false);
    }

    // ── Partner journey ─────────────────────────────────────────────
    console.log("\n=== PARTNER (Anita) ===");
    await signIn(page, "dual");
    await visit(page, "/mentor", "partner dashboard");
    await visit(page, "/settings/profile", "partner profile (bio editor)");
    // ⚠️  WAIT, DO NOT COUNT IMMEDIATELY. PartnerBioEditor returns null
    //     until its GET resolves — deliberately, so a textarea cannot
    //     appear empty and then swallow what was typed into it. Counting
    //     straight after domcontentloaded reported "no bio field" for a
    //     component that was simply still loading. My error, not the app's.
    let bioBox = 0;
    try {
      await page.locator("#partner-bio").waitFor({ state: "visible", timeout: 15_000 });
      bioBox = 1;
    } catch { bioBox = 0; }
    note(bioBox > 0 ? "ok" : "warn", "partner bio",
      bioBox > 0 ? "bio textarea rendered for a verified partner (after its fetch)"
                 : "no bio field for a partner even after waiting 15s");

    const manage = await visit(page, `/sessions/${free}/manage`, "manage class");
    if (manage.status === 200) {
      const editBtn = page.getByRole("button", { name: /^edit$/i }).first();
      if (await editBtn.count()) {
        await editBtn.click();
        await page.waitForTimeout(600);
        const titleInput = page.locator("#editable-title");
        if (await titleInput.count()) {
          note("ok", "edit class", "Edit revealed the title input");
          // Capture the FULL prior state before touching anything.
          const original = await titleInput.inputValue();
          const originalDescription = await page.locator("#editable-description")
            .inputValue().catch(() => "");
          await titleInput.fill(`${original} (edited by explore)`);

          const saveBtn = page.getByRole("button", { name: /save changes/i });
          const saveCount = await saveBtn.count();
          const saveDisabled = saveCount ? await saveBtn.first().isDisabled() : null;
          note("info", "edit class",
            `save button: count=${saveCount} disabled=${saveDisabled} titleLen=${(await titleInput.inputValue()).trim().length}`);

          const w = watch(page);
          if (saveCount) await saveBtn.first().click();
          // Longer than 2.5s: the PATCH goes through a service, an RPC and a
          // CSV write, and the first hit to that route still compiles.
          await page.waitForTimeout(6000);
          if (w.apiCalls.length === 0) {
            note("info", "edit class", "no API traffic at all after the click");
          } else {
            note("info", "edit class",
              `API traffic: ${w.apiCalls.map((c) => `${c.method} ${c.path}→${c.status}`).join(", ").slice(0, 200)}`);
          }
          const patch = w.apiCalls.find((c) => c.method === "PATCH" && c.path.includes("/api/sessions/"));
          if (patch) {
            note(patch.ok ? "ok" : "bad", "edit class",
              `PATCH → ${patch.status} ok=${patch.ok} sent=${JSON.stringify(patch.requestBody).slice(0, 90)} ${patch.errorMessage ?? ""}`);
            /**
             * ⚠️  RESTORE BOTH FIELDS, AND CAPTURE THEM BEFORE EDITING.
             *
             *     The first version of this sent `{title: original,
             *     description: null}` — hardcoding null. It therefore WIPED
             *     the seeded description of a demo fixture, and because
             *     `original` was read after a previous run had already
             *     appended to the title, it "restored" the polluted value.
             *
             *     Two lessons, both mine: an exploratory script that writes
             *     must capture the whole prior state, and `null` is a value
             *     that means "clear this", never "leave it alone".
             */
            if (patch.ok) {
              const restore = await page.request.patch(`${BASE}/api/sessions/${free}`, {
                data: { title: original, description: originalDescription },
              });
              const rb = await restore.json().catch(() => ({}));
              note(rb.ok ? "info" : "bad", "edit class",
                rb.ok ? "fixture restored (title and description)"
                      : `RESTORE FAILED — fixture left modified: ${restore.status()}`);
            }
          } else {
            note("bad", "edit class", "Save clicked but NO PATCH request was sent");
          }
        } else {
          note("bad", "edit class", "Edit clicked but no #editable-title input appeared");
        }
      } else {
        note("warn", "edit class", "no Edit button found on the manage page");
      }
    }

    // ── Admin journey ───────────────────────────────────────────────
    console.log("\n=== ADMIN ===");
    await signIn(page, "admin");
    await visit(page, "/admin/verifications", "verifications queue");
    await visit(page, "/admin/flags", "flags console");
    await visit(page, "/admin/commission", "commission rules");

    // ── Campaigns: forming a group, joining, the waiting room ───────
    console.log("\n=== CAMPAIGNS / POOLING ===");
    await signIn(page, "learner");
    const gathering = "22222222-2222-4222-8222-000000000001";
    const accepted = "22222222-2222-4222-8222-000000000003";
    await visit(page, `/campaigns/${gathering}`, "campaign · gathering");
    await visit(page, `/campaigns/${accepted}`, "campaign · partner accepted");
    await visit(page, "/campaigns/new", "create a learning pool");
    await visit(page, "/search", "search / pool matching");
    await visit(page, "/topics", "topics");
    await visit(page, "/quick-match", "quick match");

    // Share kit — "sharing add or link of session"
    const shareBtn = page.getByRole("button", { name: /share|copy link/i }).first();
    await visit(page, `/campaigns/${gathering}`, "campaign (for share kit)");
    note(await shareBtn.count() ? "ok" : "info", "share kit",
      await shareBtn.count() ? "a share/copy-link control is present" : "no share control rendered (flag may be off)");

    // ── Live delivery: the class itself ─────────────────────────────
    console.log("\n=== LIVE CLASS ===");
    const liveSession = "11111111-1111-4111-8111-000000000007";
    const liveView = await visit(page, `/sessions/${liveSession}/live`, "live room (learner)");
    if (liveView.status === 200) {
      for (const [label, rx] of [
        ["chat", /chat|message/i],
        ["questions", /question/i],
        ["pace signal", /following|too fast|lost/i],
      ]) {
        const n = await page.getByText(rx).count().catch(() => 0);
        note(n > 0 ? "ok" : "info", "live room", `${label}: ${n} element(s)`);
      }
    }
    await visit(page, `/sessions/${liveSession}/immersive`, "immersive view");

    // ── Notes, votes ────────────────────────────────────────────────
    console.log("\n=== NOTES / VOTING ===");
    await visit(page, "/notes", "published notes");
    await visit(page, "/notes/new", "write a note");

    // ── Pre-booking questions ───────────────────────────────────────
    console.log("\n=== PRE-BOOKING QUESTIONS ===");
    const qView = await visit(page, `/sessions/${free}`, "session (pre-join questions)");
    if (qView.status === 200) {
      /**
       * ⚠️  SELECT BY id, NOT BY KEYWORD. The first version searched for a
       *     placeholder matching /question/i and found nothing — because
       *     the real placeholder is "Which part should we spend extra time
       *     on?", which contains no such word. The control was there the
       *     whole time.
       *
       *     Three of this script's "0 elements" findings were the same
       *     mistake: keyword probes against copy written deliberately to
       *     sound like a person rather than a form label. Stable hooks —
       *     ids and roles — say what is present; keywords say what I
       *     guessed it would be called.
       */
      const qBox = await page.locator("#question").count().catch(() => 0);
      const composer = await page.locator("textarea").count().catch(() => 0);
      note(qBox > 0 ? "ok" : "info", "pre-join questions",
        `#question textarea=${qBox}, textareas on page=${composer}`);
    }

    // ── Partner: verification, co-teaching, ghosting controls ───────
    console.log("\n=== PARTNER OPS ===");
    await signIn(page, "dual");
    await visit(page, "/mentor/verify", "submit verification");
    await visit(page, "/mentor/sessions/new", "create a class");
    await visit(page, "/mentor/sessions/new/series", "create a series");
    await visit(page, "/mentor/payouts", "payouts");
    await visit(page, "/mentor/demand", "local demand / learner requests");
    const manageAgain = await visit(page, `/sessions/${free}/manage`, "manage (co-mentor + reconfirm)");
    if (manageAgain.status === 200) {
      // Real copy, not my guess at it. "Reschedule" appears nowhere in the
      // UI — the heading is "Move this class", which is the house style
      // working, and my /reschedul/i probe reported a missing control.
      for (const [label, rx] of [
        ["move/reschedule", /move this class/i],
        ["cancel", /cancel/i],
        ["milestones/parts", /milestone|part/i],
        ["co-mentor (flag OFF, expect 0)", /co-?mentor|co-?teach/i],
        ["reconfirm (flag OFF, expect 0)", /reconfirm|still going ahead/i],
      ]) {
        const n = await page.getByText(rx).count().catch(() => 0);
        note(n > 0 ? "ok" : "info", "manage controls", `${label}: ${n}`);
      }
    }

    // ── Admin: verification decisions, ghosting, refunds ────────────
    console.log("\n=== ADMIN OPS ===");
    await signIn(page, "admin");
    for (const [path, label] of [
      ["/admin/verifications", "verification decisions"],
      ["/admin/payouts", "payout queue"],
      ["/admin/refunds", "refunds"],
      ["/admin/disputes", "disputes"],
      ["/admin/reliability", "partner reliability / ghosting"],
      ["/admin/at-risk", "sessions at risk"],
      ["/admin/support", "support queue"],
    ]) {
      await visit(page, path, label);
    }

    // ── Newcomer: the emptiest possible account ─────────────────────
    console.log("\n=== NEWCOMER (Meera) ===");
    await signIn(page, "newbie");
    await visit(page, "/", "newcomer home");
    await visit(page, "/join/learner", "learner onboarding");
    await visit(page, "/progress", "newcomer progress (should be empty, not broken)");

  } finally {
    console.log("\n════════ SUMMARY ════════");
    const by = (l) => findings.filter((f) => f.level === l).length;
    console.log(`bad=${by("bad")}  warn=${by("warn")}  ok=${by("ok")}`);
    for (const f of findings.filter((f) => f.level === "bad" || f.level === "warn")) {
      console.log(`  [${f.level}] ${f.area} — ${f.detail}`);
    }
    await browser.close();
  }
};

main().catch((e) => { console.error("explorer crashed:", e); process.exit(1); });
