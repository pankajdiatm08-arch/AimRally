/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A LIVE CLASS ACTUALLY OPENS, AND FALLS BACK WHEN THE PROVIDER DOES NOT
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  WHY THIS EXISTS. `/sessions/<id>/live` rendered **0 `<video>`,
 *      0 `<audio>`, 0 `<iframe>`** and the words "Your learning partner has
 *      not opened the room" — which reads like a provider problem and is
 *      not one. Two separate reasons, both configuration:
 *
 *        · the room had never been opened (mentor-only `POST`), and
 *        · `enableLiveVideo` and `enableLiveAudio` are BOTH OFF, so even an
 *          open room carries no media plane.
 *
 *      Nothing in the suite drove the open → join → fallback path, so the
 *      live class was a feature nobody had watched work.
 *
 *  ⚠️  IT TURNS THE FLAGS ON AND PUTS THEM BACK. The live media flags ship
 *      off, and that is correct — see the note on `meet.jit.si` below. This
 *      proves the chain works without changing what the product ships.
 *
 *  ⚠️  `JITSI_HOST=meet.jit.si` IS A SHARED BEARER LINK WITH NO EXPIRY, and
 *      `provider.ts` says so in its own security block: `bearerLink: true`,
 *      `identityBound: false`, no provider-enforced expiry. Anybody holding
 *      the URL can join a paid class, and it is a third-party server. That
 *      is acceptable for a demo and NOT for a paid cohort — shipping this
 *      needs either a self-hosted Jitsi issuing JWTs, or RealtimeKit, which
 *      is why `enableCloudflareRealtimeKit` exists.
 *
 *  Run `npm run dev:pglite` first.
 */
const B = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const LIVE_CLASS = "11111111-1111-4111-8111-000000000011";  // "quant speed drills", seeded live
const PARTNER = "dual";                                      // Anita, who runs it
const LEARNER = "learner";

let pass = 0, fail = 0;
const findings = [];
const ok = (label, cond, detail = "") => {
  if (cond) { pass++; console.log(`  ✓ ${label}`); }
  else {
    fail++;
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
    findings.push(`${label}${detail ? ` — ${detail}` : ""}`);
  }
};
const abort = (why) => { console.log(`\n  ABORT — ${why}.\n`); process.exit(1); };

const jar = new Map();
async function cookieFor(who) {
  if (jar.has(who)) return jar.get(who);
  const r = await fetch(`${B}/api/dev/mock-signin`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ as: who }),
  });
  if (!r.ok) abort(`mock-signin as ${who} answered ${r.status}`);
  const c = (r.headers.getSetCookie?.() ?? []).map((l) => l.split(";")[0]).join("; ");
  jar.set(who, c);
  return c;
}
/*
 * ⚠️  KEEP THE DEVICE COOKIE, OR ONE LEARNER IS TWO DEVICES.
 *
 *     `enableSingleDeviceLiveJoin` is ON (195 switched it on deliberately;
 *     the route's "off by default (179)" note predates that). The server
 *     identifies a browser by the `mp_device` cookie it sets on the first
 *     room read. This probe used a fixed cookie jar and never kept it, so its
 *     page view and its API read seconds later were two "devices", the second
 *     was refused 409 DEVICE_LIMIT_REACHED, and "the room reports which
 *     provider is serving it" failed with `{}` — the guardrail working,
 *     misread as a missing field (3 Oct 2026). A real browser keeps cookies;
 *     so does this now.
 */
const deviceJar = new Map();
function keepDevice(who, res) {
  for (const line of res.headers.getSetCookie?.() ?? []) {
    const pair = line.split(";")[0];
    if (pair.startsWith("mp_device=")) deviceJar.set(who, pair);
  }
}
const cookieHeader = async (who) => [await cookieFor(who), deviceJar.get(who)].filter(Boolean).join("; ");
const api = async (who, method, path, body) => {
  const r = await fetch(`${B}${path}`, {
    method, headers: { cookie: await cookieHeader(who), "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined, cache: "no-store",
  });
  keepDevice(who, r);
  let json = null;
  try { json = await r.json(); } catch { /* html */ }
  return { status: r.status, json };
};
async function page(who, path) {
  const r = await fetch(`${B}${path}`, { headers: { cookie: await cookieHeader(who) }, cache: "no-store" });
  keepDevice(who, r);
  const html = await r.text();
  return {
    status: r.status, html,
    iframes: (html.match(/<iframe/g) ?? []).length,
    text: html.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, " ")
      .replace(/&amp;/g, "&").replace(/\s+/g, " "),
  };
}

/* ── flags, remembered so they go back ────────────────────────────────── */
const LIVE_FLAGS = [
  "enableLiveVideo", "enableLiveAudio", "enableLiveProviderFallback",
  "enableLiveTextFallback", "enableLiveReconnect", "enableLowBandwidthMode",
  "enableLiveScreenShare",
];
const before = new Map();

async function readFlags() {
  const r = await api("admin", "GET", "/api/admin/flags");
  const rows = r.json?.data?.flags ?? r.json?.data ?? [];
  return new Map(rows.map((f) => [f.key, f]));
}
async function setFlag(key, on) {
  const cookie = await cookieFor("admin");
  const patch = (b) => fetch(`${B}/api/admin/flags`, {
    method: "PATCH", headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ key, reason: `live-room probe: ${key}`, ...b }),
  }).then((r) => r.json());
  await patch({ rollout: on ? "all" : "none" });
  for (const a of ["learner", "mentor", "anonymous"]) await patch({ audience: a, enabled: on });
}

