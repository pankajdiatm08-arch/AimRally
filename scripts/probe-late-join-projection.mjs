#!/usr/bin/env node
/**
 * Two loose ends from phase 6d, asked correctly.
 *
 * ⚠️  A 200 IS NOT AN AUTHORISATION FAILURE WHEN THE PROJECTION DIFFERS.
 *
 *     Phase 6d reported "a learner reading the partner's queue — 200 ***
 *     ALLOWED ***". It was not allowed. `GET /api/sessions/:id/join-requests`
 *     returns `{requests}` to the class's partner and `{mine}` — the
 *     caller's own request and nothing else — to everybody else. Both are
 *     200, because both are legitimate answers to different people.
 *
 *     My check was `status >= 400 || ok === false`, which cannot see the
 *     difference. The property worth asserting is that a learner never
 *     receives the `requests` key, and never sees another learner's id.
 *     Same class of mistake as reading `id` where the payload says `noteId`:
 *     testing the envelope instead of the contents.
 *
 * And the per-chapter quote, against the class that actually has chapters —
 * phase 6d aimed at a session with none and reported "cannot quote".
 */
const BASE = process.argv[2] ?? process.env.PROBE_BASE ?? process.env.BASE_URL ?? "http://127.0.0.1:3100";

let bad = 0;
const check = (label, pass, detail) => {
  console.log(`  ${pass ? "PASS" : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!pass) bad++;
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
  return { status: res.status, ok: j?.ok, code: j?.error?.code, data: j?.data };
}
async function setFlag(key, on) {
  const cookie = await cookieFor("admin");
  await fetch(`${BASE}/api/admin/flags`, {
    method: "PATCH", headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify({ scope: "flag", key, enabled: on, reason: `late-join projection check: ${key}` }),
  });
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

const wasOn = {};
for (const f of ["enableLateJoinRequests", "enableChapterPurchase"]) {
  const cfg = await api("learner", "GET", "/api/config");
  wasOn[f] = cfg.data?.flags?.[f] === true;
  if (!wasOn[f]) { await setFlag(f, true); await waitForFlag(f, true); }
}

// Find the class that actually has chapters, rather than assuming one.
const all = (await api("dual", "GET", "/api/sessions?mine=1&limit=40")).data?.sessions ?? [];
let target = null, chapters = [];
for (const s of all) {
  const c = await api(null, "GET", `/api/sessions/${s.id}/chapters`);
  if ((c.data?.chapters ?? []).length) { target = s; chapters = c.data.chapters; break; }
}
console.log(`chaptered class: ${target ? `${target.title?.slice(0, 44)} (${chapters.length} chapters)` : "none found"}`);

console.log("\n=== the join-request projection ===");
await api("dual", "POST", `/api/sessions/${(target ?? all[0]).id}/join-window`, { mode: "manual" });
const sid = (target ?? all[0]).id;
await api("newbie", "POST", `/api/sessions/${sid}/join-requests`, {});

const asPartner = await api("dual", "GET", `/api/sessions/${sid}/join-requests`);
const asLearner = await api("learner", "GET", `/api/sessions/${sid}/join-requests`);
console.log(`  partner sees keys: ${Object.keys(asPartner.data ?? {}).join(", ")}`);
console.log(`  learner sees keys: ${Object.keys(asLearner.data ?? {}).join(", ")}`);

check("the partner gets the queue", Array.isArray(asPartner.data?.requests),
  `${(asPartner.data?.requests ?? []).length} request(s)`);
check("a learner never gets the queue", asLearner.data?.requests === undefined,
  `requests=${asLearner.data?.requests === undefined ? "absent" : "PRESENT"}`);
check("a learner sees only their own", "mine" in (asLearner.data ?? {}),
  `mine=${JSON.stringify(asLearner.data?.mine)}`);

const MEERA = "00000000-0000-0000-0000-000000000007";
const leak = JSON.stringify(asLearner.data ?? {}).includes(MEERA);
check("another learner's id does not leak into that view", !leak,
  leak ? "Meera's id is visible to Ravi" : "no other learner's id present");

console.log("\n=== the per-chapter quote ===");
if (!chapters.length) {
  console.log("  no chaptered class available — skipped, and saying so rather than passing");
} else {
  console.log(`  chapter shape: ${JSON.stringify(chapters[0]).slice(0, 160)}`);
  const ids = chapters.map((c) => c.id ?? c.chapterId).filter(Boolean);
  check("chapters carry ids", ids.length === chapters.length, `${ids.length}/${chapters.length}`);

  const one = await api("newbie", "POST", `/api/sessions/${sid}/chapters`, { chapterIds: ids.slice(0, 1) });
  const two = await api("newbie", "POST", `/api/sessions/${sid}/chapters`, { chapterIds: ids.slice(0, 2) });
  const amount = (r) => r.data?.amountPaise ?? r.data?.quote?.amountPaise ?? r.data?.request?.amountPaise;
  console.log(`  one chapter : ${one.status} ${JSON.stringify(one.data ?? {}).slice(0, 130)}`);
  console.log(`  two chapters: ${two.status} ${JSON.stringify(two.data ?? {}).slice(0, 130)}`);

  const p1 = amount(one), p2 = amount(two);
  if (typeof p1 === "number" && typeof p2 === "number") {
    check("two chapters cost more than one", p2 > p1, `₹${p1 / 100} → ₹${p2 / 100}`);
    check("integer paise, nothing divided", Number.isInteger(p1) && Number.isInteger(p2), `${p1}, ${p2}`);
    const spoofed = await api("newbie", "POST", `/api/sessions/${sid}/chapters`,
      { chapterIds: ids.slice(0, 1), amountPaise: 1, pricePaise: 1 });
    check("a price in the request body is ignored", amount(spoofed) === p1,
      `sent 1 paise, got ${amount(spoofed)} (computed ${p1})`);
  } else {
    console.log("  quote carries no amount field to compare — recording rather than asserting");
  }

  const none = await api("newbie", "POST", `/api/sessions/${sid}/chapters`, { chapterIds: [] });
  check("a quote for no chapters is refused", none.ok === false, `${none.status} ${none.code}`);
  const ghost = await api("newbie", "POST", `/api/sessions/${sid}/chapters`, { chapterIds: ["cccc0001-cccc-4ccc-8ccc-999999999999"] });
  check("a quote for an unknown chapter is refused", ghost.ok === false, `${ghost.status} ${ghost.code}`);
}

for (const [k, on] of Object.entries(wasOn)) if (!on) { await setFlag(k, false); await waitForFlag(k, false); }
console.log(`\n=== ${bad === 0 ? "all clear" : `${bad} FAILURES`} ===`);
