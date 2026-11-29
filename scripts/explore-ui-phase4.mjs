#!/usr/bin/env node
/**
 * ══════════════════════════════════════════════════════════════════════════
 *  PHASE 4 — THE LIVE ROOM, TWO PEOPLE AT ONCE
 * ══════════════════════════════════════════════════════════════════════════
 *  Phase 3 reported "live room: 0 chat inputs" and I left it unexplained.
 *  It is explained now, and it was not a bug: the composer only exists
 *  inside an OPEN room, and `LiveRoom` renders explanatory text instead of
 *  the box whenever chat is off or read-only ("a missing box is
 *  indistinguishable from a bug" — its own comment). A keyword count of
 *  `input` elements cannot tell those three states apart, so this phase
 *  drives the real thing with two browser contexts: the partner opening and
 *  moderating the room, and a learner sitting in it.
 *
 *  ⚠️  RUN INSIDE A SNAPSHOT — ending a class and flipping chat settings
 *      both write, and there is no opposite call for "un-end":
 *        node scripts/mock-snapshot.mjs save
 *        node scripts/explore-ui-phase4.mjs
 *        node scripts/mock-snapshot.mjs restore
 *
 *  ⚠️  INSTALLED CHROME, NOT A DOWNLOADED BROWSER. `playwright install`
 *      dies with SELF_SIGNED_CERT_IN_CHAIN behind this TLS proxy.
 */
import { chromium } from "playwright";

const BASE = process.argv[2] ?? "http://127.0.0.1:3100";
const SESSION = "11111111-1111-4111-8111-000000000007"; // live, partner = Anita
const PARTNER = "dual";
const LEARNER = "learner";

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
  let j = null; try { j = await res.json(); } catch { /* html */ }
  return { status: res.status, ok: j?.ok, code: j?.error?.code, message: j?.error?.message, data: j?.data };
}

/** Three outcomes. A 5xx did not answer the question — see phase 3's note. */
function verdict(r) {
  if (r.status >= 500) return { level: "bad", word: `SERVER ERROR ${r.status} — question unanswered` };
  if (r.ok === false || [401, 403, 404].includes(r.status)) return { level: "ok", word: "refused" };
  return { level: "bad", word: "*** ALLOWED ***" };
}

async function setFlag(key, on) {
  const cookie = await cookieFor("admin");
  const res = await fetch(`${BASE}/api/admin/flags`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify({ scope: "flag", key, enabled: on, reason: `phase 4 drive: exercising ${key}` }),
  });
  const b = await res.json().catch(() => ({}));
  return res.ok && b.ok !== false;
}

/**
 * Poll until the app itself reports the new value, rather than sleeping a
 * guessed interval. Phase 3 slept 32s for a "30s cache" that is actually
 * 5s in `flags.ts` — a fixed sleep is both slower and less certain than
 * asking.
 */
async function waitForFlag(key, expected, timeoutMs = 45_000) {
  const started = Date.now();
  const cookie = await cookieFor(LEARNER);
  while (Date.now() - started < timeoutMs) {
    const r = await fetch(`${BASE}/api/config`, { headers: { cookie } });
    const b = await r.json().catch(() => ({}));
    if (b.data?.flags?.[key] === expected) return Math.round((Date.now() - started) / 1000);
    await new Promise((r) => setTimeout(r, 1500));
  }
  return null;
}

function watch(page) {
  const calls = [];
  page.on("response", async (res) => {
    const u = res.url();
    if (!u.includes("/api/")) return;
    let b = null; try { b = await res.json(); } catch { /* */ }
    calls.push({
      method: res.request().method(), path: new URL(u).pathname, status: res.status(),
      ok: b?.ok, code: b?.error?.code,
      payload: (() => { try { return res.request().postDataJSON(); } catch { return null; } })(),
    });
  });
  return calls;
}
const since = (calls, method, fragment) =>
  calls.filter((c) => c.method === method && c.path.includes(fragment));

const LIVE_URL = `${BASE}/sessions/${SESSION}/live`;