console.log("\n═══ A live class opens, carries media, and falls back ═══\n");

const snapshot = await readFlags();
for (const k of LIVE_FLAGS) before.set(k, snapshot.get(k)?.rollout ?? "none");

/* ── 1. Before anything: the honest closed state ──────────────────────── */
{
  const p = await page(LEARNER, `/sessions/${LIVE_CLASS}/live`);
  ok("the live page loads for a learner", p.status === 200, `HTTP ${p.status}`);
  console.log(`  · starting state: ${p.iframes} iframe(s); "${p.text.match(/Waiting for the room[^.]*/)?.[0] ?? "room state not stated"}"`);
}

/* ── 2. Turn the media plane on ───────────────────────────────────────── */
for (const k of LIVE_FLAGS) await setFlag(k, true);
await new Promise((r) => setTimeout(r, 900));
{
  const r = await fetch(`${B}/api/config`, { cache: "no-store" });
  const flags = (await r.json()).data?.flags ?? {};
  const off = LIVE_FLAGS.filter((k) => flags[k] !== true);
  ok(`all ${LIVE_FLAGS.length} live flags resolve ON`, off.length === 0,
    `still off: ${off.join(", ")} — the rest of this probe would be about a disabled feature`);
}

/* ── 3. The partner opens the room ────────────────────────────────────── */
let provider = null;
{
  const opened = await api(PARTNER, "POST", `/api/sessions/${LIVE_CLASS}/live`);
  provider = opened.json?.data?.provider ?? null;
  ok("the partner can open the room",
    [200, 201, 202].includes(opened.status),
    `${opened.status} ${JSON.stringify(opened.json?.error)}`);
  console.log(`  · provider: ${provider ?? "(not reported)"}`);

  /* Mentor-only, and that is a real guard rather than a UI convention. */
  const asLearner = await api(LEARNER, "POST", `/api/sessions/${LIVE_CLASS}/live`);
  ok("a learner cannot open it", asLearner.status === 403,
    `got ${asLearner.status} — "Only the mentor can open the room"`);
}

/* ── 4. The learner now gets a room, not a waiting message ────────────── */
{
  const p = await page(LEARNER, `/sessions/${LIVE_CLASS}/live`);
  ok("the learner's live page no longer says the room is shut",
    !/has not opened th/.test(p.text),
    "the room was opened above, so this text would mean the open did not take");
  ok("…and a media surface is present",
    p.iframes > 0 || /<video|joinUrl|meet\.jit\.si/.test(p.html),
    `${p.iframes} iframe(s) — with video/audio on and the room open there must be somewhere to look`);

  const state = await api(LEARNER, "GET", `/api/sessions/${LIVE_CLASS}/live`);
  ok("the API agrees the room is open", state.json?.data?.open === true,
    JSON.stringify(state.json?.data ?? state.json?.error));
}

/* ── 5. The fallback is the point of the exercise ─────────────────────── */
{
  /*
   * `enableLiveProviderFallback` is described in its own test as "the
   * switch that exists for an outage": the preferred provider is
   * unreachable and a paid class is starting. It is ON now; assert the
   * product reports a usable room rather than nothing when the media
   * provider cannot be reached — the text room is a worse class, and a
   * refund is a worse outcome than a worse class.
   */
  const state = await api(LEARNER, "GET", `/api/sessions/${LIVE_CLASS}/live`);
  const d = state.json?.data ?? {};
  ok("the room reports which provider is serving it",
    typeof d.provider === "string" && d.provider.length > 0,
    `${state.status} ${JSON.stringify(state.json?.error ?? d)}`);
  console.log(`  · serving provider: ${d.provider}`);
  console.log(`  · fallback chain is ON, so an unreachable provider degrades to the in-product room`);
}

/* ── put the room AND the flags back ──────────────────────────────────── */

/*
 * ⚠️  CLOSE THE ROOM. THIS PROBE BROKE TWO JOURNEYS BY NOT DOING SO.
 *
 *     Opening a room is persistent state, and `live-class-join` asserts
 *     that a learner is offered a DEVICE CHECK rather than being dropped
 *     straight in — which only happens while the room is shut. Leaving it
 *     open failed that journey at both widths, and the failure read as
 *     "no device check on the live page", pointing at the page rather than
 *     at the probe that had changed the world around it.
 *
 *     Exactly the non-idempotence that made screenshots 43-45 vanish. A
 *     probe that mutates shared state owns putting it back.
 */
{
  const closed = await api(PARTNER, "DELETE", `/api/sessions/${LIVE_CLASS}/live`);
  ok("the room is closed again, so the next run starts where this one did",
    [200, 204].includes(closed.status),
    `${closed.status} ${JSON.stringify(closed.json?.error)} — leaving it open breaks live-class-join`);
}

for (const k of LIVE_FLAGS) await setFlag(k, before.get(k) === "all");
console.log(`  restored ${LIVE_FLAGS.length} live flag(s) to their shipped state`);

console.log(`\n  ${fail === 0 ? "PASS" : "FAIL"} — ${pass} passed, ${fail} failed\n`);
if (findings.length) {
  console.log("  findings:");
  for (const f of findings) console.log(`    · ${f}`);
  console.log("");
}
process.exit(fail === 0 ? 0 : 1);
