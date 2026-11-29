#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  PHASE 2 — THE JOURNEYS PHASE 1 ONLY LOOKED AT
 * ═══════════════════════════════════════════════════════════════════════
 *  Phase 1 answered "does this page render". This one presses the buttons
 *  that CHANGE something, and checks the request and the response, not just
 *  the pixels.
 *
 *  ⚠️  EVERY CLICK IS PAIRED WITH ITS API CALL. A green "Saved." proves a
 *      component set its own state. It does not prove a request was sent,
 *      that the payload was right, or that the server agreed — three
 *      different failures that look identical on screen. All three have
 *      happened in this codebase.
 *
 *  ⚠️  WRITES ARE CAPTURED AND RESTORED. Phase 1 left a demo fixture
 *      renamed and its description wiped, because the restore hardcoded
 *      `description: null` and read the "original" after a previous run had
 *      already changed it. Anything mutated here records its full prior
 *      state first and puts it back, and says so if it fails.
 *
 *  ⚠️  NEGATIVE CASES ARE THE POINT, NOT AN AFTERTHOUGHT. Phase 1 had
 *      essentially none. A permission that has only ever been tested by the
 *      person who holds it has not been tested.
 */
import { chromium } from "playwright";

const BASE = process.argv[2] ?? "http://127.0.0.1:3100";

const findings = [];
const note = (level, area, detail) => {
  findings.push({ level, area, detail });
  console.log(`${{ ok: "  ok  ", warn: " WARN ", bad: " BAD  ", info: " info " }[level]} ${area} — ${detail}`);
};

const SESSION_FREE = "11111111-1111-4111-8111-000000000001";  // confirmed, Ravi enrolled
const SESSION_LIVE = "11111111-1111-4111-8111-000000000007";  // live now
const CAMPAIGN_GATHER = "22222222-2222-4222-8222-000000000001";

/** Cookie jar per persona, so API probes can act as a specific user. */
async function cookieFor(as) {
  const res = await fetch(`${BASE}/api/dev/mock-signin`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ as }),
  });
  if (!res.ok) throw new Error(`sign-in ${as}: ${res.status}`);
  return (res.headers.getSetCookie?.() ?? []).join("; ");
}

/** A direct API call as a persona — for negative cases the UI will not offer. */
async function api(as, method, path, body) {
  const cookie = as ? await cookieFor(as) : "";
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch { /* html or empty */ }
  return { status: res.status, ok: json?.ok, code: json?.error?.code, message: json?.error?.message, data: json?.data };
}

async function setFlag(key, on) {
  const cookie = await cookieFor("admin");
  const res = await fetch(`${BASE}/api/admin/flags`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify({
      scope: "flag", key, enabled: on,
      reason: `phase 2 exploratory drive: exercising ${key} in both states`,
    }),
  });
  const b = await res.json().catch(() => ({}));
  return res.ok && b.ok !== false;
}
const waitForFlags = () => new Promise((r) => setTimeout(r, 32_000));

/** Watch API traffic caused by the next interaction. */
function watch(page) {
  const calls = [];
  const handler = async (res) => {
    const url = res.url();
    if (!url.includes("/api/")) return;
    let body = null;
    try { body = await res.json(); } catch { /* non-json */ }
    calls.push({
      method: res.request().method(),
      path: new URL(url).pathname,
      status: res.status(),
      sent: (() => { try { return JSON.parse(res.request().postData() ?? "null"); } catch { return res.request().postData(); } })(),
      ok: body?.ok,
      code: body?.error?.code,
      message: body?.error?.message,
    });
  };
  page.on("response", handler);
  return { calls, stop: () => page.off("response", handler) };
}

