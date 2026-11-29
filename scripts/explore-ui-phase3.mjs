#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  PHASE 3 — DESTRUCTIVE JOURNEYS, MOBILE, AND KEYBOARD
 * ═══════════════════════════════════════════════════════════════════════
 *  Phases 1 and 2 covered rendering, edits and refusals. This one does the
 *  things that cannot be undone by an opposite API call — approving a
 *  verification grants a role — plus the two surfaces never touched at all:
 *  a phone-sized viewport and keyboard-only navigation.
 *
 *  ⚠️  RUN INSIDE A SNAPSHOT:
 *        node scripts/mock-snapshot.mjs save
 *        node scripts/explore-ui-phase3.mjs
 *        node scripts/mock-snapshot.mjs restore
 *
 *      Not optional. Approving a verification writes a role membership and
 *      an immutable verified title; there is no "unapprove". Per-row
 *      restore already went wrong once in phase 1.
 */
import { chromium } from "playwright";

const BASE = process.argv[2] ?? "http://127.0.0.1:3100";
const findings = [];
const note = (level, area, detail) => {
  findings.push({ level, area, detail });
  console.log(`${{ ok: "  ok  ", warn: " WARN ", bad: " BAD  ", info: " info " }[level]} ${area} — ${detail}`);
};

const SESSION_LIVE = "11111111-1111-4111-8111-000000000007";
const CAMPAIGN_GATHER = "22222222-2222-4222-8222-000000000001";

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
  let j = null; try { j = await res.json(); } catch { /* html error page */ }
  return { status: res.status, ok: j?.ok, code: j?.error?.code, message: j?.error?.message, data: j?.data };
}

/**
 * ⚠️  A 5xx IS NOT A REFUSAL AND MUST NEVER READ AS ONE.
 *
 *     The first run of this phase reported "*** ALLOWED ***" for a learner
 *     approving a verification. It had not been allowed — the server was
 *     returning 500 to everything, because `next build` had been run while
 *     this dev server was live and the two fought over `.next`.
 *
 *     The check was `r.ok === false`, and a 500 with an HTML body gives
 *     `ok === undefined`, which is not `false`. So a broken server looked
 *     exactly like a broken permission check. That is the worst possible
 *     failure mode for a security probe: it cries wolf, and next time it is
 *     believed less.
 *
 *     Three outcomes now, never two: refused, allowed, or the server fell
 *     over and the question was not answered at all.
 */
function verdict(r) {
  if (r.status >= 500) return { level: "bad", word: `SERVER ERROR ${r.status} — question unanswered` };
  if (r.ok === false || r.status === 401 || r.status === 403 || r.status === 404) {
    return { level: "ok", word: "refused" };
  }
  return { level: "bad", word: "*** ALLOWED ***" };
}

async function setFlag(key, on) {
  const cookie = await cookieFor("admin");
  const res = await fetch(`${BASE}/api/admin/flags`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify({ scope: "flag", key, enabled: on, reason: `phase 3 drive: exercising ${key}` }),
  });
  const b = await res.json().catch(() => ({}));
  return res.ok && b.ok !== false;
}
const waitFlags = () => new Promise((r) => setTimeout(r, 32_000));

function watch(page) {
  const calls = [];
  const h = async (res) => {
    const u = res.url();
    if (!u.includes("/api/")) return;
    let b = null; try { b = await res.json(); } catch { /* */ }
    calls.push({
      method: res.request().method(), path: new URL(u).pathname, status: res.status(),
      ok: b?.ok, code: b?.error?.code, message: b?.error?.message,
    });
  };
  page.on("response", h);
  return { calls, stop: () => page.off("response", h) };
}

/** Words with no digits — a digit run trips the content scanner. */
const uniq = () => ["amber", "cobalt", "harbour", "lantern", "meadow", "quartz"]
  .sort(() => Math.random() - 0.5).slice(0, 3).join(" ");