/**
 * ⚠️  `networkidle` NEVER FIRES IN A ROOM THAT POLLS. The first run of this
 *     phase timed out at 30s on the learner's navigation for exactly that
 *     reason — the room keeps asking for new messages, which is the room
 *     working. `domcontentloaded` plus a settle for the client render is the
 *     honest wait here; `canPost` depends on chat settings that arrive after
 *     first paint, and counting the composer before they land measures
 *     nothing.
 */
async function openRoom(page, url = LIVE_URL) {
  const res = await page.goto(url, { waitUntil: "domcontentloaded" });
  await Promise.race([
    page.locator("#chat-draft").waitFor({ timeout: 8000 }).catch(() => {}),
    page.getByText(/turned chat off|read-only right now|not on this class|sign in to join|no room here/i)
      .first().waitFor({ timeout: 8000 }).catch(() => {}),
  ]);
  await page.waitForTimeout(1200);
  return res;
}
const WORDS = ["amber", "cobalt", "harbour", "lantern", "meadow", "quartz", "thistle", "walnut"];
const stamp = () => Array.from({ length: 3 }, () => WORDS[Math.floor(Math.random() * WORDS.length)]).join(" ");

const browser = await chromium.launch({ channel: "chrome", headless: true });

try {
  // ── The room must be open before anything else is meaningful ────────────
  console.log("\n=== opening the room ===");
  const partnerCtx = await browser.newContext();
  await partnerCtx.addCookies(
    (await cookieFor(PARTNER)).split("; ").filter(Boolean).map((c) => {
      const [name, ...v] = c.split("=");
      return { name, value: v.join("=").split(";")[0], domain: "127.0.0.1", path: "/" };
    })
  );
  const partner = await partnerCtx.newPage();
  const partnerCalls = watch(partner);
  await openRoom(partner);

  const openBtn = partner.getByRole("button", { name: /open the room|open room/i });
  if (await openBtn.count()) {
    await openBtn.first().click();
    await partner.waitForTimeout(4000);
    const opens = since(partnerCalls, "POST", "/live");
    note(opens.some((c) => c.ok === true) ? "ok" : "bad", "partner opens the room",
      opens.map((c) => `${c.path} ${c.status} ok=${c.ok}`).join("; ") || "no POST captured");
  } else {
    note("info", "partner opens the room", "already open — the demo class is mid-delivery");
  }

  const inRoom = await partner.getByText(/You are in the room/i).count();
  note(inRoom ? "ok" : "bad", "partner is inside the room",
    inRoom ? "sees 'You are in the room'" : "no room body rendered");
  const console_ = await partner.getByText(/console/i).count();
  note(console_ ? "ok" : "warn", "partner console present", `${console_} heading(s)`);

  // ── The learner sits in the same room ───────────────────────────────────
  console.log("\n=== the learner in the room ===");
  const learnerCtx = await browser.newContext();
  await learnerCtx.addCookies(
    (await cookieFor(LEARNER)).split("; ").filter(Boolean).map((c) => {
      const [name, ...v] = c.split("=");
      return { name, value: v.join("=").split(";")[0], domain: "127.0.0.1", path: "/" };
    })
  );
  const learner = await learnerCtx.newPage();
  const learnerCalls = watch(learner);
  await openRoom(learner);

  const draft = learner.locator("#chat-draft");
  const hasComposer = await draft.count();
  const offCopy = await learner.getByText(/turned chat off|read-only right now/i).count();
  note(hasComposer ? "ok" : offCopy ? "info" : "bad", "chat composer",
    hasComposer ? "the box is there — phase 3's '0 inputs' was a closed room, not a bug"
    : offCopy ? "no box, but the page SAYS why — that is the intended flag-off behaviour"
    : "no box and no explanation");

  let posted = null;
  if (hasComposer) {
    // ── Sending, through the keyboard, the way a learner would ──────────
    posted = `How much detail does a 15-marker need? (${stamp()})`;
    await draft.fill(posted);

    /**
     * ⚠️  WAIT FOR THE RESPONSE, NEVER FOR THE CLOCK. The first run of this
     *     phase reported "NO POST SENT" and it was wrong: the POST was
     *     issued at 2.5s and answered at 6.2s — three browser contexts and
     *     two 3s polls make this dev server slow — and I looked at 3.5s.
     *     The same fixed-timeout mistake had already produced a false "no
     *     PATCH sent" in an earlier drive. A missing call and a slow call
     *     are different findings and a sleep cannot tell them apart.
     */
    const waitPost = learner
      .waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/chat"), { timeout: 30_000 })
      .catch(() => null);
    await draft.press("Enter");
    const response = await waitPost;

    let sentBody = null;
    if (response) { try { sentBody = await response.json(); } catch { /* */ } }
    note(sentBody?.ok === true ? "ok" : "bad", "learner sends a message",
      response ? `POST → ${response.status()} ok=${sentBody?.ok} ${sentBody?.error?.code ?? ""}`
               : "NO POST within 30s");
    const sent = since(learnerCalls, "POST", "/chat").at(-1);
    if (sent?.payload) note("info", "chat payload", JSON.stringify(sent.payload).slice(0, 120));
    // The client refreshes the feed after a successful send; let it land.
    await learner.waitForTimeout(2500);

    const echoed = await learner.getByText(posted.slice(0, 34), { exact: false }).count();
    note(echoed ? "ok" : "bad", "message appears in the sender's feed",
      echoed ? "echoed back into the transcript" : "sent but never rendered");

    // Empty message must not be sendable at all.
    await draft.fill("");
    const sendBtn = learner.getByRole("button", { name: /^send$/i });
    const disabled = await sendBtn.first().isDisabled().catch(() => null);
    note(disabled === true ? "ok" : "warn", "empty message",
      `Send is ${disabled === true ? "disabled — nothing to send" : `enabled (${disabled})`}`);

    // ── The partner should see it without reloading ────────────────────
    // Retried, not sampled once: the feed arrives on a 3s poll, so a single
    // look after a fixed sleep tests my timing rather than the room.
    const seenByPartner = await partner.getByText(posted.slice(0, 34), { exact: false })
      .first().waitFor({ timeout: 15_000 }).then(() => true).catch(() => false);
    note(seenByPartner ? "ok" : "warn", "the partner sees it live",
      seenByPartner ? "arrived by poll, no reload" : "not visible within 15s of polling");
  }

  // ── Moderation: the partner turns chat off, the learner is TOLD ─────────
  console.log("\n=== the partner turns chat off ===");
  const chatToggle = partner.locator("label", { hasText: /chat/i })
    .locator("input[type=checkbox], button[role=switch]");
  const settingsBefore = await api(PARTNER, "GET", `/api/sessions/${SESSION}/chat`);
  note("info", "chat settings", JSON.stringify(settingsBefore.data?.settings ?? settingsBefore.data ?? {}).slice(0, 140));

  /**
   * ⚠️  A CLICK THAT RESOLVES IS NOT A SETTING THAT CHANGED. The first run
   *     clicked a checkbox in the console, took the resolved promise as
   *     proof, and then reported "chat off explains itself — box still
   *     there" as an app fault. Chat was still ON: the click landed on a
   *     different toggle (this console has four). Confirm against the API,
   *     and only fall back once the state is known.
   */
  if (await chatToggle.count()) {
    await chatToggle.first().click().catch(() => {});
    await partner.waitForTimeout(2500);
  }
  let mid = await api(PARTNER, "GET", `/api/sessions/${SESSION}/chat`);
  if (mid.data?.settings?.enabled !== false) {
    const r = await api(PARTNER, "PATCH", `/api/sessions/${SESSION}/chat`, { enabled: false });
    note(r.ok === true ? "info" : "warn", "chat turned off",
      `the console toggle did not do it (${await chatToggle.count()} checkbox(es) found); PATCH → ${r.status} ok=${r.ok} ${r.code ?? ""}`);
  } else {
    note("ok", "chat turned off", "the partner's console toggle did it");
  }
  mid = await api(PARTNER, "GET", `/api/sessions/${SESSION}/chat`);
  note(mid.data?.settings?.enabled === false ? "ok" : "bad", "chat is now off",
    `enabled=${mid.data?.settings?.enabled}`);
  await partner.waitForTimeout(1000);
  await openRoom(learner);
  const nowOff = await learner.getByText(/turned chat off|read-only right now/i).count();
  const boxGone = (await learner.locator("#chat-draft").count()) === 0;
  note(nowOff && boxGone ? "ok" : "warn", "chat off explains itself",
    `${boxGone ? "box gone" : "box still there"}, ${nowOff ? "and the reason is on screen" : "with NO reason shown"}`);

  // A learner must not be able to post round the back of a closed chat.
  const sneak = await api(LEARNER, "POST", `/api/sessions/${SESSION}/chat`, { body: `Posting while chat is off (${stamp()})` });
  const v = verdict(sneak);
  note(v.level, "posting while chat is off", `${sneak.status} ${sneak.code ?? ""} ${v.word}`);

  // Back on, so the restore leaves less to undo.
  await api(PARTNER, "PATCH", `/api/sessions/${SESSION}/chat`, { enabled: true });

  // ── Who is allowed in the room at all ──────────────────────────────────
  console.log("\n=== who may be in the room ===");
  const strangerCtx = await browser.newContext();
  await strangerCtx.addCookies(
    (await cookieFor("newbie")).split("; ").filter(Boolean).map((c) => {
      const [name, ...v] = c.split("=");
      return { name, value: v.join("=").split(";")[0], domain: "127.0.0.1", path: "/" };
    })
  );
  const stranger = await strangerCtx.newPage();
  await openRoom(stranger);
  const notOn = await stranger.getByText(/not on this class/i).count();
  const strangerBox = await stranger.locator("#chat-draft").count();
  note(notOn && !strangerBox ? "ok" : "bad", "a non-participant",
    notOn ? "told they are not on the class, no composer" : "*** got something other than a refusal ***");

  const anonCtx = await browser.newContext();
  const anon = await anonCtx.newPage();
  await openRoom(anon);
  const signIn = await anon.getByText(/sign in to join/i).count();
  note(signIn ? "ok" : "bad", "anonymous at the room door",
    signIn ? "asked to sign in" : "*** no sign-in wall ***");

  const anonPost = await api(null, "POST", `/api/sessions/${SESSION}/chat`, { body: `anonymous chat (${stamp()})` });
  const av = verdict(anonPost);
  note(av.level, "anonymous posting to chat", `${anonPost.status} ${anonPost.code ?? ""} ${av.word}`);

  // ── The flag: off must not read as "your class is gone" ────────────────
  console.log("\n=== enableLiveSessions OFF ===");
  if (await setFlag("enableLiveSessions", false)) {
    const took = await waitForFlag("enableLiveSessions", false);
    if (took === null) {
      note("warn", "flag propagation", "still reading true after 45s — not judging the OFF copy");
    } else {
      note("info", "flag propagation", `visible in /api/config after ~${took}s`);
      const res = await openRoom(learner);
      const noRoom = await learner.getByText(/no room here/i).count();
      const notFound = await learner.getByText(/404|not found/i).count();
      note(noRoom && !notFound ? "ok" : "bad", "room with the flag off",
        `HTTP ${res?.status()} — ${noRoom ? "'this class has no room here'" : "no such copy"}` +
        `${notFound ? ", and a 404 message a paying learner should never see" : ""}`);
      const stillListed = await openRoom(learner, `${BASE}/sessions/${SESSION}`);
      note(stillListed?.status() === 200 ? "ok" : "bad", "the class itself with live off",
        `class page still ${stillListed?.status()} — the class exists, only the room does not`);
    }
    await setFlag("enableLiveSessions", true);
    await waitForFlag("enableLiveSessions", true);
    note("info", "flag restored", "enableLiveSessions back ON");
  } else {
    note("warn", "enableLiveSessions", "could not flip the flag — skipped the OFF check");
  }

  await browser.close();
} catch (e) {
  note("bad", "harness", `${e.message}`);
  await browser.close().catch(() => {});
}

const tally = findings.reduce((a, f) => ({ ...a, [f.level]: (a[f.level] ?? 0) + 1 }), {});
console.log(`\n=== phase 4: bad=${tally.bad ?? 0} warn=${tally.warn ?? 0} ok=${tally.ok ?? 0} info=${tally.info ?? 0} ===`);
for (const f of findings.filter((f) => f.level !== "ok" && f.level !== "info")) {
  console.log(`  ${f.level.toUpperCase()} ${f.area} — ${f.detail}`);
}
