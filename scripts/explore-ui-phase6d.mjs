#!/usr/bin/env node
/**
 * ══════════════════════════════════════════════════════════════════════════
 *  PHASE 6d — LATE JOINING, WITH ITS FLAGS ACTUALLY ON
 * ══════════════════════════════════════════════════════════════════════════
 *  Phase 6c asked four late-join questions and got `FEATURE_DISABLED` to all
 *  of them, which answers none: `enableLateJoinRequests` and
 *  `enableChapterPurchase` were off. Fail-closed is worth knowing once; it is
 *  not worth counting four times as if it were an authorisation result.
 *
 *  ⚠️  SCREEN SHARING IS NOT RETESTED HERE, AND NOT BECAUSE IT PASSED.
 *      `screenShareAvailable` comes from `ticket.capabilities.screenShare`,
 *      and only the Cloudflare RealtimeKit branch of `live/index.ts` ever
 *      sets that. This environment's rooms are the in-product mock provider
 *      — the ticket's `identityBound: true` proves it, RealtimeKit sets that
 *      false — and the in-product room has no video to share a screen over.
 *      So false is the correct answer here, the flag is simply unreachable
 *      offline, and the grant logic already has real coverage in
 *      `live/provider.test.ts` (host true, learner true, webinar audience
 *      false, missing presets false). Nothing I can add from the outside
 *      would test more than that; claiming a bug would have been wrong.
 */
const BASE = process.argv[2] ?? "http://127.0.0.1:3100";

