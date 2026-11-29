/**
 * ═══════════════════════════════════════════════════════════════════════
 *  LIVE VERIFICATION — MIGRATION 115, PROFILE LINKS (MENTOR + LEARNER)
 * ═══════════════════════════════════════════════════════════════════════
 *  Unlike scripts/verify-v*.mjs, which scan source text, this DRIVES THE
 *  RUNNING APP over HTTP. That difference is the point: 115 shipped with a
 *  green typecheck and a green unit run, and three defects were still live —
 *
 *    · the new `enableMentorProfileLinks` flag was seeded
 *      `learner_enabled=false`, so a dual-role human (learner AND verified
 *      mentor) got FEATURE_DISABLED from their own links route, because
 *      flags resolve against the ACTIVE role and `active_role` defaults to
 *      the first membership held;
 *    · `learnerProfileLinkKindSchema` never gained kaggle/youtube/
 *      researchgate, so all three were 422 at the Zod boundary even though
 *      SQL, the mock and the UI picker all had them;
 *    · the LINK_LIMIT_REACHED message still said "4" after the cap became 8.
 *
 *  None of those are visible to a unit test that calls the RPC directly.
 *
 *  Usage:  npm run dev            (mock driver, in another terminal)
 *          node scripts/verify-115-profile-links.mjs
 *          BASE=http://localhost:3011 node scripts/verify-115-profile-links.mjs
 *
 *  It cleans up after itself, deleting ONLY the links it created — Anita
 *  (`dual`) holds two seeded links other fixtures depend on.
 * ═══════════════════════════════════════════════════════════════════════
 */
const BASE = process.env.BASE ?? "http://localhost:3000";

let pass = 0;
const failures = [];

function check(name, ok, detail) {
  if (ok) { pass++; console.log(`  ok   ${name}`); }
  else { failures.push(name); console.log(`  FAIL ${name} — ${detail ?? ""}`); }
}

/**
 * Next's dev server occasionally answers a valid API path with its HTML
 * 404 page while it recompiles the route tree. Parsing that as JSON used to
 * kill the run with a `Unexpected token '<'` stack trace 200 lines long, so
 * one retry, then a readable failure.
 */
async function json(label, doFetch) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const r = await doFetch();
    const text = await r.text();
    if (!text.startsWith("<")) return { status: r.status, body: JSON.parse(text) };
    if (attempt === 1) console.log(`  ..   ${label} got an HTML page (${r.status}) — dev server recompiling, retrying`);
    else {
      console.error(`\n${label}: the dev server returned an HTML ${r.status} twice. Is it still up on ${BASE}?`);
      process.exit(1);
    }
  }
}

async function signin(as) {
  const r = await fetch(`${BASE}/api/dev/mock-signin`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ as }),
  });
  if (!r.ok) {
    console.error(`Could not sign in as "${as}" (${r.status}). Is npm run dev up on ${BASE} with DB_DRIVER=mock?`);
    process.exit(1);
  }
  const j = await r.json();
  return {
    cookie: (r.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; "),
    activeRole: j.data?.activeRole,
  };
}

