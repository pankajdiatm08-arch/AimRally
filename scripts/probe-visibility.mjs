#!/usr/bin/env node
/**
 * ══════════════════════════════════════════════════════════════════════════
 *  PRIVATE AND UNLISTED CLASSES, DRIVEN END TO END
 * ══════════════════════════════════════════════════════════════════════════
 *  The unit tests cover the rules. This covers the wiring: that making one
 *  real class unlisted actually removes it from every surface a stranger can
 *  reach, and — the part that matters most — from the sitemap.
 *
 *  ⚠️  THE SITEMAP IS THE LEAK THAT LASTS. A class briefly listed in
 *      discovery is seen by whoever was looking; a class in the sitemap is
 *      fetched by a crawler and can outlive the mistake in a search index
 *      long after it was made private. `robots.ts` deliberately does NOT
 *      disallow `/sessions/`, because an unlisted class must open from a
 *      shared link — so sitemap exclusion is the only defence there is.
 *
 *  ⚠️  RUN INSIDE A SNAPSHOT — it changes a demo class's visibility:
 *        node scripts/mock-snapshot.mjs save
 *        node scripts/probe-visibility.mjs
 *        node scripts/mock-snapshot.mjs restore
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
  let j = null; try { j = await res.json(); } catch { /* xml or html */ }
  return { status: res.status, ok: j?.ok, code: j?.error?.code, message: j?.error?.message, data: j?.data };
}
const text = async (path) => (await fetch(`${BASE}${path}`)).text();

// The demo partner's own upcoming classes.
const mine = (await api("dual", "GET", "/api/sessions?scope=mentor&limit=40")).data?.sessions ?? [];
const target = mine.find((s) => s.status === "scheduled" || s.status === "confirmed");
if (!target) { console.log("no upcoming class for the demo partner — nothing to drive"); process.exit(1); }
console.log(`class under test: ${target.title.slice(0, 46)} (${target.visibility})`);

const inCatalogue = async () =>
  ((await api("newbie", "GET", "/api/sessions?limit=60")).data?.sessions ?? []).some((s) => s.id === target.id);
const inSearch = async () =>
  ((await api("newbie", "GET", `/api/search?q=${encodeURIComponent(target.title.split(" ")[0])}`)).data?.results ?? [])
    .some((r) => r.entityId === target.id || r.id === target.id);
const inSitemap = async () => (await text("/sitemap.xml")).includes(target.id);

console.log("\n=== while it is public ===");
check("listed in the catalogue", await inCatalogue());
check("present in the sitemap", await inSitemap());

console.log("\n=== who may change it ===");
for (const who of ["learner", "mentor3", null]) {
  const r = await api(who, "POST", `/api/sessions/${target.id}/visibility`, { visibility: "roster" });
  check(`${who ?? "anonymous"} cannot change somebody else's class`, r.ok === false, `${r.status} ${r.code}`);
}
for (const bogus of ["private", "secret", "PUBLIC", ""]) {
  const r = await api("dual", "POST", `/api/sessions/${target.id}/visibility`, { visibility: bogus });
  check(`refuses "${bogus}"`, r.ok === false, `${r.status} ${r.code}`);
}

console.log("\n=== the partner makes it unlisted ===");
const set = await api("dual", "POST", `/api/sessions/${target.id}/visibility`, { visibility: "unlisted" });
check("the partner's own change is accepted", set.ok === true, `${set.status} ${set.code ?? ""} ${(set.message ?? "").slice(0, 60)}`);

check("gone from the catalogue", (await inCatalogue()) === false);
check("gone from search", (await inSearch()) === false);
check("GONE FROM THE SITEMAP", (await inSitemap()) === false);

// And the whole point of `unlisted`: the link still works.
const byLink = await fetch(`${BASE}/sessions/${target.id}`, { headers: { cookie: await cookieFor("newbie") } });
check("but the link still opens for anyone who has it", byLink.status === 200,
  `${byLink.status} — that is what unlisted MEANS, and why the copy never calls it private`);

console.log("\n=== an admin restricts it further, with a reason ===");
const short = await api("admin", "POST", "/api/admin/visibility",
  { entityType: "session", entityId: target.id, visibility: "roster", reason: "spam" });
check("a reason under ten characters is refused", short.ok === false, `${short.status} ${short.code}`);

const notAdmin = await api("dual", "POST", "/api/admin/visibility",
  { entityType: "session", entityId: target.id, visibility: "roster", reason: "The partner trying the admin route" });
check("the partner cannot use the admin route", notAdmin.ok === false, `${notAdmin.status} ${notAdmin.code}`);

const adminSet = await api("admin", "POST", "/api/admin/visibility",
  { entityType: "session", entityId: target.id, visibility: "roster", reason: "Partner asked for their batch to be private" });
check("an admin can set it", adminSet.ok === true, `${adminSet.status} ${adminSet.code ?? ""}`);

const strangerPage = await fetch(`${BASE}/sessions/${target.id}`, { headers: { cookie: await cookieFor("newbie") } });
console.log(`  a stranger opening a roster-only class: HTTP ${strangerPage.status}`);
console.log("  note: the mock cannot enforce this — RLS is what refuses the read, and the mock has none.");
console.log("        The boundary is in migration 148's policy and stays unverified until a real database runs it.");

console.log("\n=== restoring it to public ===");
const back = await api("admin", "POST", "/api/admin/visibility",
  { entityType: "session", entityId: target.id, visibility: "public", reason: "Restoring after the visibility drive" });
check("restored", back.ok === true, `${back.status}`);
check("back in the catalogue", await inCatalogue());
check("back in the sitemap", await inSitemap());

console.log(`\n=== ${bad === 0 ? "all clear" : `${bad} FAILURES`} ===`);
