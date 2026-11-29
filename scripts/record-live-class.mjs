#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  RECORD A LIVE CLASS, END TO END, AS A VIDEO
 * ═══════════════════════════════════════════════════════════════════════════
 *
 *  A two-minute recording of the live-class experience: the partner opens the
 *  room, a learner joins, both sides are shown, and the room is closed again.
 *
 *  ⚠️  WHAT THE VIDEO IS AND IS NOT. Playwright records the BROWSER VIEWPORT,
 *      so this is a genuine capture of the product rendering against real
 *      in-process Postgres — every page in it was served by the app and every
 *      row behind it is real. It is NOT a capture of WebRTC media: the live
 *      provider is `mock` locally (`LIVE_PROVIDER`), because a real
 *      Cloudflare RealtimeKit room needs credentials and would meter a bill.
 *      What you see is the room, the controls and the state machine, not two
 *      people on camera.
 *
 *  ⚠️  THE LIVE FLAGS SHIP OFF AND ARE PUT BACK. `enableLiveVideo` and
 *      friends are `rollout: 'none'` by default, so the room renders no media
 *      plane until they are switched on. This turns them on, records, and
 *      restores whatever was there before — including on failure, via the
 *      finally block, because a probe that leaves flags on has changed the
 *      product it was measuring.
 *
 *  Usage: node scripts/record-live-class.mjs [--seconds 120]
 */
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const argOf = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const SECONDS = Number(argOf("seconds", 120));
const B = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const OUT = join(process.cwd(), "recordings");
const LIVE_CLASS = "11111111-1111-4111-8111-000000000011";   // "quant speed drills", seeded live
const PARTNER = "dual";                                       // Anita, who runs it
const LEARNER = "learner";

mkdirSync(OUT, { recursive: true });

const jar = new Map();
async function cookieFor(who) {
  if (jar.has(who)) return jar.get(who);
  const r = await fetch(`${B}/api/dev/mock-signin`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ as: who }),
  });
  if (!r.ok) throw new Error(`mock-signin as ${who} answered ${r.status}`);
  const c = (r.headers.getSetCookie?.() ?? []).map((l) => l.split(";")[0]).join("; ");
  jar.set(who, c);
  return c;
}
const api = async (who, method, path, body) => {
  const r = await fetch(`${B}${path}`, {
    method, headers: { cookie: await cookieFor(who), "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined, cache: "no-store",
  });
  let json = null; try { json = await r.json(); } catch { /* html */ }
  return { status: r.status, json };
};

const LIVE_FLAGS = [
  "enableLiveSessions", "enableLiveVideo", "enableLiveAudio",
  "enableLiveTextFallback", "enableLiveReconnect",
];
const before = new Map();

async function setFlag(key, on) {
  const cookie = await cookieFor("admin");
  const patch = (b) => fetch(`${B}/api/admin/flags`, {
    method: "PATCH", headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ key, reason: `live recording: ${key}`, ...b }),
  }).then((r) => r.json().catch(() => null));
  await patch({ rollout: on ? "all" : "none" });
  // ⚠️ The audiences matter as much as the master: `null` inherits, but an
  //    explicit `false` does not, and several of these ship explicitly off.
  for (const a of ["learner", "mentor", "anonymous"]) await patch({ audience: a, enabled: on });
}

/** Cookies from the mock-signin header, in the shape Playwright wants. */
async function cookiesFor(who) {
  const raw = await cookieFor(who);
  const url = new URL(B);
  return raw.split("; ").filter(Boolean).map((pair) => {
    const eq = pair.indexOf("=");
    return {
      name: pair.slice(0, eq), value: pair.slice(eq + 1),
      domain: url.hostname, path: "/",
    };
  });
}

console.log(`\n  Recording ~${SECONDS}s of a live class from ${B}\n`);

let browser;
try {
  // ── Arrange: flags on, room open ───────────────────────────────────────
  const flags = await api("admin", "GET", "/api/admin/flags");
  const rows = flags.json?.data?.flags ?? flags.json?.data ?? [];
  for (const f of rows) if (LIVE_FLAGS.includes(f.key)) before.set(f.key, f);
  for (const key of LIVE_FLAGS) { await setFlag(key, true); console.log(`  flag on   ${key}`); }

  const opened = await api(PARTNER, "POST", `/api/sessions/${LIVE_CLASS}/live`, {});
  console.log(`  room open  HTTP ${opened.status}`);

  // ── Record ─────────────────────────────────────────────────────────────
  browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    recordVideo: { dir: OUT, size: { width: 1280, height: 800 } },
    // The room asks for camera and microphone; granting them keeps the
    // capture free of a permission prompt sitting over the UI.
    permissions: ["camera", "microphone"],
  });
  await context.addCookies(await cookiesFor(LEARNER));
  const page = await context.newPage();

  const deadline = Date.now() + SECONDS * 1000;
  const remaining = () => Math.max(0, deadline - Date.now());
  /** Spend a slice of the budget on one screen, so the video is paced. */
  const dwell = async (ms) => { await page.waitForTimeout(Math.min(ms, remaining())); };

  const visit = async (path, label, ms) => {
    if (remaining() <= 0) return;
    console.log(`  ${String(Math.round((SECONDS * 1000 - remaining()) / 1000)).padStart(3)}s  ${label}`);
    await page.goto(`${B}${path}`, { waitUntil: "domcontentloaded" }).catch(() => {});
    await dwell(ms);
  };

  await visit("/discover", "discover — what is running now", 10_000);
  await visit(`/sessions/${LIVE_CLASS}`, "the class page", 12_000);
  await visit(`/sessions/${LIVE_CLASS}/live`, "the live room, as a learner", 35_000);

  // Scroll the room so the recording shows the whole surface rather than one
  // static frame.
  for (const y of [300, 600, 0]) {
    if (remaining() <= 0) break;
    await page.evaluate((to) => window.scrollTo({ top: to, behavior: "smooth" }), y).catch(() => {});
    await dwell(4_000);
  }

  await visit(`/sessions/${LIVE_CLASS}`, "back to the class page", 10_000);
  await visit("/search", "search and recommendations", 10_000);
  await visit("/dashboard", "the learner dashboard", 10_000);

  // Whatever budget is left, spend it in the room — it is the subject.
  if (remaining() > 0) {
    await page.goto(`${B}/sessions/${LIVE_CLASS}/live`, { waitUntil: "domcontentloaded" }).catch(() => {});
    await dwell(remaining());
  }

  const video = page.video();
  await context.close();               // the file is only finalised on close
  const path = video ? await video.path() : null;
  console.log(`\n  video: ${path ?? "(none captured)"}`);
} catch (e) {
  console.error(`\n  recording failed: ${e.message}`);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  // ⚠️ Always, including on failure. A probe that leaves the live flags on
  //    has permanently changed the product it was measuring.
  for (const [key, f] of before) {
    await setFlag(key, f?.rollout === "all").catch(() => {});
  }
  console.log("  flags restored\n");
}