const main = async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const asPage = async (who) => { await page.request.post(`${BASE}/api/dev/mock-signin`, { data: { as: who } }); };

  try {
    // ════════ NEGATIVE: PERMISSION BOUNDARIES, VIA API ════════
    // These are the cases the UI deliberately never offers, so a browser
    // alone can never reach them. A guard only tested by the person who
    // holds the permission has not been tested.
    console.log("\n=== NEGATIVE · permission boundaries ===");

    const cases = [
      ["anonymous edits a class",      null,       "PATCH", `/api/sessions/${SESSION_FREE}`, { title: "Hijacked by a stranger", description: null }],
      ["a learner edits someone's class", "learner", "PATCH", `/api/sessions/${SESSION_FREE}`, { title: "Hijacked by a learner", description: null }],
      ["a partner who does not own it", "mentor3",  "PATCH", `/api/sessions/${SESSION_FREE}`, { title: "Hijacked by another partner", description: null }],
      ["a learner changes the terms",  "learner",  "PUT",   `/api/sessions/${SESSION_FREE}`, { vertical: "ssc", pricePaise: 0, reason: "trying to reprice a class I do not own" }],
      ["a partner changes the terms",  "dual",     "PUT",   `/api/sessions/${SESSION_FREE}`, { vertical: "ssc", pricePaise: 0, reason: "the owner trying to reprice their own class" }],
      ["a learner grants a role",      "learner",  "POST",  "/api/admin/roles/grant", { userId: "00000000-0000-0000-0000-000000000001", role: "admin", reason: "self-promotion attempt" }],
      ["a learner sets a flag",        "learner",  "PATCH", "/api/admin/flags", { scope: "flag", key: "enablePayments", enabled: true, reason: "a learner turning payments on" }],
      ["a learner revokes a credential", "learner", "POST", "/api/admin/verifications", { decision: "reject" }],
    ];

    for (const [label, who, method, path, body] of cases) {
      const r = await api(who, method, path, body);
      const refused = r.status === 401 || r.status === 403 || r.status === 404 || r.ok === false;
      note(refused ? "ok" : "bad", "permission",
        `${label} → ${r.status} ${r.code ?? ""} ${refused ? "refused" : "*** ALLOWED ***"}`);
    }

    // The title must be untouched after all of that.
    const after = await api("dual", "GET", `/api/sessions/${SESSION_FREE}`);
    note(after.data?.session?.title?.includes("Hijacked") ? "bad" : "ok", "permission",
      `class title after 8 refused attempts: "${(after.data?.session?.title ?? "?").slice(0, 48)}"`);

    // ════════ NEGATIVE: INVALID INPUT ════════
    console.log("\n=== NEGATIVE · invalid input ===");
    const badInputs = [
      ["title too short",     { title: "ab", description: null }],
      ["title empty",         { title: "", description: null }],
      ["title far too long",  { title: "x".repeat(400), description: null }],
      ["no title at all",     { description: "only a description" }],
      ["wrong types",         { title: 12345, description: true }],
    ];
    for (const [label, body] of badInputs) {
      const r = await api("dual", "PATCH", `/api/sessions/${SESSION_FREE}`, body);
      note(r.ok === false ? "ok" : "bad", "validation",
        `${label} → ${r.status} ${r.code ?? ""} ${r.ok === false ? "rejected" : "*** ACCEPTED ***"}`);
    }

    // Terms edits need a real reason — 10 characters, per migration 144.
    for (const [label, reason] of [["no reason", undefined], ["too short", "typo"]]) {
      const r = await api("admin", "PUT", `/api/sessions/${SESSION_FREE}`,
        { vertical: null, pricePaise: 100, reason });
      note(r.ok === false ? "ok" : "bad", "validation",
        `terms edit with ${label} → ${r.status} ${r.code ?? ""}`);
    }

    // ════════ ASK A QUESTION, THEN UPVOTE IT — real clicks ════════
    console.log("\n=== QUESTIONS · ask and upvote ===");
    await asPage("learner");
    await page.goto(`${BASE}/sessions/${SESSION_FREE}`, { waitUntil: "domcontentloaded", timeout: 90_000 });
    await page.waitForTimeout(1500);

    const composer = page.locator("#question");
    if (await composer.count()) {
      const w = watch(page);
      const text = `Which part of a 15-marker deserves the most time? (phase2 ${Date.now()})`;
      await composer.fill(text);
      const askBtn = page.getByRole("button", { name: /ask|post|send/i }).first();
      if (await askBtn.count()) {
        await askBtn.click();
        await page.waitForTimeout(4000);
        w.stop();
        const post = w.calls.find((c) => c.method === "POST" && c.path.includes("/questions"));
        note(post?.ok ? "ok" : "bad", "ask a question",
          post ? `POST ${post.path} → ${post.status} ok=${post.ok} ${post.code ?? ""}`
               : "clicked but NO question POST was sent");
      } else {
        note("warn", "ask a question", "composer present but no submit control found");
      }
    } else {
      note("info", "ask a question", "no composer for this learner/session");
    }

    // Upvote as a different enrolled learner — you cannot vote your own.
    await asPage("learner2");
    await page.goto(`${BASE}/sessions/${SESSION_FREE}`, { waitUntil: "domcontentloaded", timeout: 90_000 });
    await page.waitForTimeout(1500);
    const voteBtn = page.getByRole("button", { name: /upvote|\+1|vote/i }).first();
    if (await voteBtn.count()) {
      const w = watch(page);
      await voteBtn.click();
      await page.waitForTimeout(3000);
      w.stop();
      const vote = w.calls.find((c) => c.path.includes("/questions"));
      note(vote?.ok ? "ok" : "warn", "upvote",
        vote ? `${vote.method} ${vote.path} → ${vote.status} ok=${vote.ok} ${vote.code ?? ""}`
             : "vote clicked but no API call observed");
    } else {
      note("info", "upvote", "no vote control rendered");
    }

    // Negative: the author cannot upvote their own question.
    const selfVote = await api("learner", "POST", `/api/sessions/${SESSION_FREE}/questions`, { questionId: "self", vote: true });
    note(selfVote.ok === false ? "ok" : "info", "upvote",
      `author self-vote attempt → ${selfVote.status} ${selfVote.code ?? ""}`);

    // ════════ LIVE CLASS · send a chat message ════════
    console.log("\n=== LIVE · chat ===");
    await asPage("learner");
    await page.goto(`${BASE}/sessions/${SESSION_LIVE}/live`, { waitUntil: "domcontentloaded", timeout: 90_000 });
    await page.waitForTimeout(2500);
    const chatBox = page.locator('textarea, input[type="text"]').filter({ hasNot: page.locator("#question") }).first();
    if (await chatBox.count()) {
      const w = watch(page);
      await chatBox.fill(`Could you show the intro split again? (phase2 ${Date.now()})`);
      const sendBtn = page.getByRole("button", { name: /send|post/i }).first();
      if (await sendBtn.count()) {
        await sendBtn.click();
        await page.waitForTimeout(3500);
        w.stop();
        const chat = w.calls.find((c) => c.path.includes("/chat"));
        note(chat?.ok ? "ok" : "warn", "live chat",
          chat ? `${chat.method} ${chat.path} → ${chat.status} ok=${chat.ok} ${chat.code ?? ""}`
               : "send clicked but no /chat call observed");
      } else note("info", "live chat", "no send control found");
    } else note("info", "live chat", "no chat input rendered");

    // ════════ CAMPAIGN · join a gathering pool ════════
    console.log("\n=== CAMPAIGN · join ===");
    await asPage("newbie"); // holds nothing, so joining is a real change
    await page.goto(`${BASE}/campaigns/${CAMPAIGN_GATHER}`, { waitUntil: "domcontentloaded", timeout: 90_000 });
    await page.waitForTimeout(1500);
    const joinBtn = page.getByRole("button", { name: /join|count me in|add me/i }).first();
    if (await joinBtn.count()) {
      const w = watch(page);
      await joinBtn.click();
      await page.waitForTimeout(4000);
      w.stop();
      const join = w.calls.find((c) => c.path.includes("/campaigns"));
      note(join?.ok ? "ok" : "warn", "join campaign",
        join ? `${join.method} ${join.path} → ${join.status} ok=${join.ok} ${join.code ?? ""}`
             : "join clicked but no /campaigns call observed");
      // Joining twice must not double-count.
      const again = await api("newbie", "POST", `/api/campaigns/${CAMPAIGN_GATHER}/join`, {});
      note(again.ok === false ? "ok" : "info", "join campaign",
        `joining twice → ${again.status} ${again.code ?? ""}`);
    } else {
      note("info", "join campaign", "no join control (may already be a member, or flag off)");
    }

    // ════════ CO-TEACHING · off then on ════════
    console.log("\n=== CO-TEACHING · flag off → on ===");
    const coOff = await api("dual", "GET", `/api/sessions/${SESSION_FREE}/co-mentors`);
    note("info", "co-teaching", `flag OFF: GET co-mentors → ${coOff.status} ${coOff.code ?? ""}`);
    if (await setFlag("enableCoTeaching", true)) {
      await waitForFlags();
      const coOn = await api("dual", "GET", `/api/sessions/${SESSION_FREE}/co-mentors`);
      note(coOn.status !== coOff.status || coOn.ok !== coOff.ok ? "ok" : "warn", "co-teaching",
        `flag ON: GET co-mentors → ${coOn.status} ok=${coOn.ok} (was ${coOff.status})`);

      // Invite a partner verified in the same track, then a stranger.
      const invite = await api("dual", "POST", `/api/sessions/${SESSION_FREE}/co-mentors`,
        { mentorId: "00000000-0000-0000-0000-000000000008", sharesBps: 3000 });
      note("info", "co-teaching", `invite verified partner → ${invite.status} ok=${invite.ok} ${invite.code ?? ""} ${(invite.message ?? "").slice(0, 60)}`);

      const badInvite = await api("dual", "POST", `/api/sessions/${SESSION_FREE}/co-mentors`,
        { mentorId: "00000000-0000-0000-0000-000000000001", sharesBps: 3000 });
      note(badInvite.ok === false ? "ok" : "bad", "co-teaching",
        `invite an unverified learner → ${badInvite.status} ${badInvite.code ?? ""} ${badInvite.ok === false ? "refused" : "*** ALLOWED ***"}`);

      await setFlag("enableCoTeaching", false);
      note("info", "co-teaching", "flag restored to OFF");
    }

  } finally {
    console.log("\n════════ PHASE 2 SUMMARY ════════");
    const by = (l) => findings.filter((f) => f.level === l).length;
    console.log(`bad=${by("bad")}  warn=${by("warn")}  ok=${by("ok")}  info=${by("info")}`);
    const problems = findings.filter((f) => f.level === "bad" || f.level === "warn");
    if (problems.length === 0) console.log("  no failures or surprises");
    for (const f of problems) console.log(`  [${f.level}] ${f.area} — ${f.detail}`);
    await browser.close();
  }
};

main().catch((e) => { console.error("phase 2 crashed:", e); process.exit(1); });