const mentorApi = (cookie) => ({
  list: () => json("GET /api/mentor/links", () =>
    fetch(`${BASE}/api/mentor/links`, { headers: { cookie } })),
  add: (url) => json(`POST /api/mentor/links ${url}`, () =>
    fetch(`${BASE}/api/mentor/links`, {
      method: "POST", headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({ url }),
    })),
  patch: (id, url) => json(`PATCH /api/mentor/links/${id}`, () =>
    fetch(`${BASE}/api/mentor/links/${id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({ url }),
    })),
  del: async (id) =>
    (await fetch(`${BASE}/api/mentor/links/${id}`, { method: "DELETE", headers: { cookie } })).status,
});

// ── 1. A dual-role verified mentor. The flag must not depend on which of
//    their two roles happens to be active.
console.log("\n[1] a dual-role mentor (learner + mentor) can add a link in either role");
const dual = await signin("dual");
const asDual = mentorApi(dual.cookie);
const dualCreated = [];

const DUAL_URLS = [
  ["no active_role cookie", dual.cookie, "https://www.kaggle.com/anita-sharma"],
  ["active_role=learner", `${dual.cookie}; active_role=learner`, "https://credly.com/users/anita"],
  ["active_role=mentor", `${dual.cookie}; active_role=mentor`, "https://researchgate.net/profile/Anita-Sharma"],
];

// Anita DOES hold seeded links (an approved LinkedIn, a pending YouTube) that
// other fixtures depend on, so clear only this script's own three URLs —
// otherwise an interrupted run leaves CONFLICT behind on the next one.
const mine = new Set(DUAL_URLS.map(([, , url]) => url));
for (const l of (await asDual.list()).body?.data?.links ?? []) {
  if (mine.has(l.url)) await asDual.del(l.id);
}

for (const [label, cookie, url] of DUAL_URLS) {
  const r = await mentorApi(cookie).add(url);
  check(`201 with ${label}`, r.status === 201, `${r.status} ${r.body?.error?.code}`);
  if (r.body?.data?.link?.id) dualCreated.push(r.body.data.link.id);
}

// ── 2. The platforms 115 added, and the generic second tier.
console.log("\n[2] the new platforms and the website tier, through the route");
const mentor = await signin("mentor3");
const m = mentorApi(mentor.cookie);
const created = [];

// Sanjay (`mentor3`) holds no seeded links, so anything here is leftover
// from an interrupted run — clear it, or the cap check below starts full.
// Anita's two seeded links are deliberately left alone.
for (const l of (await m.list()).body?.data?.links ?? []) await m.del(l.id);

for (const [url, platform] of [
  ["https://www.researchgate.net/profile/Sanjay-Verma", "researchgate"],
  ["https://sanjay-verma.dev/thesis.pdf", "website"],
  ["https://kaggle.com/datasets/sanjay/bpsc-pyq", "kaggle"],
]) {
  const r = await m.add(url);
  const link = r.body?.data?.link;
  check(`${url} → ${platform}, pending_review`,
    r.status === 201 && link?.platform === platform && link?.status === "pending_review",
    `${r.status} ${link?.platform}/${link?.status} ${r.body?.error?.code}`);
  if (link?.id) created.push(link.id);
}

// ── 3. Each refusal keeps its OWN code. A mentor told "invalid URL" tries
//    another shortener; one told why does not.
console.log("\n[3] every refusal keeps its specific code");
for (const [url, code] of [
  ["https://bit.ly/my-cv", "SHORTENER_NOT_ALLOWED"],
  ["https://lnkd.in/abc", "SHORTENER_NOT_ALLOWED"],
  ["https://wa.me/919900000000", "OFFPLATFORM_CONTACT_NOT_ALLOWED"],
  ["https://razorpay.com/pay/sanjay", "OFFPLATFORM_CONTACT_NOT_ALLOWED"],
  ["https://pay.sanjay-verma.dev/fees", "OFFPLATFORM_CONTACT_NOT_ALLOWED"],
  ["https://notlinkedin.com/in/sanjay", "PLATFORM_NOT_ALLOWED"],
  ["https://credly.com/organizations/x/badges", "INVALID_PROFILE_PATH"],
  ["http://sanjay-verma.dev", "INSECURE_URL"],
]) {
  const r = await m.add(url);
  check(`${url} → ${code}`, r.status === 422 && r.body?.error?.code === code,
    `${r.status} ${r.body?.error?.code}`);
}

// ── 4. Approve-then-repoint is the whole attack, so an edit re-enters review.
console.log("\n[4] editing a link re-enters review, and is re-validated");
if (created[0]) {
  const ok = await m.patch(created[0], "https://www.researchgate.net/profile/Sanjay-K-Verma");
  check("PATCH → pending_review", ok.status === 200 && ok.body?.data?.link?.status === "pending_review",
    `${ok.status} ${ok.body?.error?.code ?? ok.body?.data?.link?.status}`);
  const bad = await m.patch(created[0], "https://bit.ly/repointed");
  check("PATCH refuses a shortener too",
    bad.status === 422 && bad.body?.error?.code === "SHORTENER_NOT_ALLOWED",
    `${bad.status} ${bad.body?.error?.code}`);
}

// ── 5. The cap, and the message that has to quote it.
console.log("\n[5] the eight-link cap, and a message that says 8");
for (const url of [
  "https://www.linkedin.com/in/sanjay-verma", "https://github.com/sanjayverma",
  "https://x.com/sanjayv", "https://youtube.com/@sanjayverma",
  "https://sanjay-notes.example.com/",
]) {
  const r = await m.add(url);
  if (r.status === 201) created.push(r.body.data.link.id);
}
const held = ((await m.list()).body?.data?.links ?? []).filter((l) => l.status !== "rejected").length;
const over = await m.add("https://www.credly.com/badges/one-too-many");
check(`the ninth link is refused (holding ${held})`,
  over.status === 409 && over.body?.error?.code === "LINK_LIMIT_REACHED",
  `${over.status} ${over.body?.error?.code}`);
check("the refusal message quotes 8, not the old cap of 4",
  (over.body?.error?.message ?? "").includes("8"), over.body?.error?.message);

// ── 6/7. Who may hold links at all.
console.log("\n[6] an unverified mentor holds no links; a learner-only account is refused");
const unverified = await mentorApi((await signin("mentor2")).cookie).add("https://github.com/vikram");
check("unverified mentor → VERIFICATION_REQUIRED",
  unverified.body?.error?.code === "VERIFICATION_REQUIRED",
  `${unverified.status} ${unverified.body?.error?.code}`);

const learnerOnly = await mentorApi((await signin("learner")).cookie).add("https://github.com/ravi");
check("learner-only account refused, and NOT by the flag",
  learnerOnly.status !== 201 && learnerOnly.body?.error?.code !== "FEATURE_DISABLED",
  `${learnerOnly.status} ${learnerOnly.body?.error?.code}`);

// ── 8. The learner half: the three new kinds, and the gap 115 closed.
console.log("\n[7] the learner half — new kinds, and the shortener/payment gap 115 closed");
const learner = await signin("learner");
const learnerCreated = [];
const saveLearnerLink = (payload) => json("POST /api/credentials/links", () =>
  fetch(`${BASE}/api/credentials/links`, {
    method: "POST", headers: { "Content-Type": "application/json", cookie: learner.cookie },
    body: JSON.stringify(payload),
  }));

for (const kind of ["kaggle", "youtube", "researchgate"]) {
  const r = await saveLearnerLink({
    kind, label: `My ${kind}`, url: `https://www.${kind}.com/ravi-kumar`, publicEnabled: false,
  });
  check(`kind "${kind}" reaches the service`, r.status === 200 || r.status === 201,
    `${r.status} ${r.body?.error?.code}: ${r.body?.error?.message}`);
  if (r.body?.data?.id) learnerCreated.push(r.body.data.id);
}

for (const url of [
  "https://bit.ly/my-cv", "https://wa.me/919900000000",
  "https://razorpay.com/pay/ravi", "https://pay.ravi-kumar.dev/fees",
]) {
  const r = await saveLearnerLink({ kind: "other", label: "Test link", url, publicEnabled: false });
  check(`learner link refused: ${url}`, r.status >= 400, `${r.status} accepted`);
  if (r.body?.data?.id) learnerCreated.push(r.body.data.id);
}

const arbitrary = await saveLearnerLink({
  kind: "portfolio", label: "My portfolio", url: "https://ravi-kumar.dev/thesis.pdf", publicEnabled: false,
});
check("a genuinely arbitrary personal site is still accepted — no over-blocking",
  arbitrary.status === 200 || arbitrary.status === 201,
  `${arbitrary.status} ${arbitrary.body?.error?.message}`);
if (arbitrary.body?.data?.id) learnerCreated.push(arbitrary.body.data.id);

// ── 8. The flag has to GATE, not merely exist. 115's whole justification
//    for adding it is that an operator can switch the feature off without a
//    deploy, and nothing repeatable proved the off path — only that the
//    feature works while on, which was true before the flag existed.
//
//    The restore is in a `finally`: a run that dies here must not leave the
//    feature switched off behind it.
console.log("\n[8] the flag an operator can now switch — off, then back on");
const admin = await signin("admin");
const setFlag = (enabled) => json(`PATCH /api/admin/flags ${enabled}`, () =>
  fetch(`${BASE}/api/admin/flags`, {
    method: "PATCH", headers: { "Content-Type": "application/json", cookie: admin.cookie },
    body: JSON.stringify({
      scope: "flag", key: "enableMentorProfileLinks", enabled,
      reason: enabled
        ? "verify-115: restore the shipped default"
        : "verify-115: confirm the gate closes",
    }),
  }));

try {
  const off = await setFlag(false);
  check("a platform admin can switch it off", off.status === 200,
    `${off.status} ${off.body?.error?.code}`);

  // Anita, not Sanjay: section [5] deliberately filled Sanjay to the cap, and
  // a refusal that could be either the flag or the cap proves neither.
  const blockedAdd = await asDual.add("https://www.credly.com/users/anita-while-off");
  check("POST refused FEATURE_DISABLED while off",
    blockedAdd.status === 403 && blockedAdd.body?.error?.code === "FEATURE_DISABLED",
    `${blockedAdd.status} ${blockedAdd.body?.error?.code}`);
  if (blockedAdd.body?.data?.link?.id) dualCreated.push(blockedAdd.body.data.link.id);

  const blockedPatch = await asDual.patch(dualCreated[0], "https://credly.com/users/anita-repointed");
  check("PATCH refused FEATURE_DISABLED while off — an approved link cannot be repointed either",
    blockedPatch.status === 403 && blockedPatch.body?.error?.code === "FEATURE_DISABLED",
    `${blockedPatch.status} ${blockedPatch.body?.error?.code}`);

  // Reading stays open deliberately: switching a feature off must not trap a
  // mentor with links they can no longer see or remove.
  const stillReadable = await asDual.list();
  check("GET still works while off — you can still see and remove what is live",
    stillReadable.status === 200, `${stillReadable.status}`);
} finally {
  const on = await setFlag(true);
  check("switched back on, as shipped", on.status === 200, `${on.status} ${on.body?.error?.code}`);
}

const afterOn = await asDual.add("https://www.credly.com/users/anita-after-on");
check("accepted again once on", afterOn.status === 201,
  `${afterOn.status} ${afterOn.body?.error?.code}`);
if (afterOn.body?.data?.link?.id) dualCreated.push(afterOn.body.data.link.id);

// ── Cleanup: only what this run created.
console.log("\n[cleanup] removing only the links this run created");
let removed = 0;
for (const id of created) if (await m.del(id) === 200) removed++;
for (const id of dualCreated) if (await asDual.del(id) === 200) removed++;
for (const id of learnerCreated) {
  const r = await fetch(`${BASE}/api/credentials/links/${id}`, {
    method: "DELETE", headers: { cookie: learner.cookie },
  });
  if (r.ok) removed++;
}
const expected = created.length + dualCreated.length + learnerCreated.length;
check(`removed all ${expected} created link(s)`, removed === expected, `removed ${removed}`);

console.log(`\n${pass}/${pass + failures.length} live contracts passed.`);
if (failures.length) { failures.forEach((f) => console.log(`  ✗ ${f}`)); process.exit(1); }