const findings = [];
const note = (level, area, detail) => {
  findings.push({ level, area, detail });
  console.log(`${{ ok: "  ok  ", warn: " WARN ", bad: " BAD  ", info: " info " }[level]} ${area} — ${detail}`);
};
async function cookieFor(as) {
  const r = await fetch(`${BASE}/api/dev/mock-signin`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ as }),
  });
  return (r.headers.getSetCookie?.() ?? []).join("; ");
}
async function api(as, method, path, body) {
  const cookie = as ? await cookieFor(as) : "";
  const res = await fetch(`${BASE}${path}`, {
    method, headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let j = null; try { j = await res.json(); } catch { /* */ }
  return { status: res.status, ok: j?.ok, code: j?.error?.code, message: j?.error?.message, data: j?.data };
}
function outcome(r) {
  if (r.status >= 500) return { level: "bad", word: `SERVER ERROR ${r.status} — unanswered` };
  if (r.code === "FEATURE_DISABLED") return { level: "warn", word: "refused BY THE FLAG — not an authz answer" };
  if (r.ok === false || [401, 403, 404, 405].includes(r.status)) return { level: "ok", word: `refused ${r.code ?? r.status}` };
  return { level: "bad", word: "*** ALLOWED ***" };
}
const expectRefused = (label, r) => { const v = outcome(r); note(v.level, label, `${r.status} ${v.word}`); };
async function setFlag(key, on) {
  const cookie = await cookieFor("admin");
  const res = await fetch(`${BASE}/api/admin/flags`, {
    method: "PATCH", headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify({ scope: "flag", key, enabled: on, reason: `phase 6d drive: exercising ${key}` }),
  });
  return res.ok;
}
async function waitForFlag(key, expected) {
  for (let i = 0; i < 30; i++) {
    const r = await fetch(`${BASE}/api/config`, { headers: { cookie: await cookieFor("learner") } });
    const b = await r.json().catch(() => ({}));
    if (b.data?.flags?.[key] === expected) return true;
    await new Promise((s) => setTimeout(s, 1200));
  }
  return false;
}
const was = {};
async function flagOn(key) {
  const cfg = await api("learner", "GET", "/api/config");
  was[key] = cfg.data?.flags?.[key] === true;
  if (was[key]) return true;
  return (await setFlag(key, true)) && (await waitForFlag(key, true));
}

const SESSION = "11111111-1111-4111-8111-000000000002"; // BPSC GS foundation — 4 chapters

const ready = [];
for (const f of ["enableLateJoinRequests", "enableChapterPurchase"]) {
  ready.push(`${f}=${(await flagOn(f)) ? "on" : "FAILED"}`);
}
note("info", "flags for this phase", ready.join(", "));

// ── The window ───────────────────────────────────────────────────────────
console.log("\n=== the late-join window ===");
expectRefused("a learner opening a window on somebody's class",
  await api("learner", "POST", `/api/sessions/${SESSION}/join-window`, { mode: "auto" }));
expectRefused("a different partner opening a window on it",
  await api("mentor3", "POST", `/api/sessions/${SESSION}/join-window`, { mode: "auto" }));
expectRefused("an anonymous window read", await api(null, "GET", `/api/sessions/${SESSION}/join-window`));

const opened = await api("dual", "POST", `/api/sessions/${SESSION}/join-window`, { mode: "auto" });
note(opened.ok === true ? "ok" : "bad", "the class's own partner opens a window",
  `${opened.status} ok=${opened.ok} ${opened.code ?? ""} ${JSON.stringify(opened.data?.window ?? {}).slice(0, 110)}`);

const readBack = await api("learner", "GET", `/api/sessions/${SESSION}/join-window`);
note(readBack.data?.window ? "ok" : "bad", "a learner can see the window before enrolling",
  JSON.stringify(readBack.data?.window ?? null).slice(0, 110));

// ── The price of the parts that have not run ─────────────────────────────
console.log("\n=== per-chapter pricing ===");
const chapters = await api(null, "GET", `/api/sessions/${SESSION}/chapters`);
const list = chapters.data?.chapters ?? [];
note(chapters.ok === true ? "ok" : "bad", "chapters read signed out",
  `${chapters.status} enabled=${chapters.data?.enabled} chapters=${list.length}`);
note("info", "chapter shape", JSON.stringify(list[0] ?? {}).slice(0, 150));

const ids = list.map((c) => c.id ?? c.chapterId).filter(Boolean);
if (!ids.length) {
  note("warn", "chapters", "no ids on the chapter rows — cannot quote");
} else {
  const one = await api("newbie", "POST", `/api/sessions/${SESSION}/chapters`, { chapterIds: ids.slice(0, 1) });
  const two = await api("newbie", "POST", `/api/sessions/${SESSION}/chapters`, { chapterIds: ids.slice(0, 2) });
  note(one.ok === true ? "ok" : "info", "a quote for one chapter",
    `${one.status} ${one.code ?? ""} ${JSON.stringify(one.data ?? {}).slice(0, 120)}`);
  note(two.ok === true ? "ok" : "info", "a quote for two",
    `${two.status} ${two.code ?? ""} ${JSON.stringify(two.data ?? {}).slice(0, 120)}`);

  const p1 = one.data?.amountPaise ?? one.data?.quote?.amountPaise;
  const p2 = two.data?.amountPaise ?? two.data?.quote?.amountPaise;
  if (typeof p1 === "number" && typeof p2 === "number") {
    note(p2 > p1 ? "ok" : "warn", "two chapters cost more than one", `₹${p1 / 100} → ₹${p2 / 100}`);
    note(Number.isInteger(p1) && Number.isInteger(p2) ? "ok" : "bad",
      "the price is integer paise, nothing divided", `${p1}, ${p2}`);
  }

  expectRefused("a quote for no chapters", await api("newbie", "POST", `/api/sessions/${SESSION}/chapters`, { chapterIds: [] }));
  expectRefused("a quote for 51 chapters",
    await api("newbie", "POST", `/api/sessions/${SESSION}/chapters`, { chapterIds: Array.from({ length: 51 }, () => ids[0]) }));
  expectRefused("a quote for a chapter that does not exist",
    await api("newbie", "POST", `/api/sessions/${SESSION}/chapters`, { chapterIds: ["cccc0001-cccc-4ccc-8ccc-999999999999"] }));
  expectRefused("an anonymous quote", await api(null, "POST", `/api/sessions/${SESSION}/chapters`, { chapterIds: ids.slice(0, 1) }));

  /**
   * The route's own warning: "THE AMOUNT IS COMPUTED HERE, FROM THE CHAPTER
   * ROWS." A body carrying a price must not be able to set one — and since
   * an unknown key is normally just ignored, the check is that the returned
   * amount is the computed one, not the one I sent.
   */
  const spoofed = await api("newbie", "POST", `/api/sessions/${SESSION}/chapters`,
    { chapterIds: ids.slice(0, 1), amountPaise: 1, pricePaise: 1, totalPaise: 1 });
  const spoofedAmount = spoofed.data?.amountPaise ?? spoofed.data?.quote?.amountPaise;
  note(spoofedAmount === p1 ? "ok" : "bad", "a price in the body is ignored",
    `sent 1 paise, got ${spoofedAmount} (the computed ${p1})`);
}

// ── Asking to join, and who decides ──────────────────────────────────────
console.log("\n=== asking to join late ===");
const asked = await api("newbie", "POST", `/api/sessions/${SESSION}/join-requests`,
  { message: "I missed the first part — may I join for the rest? (harbour cobalt)" });
note(asked.ok === true ? "ok" : "info", "a learner asks to join",
  `${asked.status} ok=${asked.ok} ${asked.code ?? ""} ${JSON.stringify(asked.data ?? {}).slice(0, 110)}`);

const requestId = asked.data?.requestId ?? asked.data?.request?.id ?? asked.data?.id ?? null;
const queue = await api("dual", "GET", `/api/sessions/${SESSION}/join-requests`);
note(queue.ok === true ? "ok" : "warn", "the partner sees the queue",
  `${queue.status} ${(queue.data?.requests ?? []).length} request(s)`);
expectRefused("a learner reading the partner's queue", await api("learner", "GET", `/api/sessions/${SESSION}/join-requests`));

if (requestId) {
  expectRefused("the asker approving their own request",
    await api("newbie", "POST", `/api/sessions/${SESSION}/join-requests/decide`, { requestId, decision: "approve" }));
  expectRefused("an unrelated learner deciding",
    await api("learner", "POST", `/api/sessions/${SESSION}/join-requests/decide`, { requestId, decision: "approve" }));
  expectRefused("a decision outside the enum",
    await api("dual", "POST", `/api/sessions/${SESSION}/join-requests/decide`, { requestId, decision: "maybe" }));
  const decided = await api("dual", "POST", `/api/sessions/${SESSION}/join-requests/decide`, { requestId, decision: "approve" });
  note(decided.ok === true ? "ok" : "info", "the partner approves",
    `${decided.status} ok=${decided.ok} ${decided.code ?? ""} ${(decided.message ?? "").slice(0, 60)}`);
  const twice = await api("dual", "POST", `/api/sessions/${SESSION}/join-requests/decide`, { requestId, decision: "reject" });
  note("info", "deciding the same request twice", `${twice.status} ${twice.code ?? "ok"}`);
} else {
  note("info", "decide", `no request id to decide on — keys: ${Object.keys(asked.data ?? {}).join(", ")}`);
}

for (const [k, on] of Object.entries(was)) if (!on) { await setFlag(k, false); await waitForFlag(k, false); }
note("info", "flags restored", Object.keys(was).join(", "));

const tally = findings.reduce((a, f) => ({ ...a, [f.level]: (a[f.level] ?? 0) + 1 }), {});
console.log(`\n=== phase 6d: bad=${tally.bad ?? 0} warn=${tally.warn ?? 0} ok=${tally.ok ?? 0} info=${tally.info ?? 0} ===`);
for (const f of findings.filter((f) => f.level === "bad" || f.level === "warn")) {
  console.log(`  ${f.level.toUpperCase()} ${f.area} — ${f.detail}`);
}