const main = async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const desktop = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const asPage = async (p, who) => { await p.request.post(`${BASE}/api/dev/mock-signin`, { data: { as: who } }); };

  try {
    // ════════ LIVE CHAT · send a message ════════
    console.log("\n=== LIVE · send a chat message ===");
    await asPage(desktop, "learner");
    await desktop.goto(`${BASE}/sessions/${SESSION_LIVE}/live`, { waitUntil: "domcontentloaded", timeout: 90_000 });
    await desktop.waitForTimeout(3000);

    const inputs = desktop.locator('textarea:visible, input[type="text"]:visible');
    const n = await inputs.count();
    note("info", "live chat", `${n} visible text input(s) in the live room`);
    if (n > 0) {
      const w = watch(desktop);
      await inputs.first().fill(`Could you repeat the intro split? ${uniq()}`);
      const send = desktop.getByRole("button", { name: /send|post|say/i }).first();
      if (await send.count()) {
        await send.click();
        await desktop.waitForTimeout(4000);
        w.stop();
        const chat = w.calls.find((c) => c.path.includes("/chat"));
        note(chat?.ok ? "ok" : chat ? "bad" : "warn", "live chat",
          chat ? `${chat.method} ${chat.path} → ${chat.status} ok=${chat.ok} ${chat.code ?? ""} ${chat.message ?? ""}`
               : "send clicked but no /chat call observed");
      } else note("warn", "live chat", "input present but no send button");
    }

    // Negative: a learner with no seat must not post into the room.
    const outsider = await api("mentor3", "POST", `/api/sessions/${SESSION_LIVE}/chat`, { body: `Not my class ${uniq()}` });
    const ov = verdict(outsider);
    note(ov.level, "live chat",
      `non-participant posting → ${outsider.status} ${outsider.code ?? ""} ${ov.word}`);

    // ════════ CAMPAIGN · join, then join again ════════
    console.log("\n=== CAMPAIGN · join ===");
    const before = await api("newbie", "GET", `/api/campaigns/${CAMPAIGN_GATHER}`);
    note("info", "join campaign", `learners committed before: ${before.data?.campaign?.learnerCount}`);

    const join = await api("newbie", "POST", `/api/campaigns/${CAMPAIGN_GATHER}/join`, {});
    note(join.ok ? "ok" : "warn", "join campaign",
      `join → ${join.status} ok=${join.ok} ${join.code ?? ""} ${(join.message ?? "").slice(0, 70)}`);

    const after = await api("newbie", "GET", `/api/campaigns/${CAMPAIGN_GATHER}`);
    const grew = (after.data?.campaign?.learnerCount ?? 0) > (before.data?.campaign?.learnerCount ?? 0);
    note(join.ok ? (grew ? "ok" : "bad") : "info", "join campaign",
      `committed after: ${after.data?.campaign?.learnerCount} ${join.ok ? (grew ? "(counted)" : "(NOT counted)") : ""}`);

    const twice = await api("newbie", "POST", `/api/campaigns/${CAMPAIGN_GATHER}/join`, {});
    const third = await api("newbie", "GET", `/api/campaigns/${CAMPAIGN_GATHER}`);
    note(third.data?.campaign?.learnerCount === after.data?.campaign?.learnerCount ? "ok" : "bad",
      "join campaign",
      `joining twice → ${twice.status} ${twice.code ?? ""}; count stayed ${third.data?.campaign?.learnerCount}`);

    // ════════ VERIFICATION · approve and reject (DESTRUCTIVE) ════════
    console.log("\n=== VERIFICATION · decisions (destructive) ===");
    const queue = await api("admin", "GET", "/api/verify/review");
    const pending = queue.data?.pending ?? queue.data?.submissions ?? queue.data ?? [];
    note("info", "verification", `queue → ${queue.status} items=${Array.isArray(pending) ? pending.length : "?"}`);

    // Negative first — these must fail regardless of what the queue holds.
    for (const [label, who] of [["a learner", "learner"], ["a partner", "dual"], ["anonymous", null]]) {
      const r = await api(who, "POST", "/api/verify/review",
        { submissionId: "00000000-0000-0000-0000-0000000000v2", decision: "approve", note: "should be refused" });
      const v = verdict(r);
      note(v.level, "verification", `${label} approving → ${r.status} ${r.code ?? ""} ${v.word}`);
    }

    if (Array.isArray(pending) && pending.length > 0) {
      const target = pending[0]?.id ?? pending[0]?.submissionId;
      const approve = await api("admin", "POST", "/api/verify/review",
        { submissionId: target, decision: "approve", note: "phase 3 drive: approving a pending submission" });
      note(approve.ok ? "ok" : "info", "verification",
        `admin approve → ${approve.status} ok=${approve.ok} ${approve.code ?? ""} ${(approve.message ?? "").slice(0, 80)}`);

      const replay = await api("admin", "POST", "/api/verify/review",
        { submissionId: target, decision: "reject", note: "phase 3 drive: deciding the same submission twice" });
      const rv = verdict(replay);
      note(rv.level, "verification", `deciding it twice → ${replay.status} ${replay.code ?? ""} ${rv.word}`);
    } else {
      note("info", "verification", "no pending submission to decide — skipping the approve path");
    }

    // ════════ NOTES · publishing, flag off then on ════════
    console.log("\n=== NOTES · flag off → on ===");
    const notesOff = await desktop.goto(`${BASE}/notes/new`, { waitUntil: "domcontentloaded", timeout: 90_000 });
    note(notesOff?.status() === 404 ? "ok" : "info", "notes",
      `flag OFF: /notes/new → HTTP ${notesOff?.status()} ${notesOff?.status() === 404 ? "(absent, as designed)" : ""}`);

    if (await setFlag("enableNotePublishing", true)) {
      await waitFlags();
      const notesOn = await desktop.goto(`${BASE}/notes/new`, { waitUntil: "domcontentloaded", timeout: 90_000 });
      note(notesOn?.status() === 200 ? "ok" : "bad", "notes",
        `flag ON: /notes/new → HTTP ${notesOn?.status()}`);
      if (notesOn?.status() === 200) {
        const fields = await desktop.locator("input:visible, textarea:visible").count();
        note(fields > 0 ? "ok" : "warn", "notes", `editor fields visible: ${fields}`);
      }
      await setFlag("enableNotePublishing", false);
      note("info", "notes", "flag restored to OFF");
    }

    // ════════ MOBILE · 375×667, the size most learners will use ════════
    console.log("\n=== MOBILE · 375×667 ===");
    const mobile = await browser.newPage({
      viewport: { width: 375, height: 667 },
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
      isMobile: true, hasTouch: true, deviceScaleFactor: 2,
    });
    await asPage(mobile, "learner");
    for (const [path, label] of [["/", "home"], ["/discover", "discover"], ["/progress", "progress"], ["/login", "login"]]) {
      const res = await mobile.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded", timeout: 90_000 });
      await mobile.waitForTimeout(900);
      // Horizontal overflow is the classic phone defect: content wider than
      // the screen forces sideways scrolling and hides controls.
      const overflow = await mobile.evaluate(() =>
        Math.max(0, document.documentElement.scrollWidth - window.innerWidth));
      note(overflow > 4 ? "bad" : "ok", "mobile layout",
        `${label} → HTTP ${res?.status()} overflow=${overflow}px`);
    }
    await mobile.close();

    // ════════ KEYBOARD · can it be used without a mouse ════════
    console.log("\n=== KEYBOARD only ===");
    await desktop.goto(`${BASE}/discover`, { waitUntil: "domcontentloaded", timeout: 90_000 });
    await desktop.waitForTimeout(1200);

    // First stop should be the skip link — the control that lets a keyboard
    // user bypass the nav instead of tabbing through it on every page.
    await desktop.keyboard.press("Tab");
    const first = await desktop.evaluate(() => {
      const el = document.activeElement;
      return el ? `${el.tagName.toLowerCase()}:${(el.textContent ?? "").trim().slice(0, 40)}` : "none";
    });
    note(/skip/i.test(first) ? "ok" : "warn", "keyboard", `first Tab stop: ${first}`);

    // Walk 25 stops and check focus is always visible somewhere real.
    let reachable = 0, invisible = 0;
    for (let i = 0; i < 25; i++) {
      await desktop.keyboard.press("Tab");
      const state = await desktop.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return null;
        const s = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return {
          onScreen: r.width > 0 && r.height > 0,
          ring: s.outlineStyle !== "none" || s.boxShadow !== "none" || s.borderColor !== "",
        };
      });
      if (state) { reachable++; if (state.onScreen && !state.ring) invisible++; }
    }
    note(reachable > 10 ? "ok" : "warn", "keyboard", `${reachable}/25 tab stops landed on a real control`);
    note(invisible === 0 ? "ok" : "warn", "keyboard",
      `${invisible} focused control(s) with no visible focus indicator`);

  } finally {
    console.log("\n════════ PHASE 3 SUMMARY ════════");
    const by = (l) => findings.filter((f) => f.level === l).length;
    console.log(`bad=${by("bad")}  warn=${by("warn")}  ok=${by("ok")}  info=${by("info")}`);
    const probs = findings.filter((f) => f.level === "bad" || f.level === "warn");
    if (!probs.length) console.log("  no failures or surprises");
    for (const f of probs) console.log(`  [${f.level}] ${f.area} — ${f.detail}`);
    console.log("\nREMEMBER: node scripts/mock-snapshot.mjs restore");
    await browser.close();
  }
};

main().catch((e) => { console.error("phase 3 crashed:", e); process.exit(1); });
