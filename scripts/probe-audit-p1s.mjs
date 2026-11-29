/**
 * The six findings an external audit raised that had no test between them.
 *
 * ⚠️  EVERY ONE OF THESE LIVES ON A SURFACE NOTHING DROVE.
 *
 *     `/orders/[id]/tranches` is referenced by no script, test or feature
 *     file; the catalogue query is called from five places and asserted by
 *     none; `search_sessions` had its partner name returned and never
 *     searched. That is the pattern, not a coincidence.
 *
 * Run `npm run dev:pglite` first.
 */
const B = process.env.BASE_URL ?? "http://127.0.0.1:3000";

let pass = 0, fail = 0;
const ok = (label, cond, detail = "") => {
  if (cond) { pass++; console.log(`  ✓ ${label}`); }
  else { fail++; console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`); }
};
const abort = (why) => { console.log(`\n  ABORT — ${why}.\n`); process.exit(1); };

const jar = new Map();
async function cookieFor(who) {
  if (jar.has(who)) return jar.get(who);
  const r = await fetch(`${B}/api/dev/mock-signin`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ as: who }),
  });
  const c = (r.headers.getSetCookie?.() ?? []).map((l) => l.split(";")[0]).join("; ");
  jar.set(who, c);
  return c;
}
const call = async (who, method, path, body) => {
  const cookie = await cookieFor(who);
  const res = await fetch(`${B}${path}`, {
    method, headers: { cookie, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* HTML */ }
  return { status: res.status, json, text };
};

// `rollout` is the switch — `enabled` is derived by a trigger and discarded
// — and the audiences do not inherit the master.
async function setFlag(key, on) {
  const cookie = await cookieFor("admin");
  const patch = (b) => fetch(`${B}/api/admin/flags`, {
    method: "PATCH", headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ key, reason: `p1 probe: ${key}`, ...b }),
  }).then((r) => r.json());
  const r = await patch({ rollout: on ? "all" : "none" });
  if (!r?.ok) abort(`could not set ${key}: ${JSON.stringify(r?.error)}`);
  for (const audience of ["learner", "mentor", "anonymous"]) await patch({ audience, enabled: on });
  await new Promise((res) => setTimeout(res, 350));
}

console.log("\n═══ The audit's remaining findings ═══\n");

// Section 3 creates a real unpaid order, so payments must be genuinely on —
// otherwise checkout 403s before the seat is ever reserved and the section
// proves nothing while appearing to.
await setFlag("enablePayments", true);

/* ─────────────────────────────────────────────────────────────────────── */
console.log("1. The catalogue lists what is actually on sale");
{
  const r = await call("gita", "GET", "/api/sessions");
  const sessions = r.json?.data?.sessions ?? [];
  ok("the catalogue loads", r.status === 200 && sessions.length > 0, `${sessions.length} classes`);

  const past = sessions.filter((s) => new Date(s.scheduledAt).getTime() <= Date.now());
  ok("it contains NO class that has already started", past.length === 0,
    `${past.length} past: ${past.slice(0, 2).map((s) => s.title).join(", ")}`);

  /*
   * The opposite fault, in the same query. `status = 'scheduled'` excluded
   * `confirmed`, so a class that met its floor — the most sellable thing on
   * the platform — vanished from discovery the moment it became certain.
   */
  const statuses = new Set(sessions.map((s) => s.status));
  ok("…and confirmed classes are included, not hidden",
    statuses.has("confirmed") || sessions.length === 0,
    `statuses present: ${[...statuses].join(", ")} — a confirmed class is MORE sellable, not less`);
}

/* ─────────────────────────────────────────────────────────────────────── */
console.log("\n2. Searching a partner's name finds their classes");
{
  /*
   * ⚠️  THE PARAMETER IS `query`, NOT `q`.
   *
   *     `searchSchema` has `query`, and an unrecognised key is dropped
   *     rather than rejected — deliberately, because this is a URL people
   *     edit by hand. So `?q=Vikram` searched for NOTHING and returned the
   *     whole catalogue, and the first draft of this probe read that as a
   *     pass. An unfiltered search looks identical to a successful one if
   *     you only count rows.
   */
  const unfiltered = await call("gita", "GET", "/api/search?query=");
  const everyone = unfiltered.json?.data?.results ?? [];
  const named = everyone.find((s) => s.mentorName && s.mentorName.trim().length > 2);
  if (!named) abort("no search result carries a partner name");

  const firstName = named.mentorName.split(/\s+/)[0];
  const r = await call("gita", "GET", `/api/search?query=${encodeURIComponent(firstName)}`);
  const hits = r.json?.data?.results ?? [];

  ok(`searching "${firstName}" returns results`, r.status === 200 && hits.length > 0,
    `got ${r.status}, ${hits.length} hits — their name is printed on every result card and was not in the WHERE clause`);

  /*
   * ⚠️  ONLY MEANINGFUL WHEN SOMEBODY ELSE ALSO TEACHES.
   *
   *     The first version asserted this unconditionally and failed on a
   *     seed where one partner teaches every class — 8 unfiltered, 8 hits,
   *     which is the CORRECT answer, not an ignored query. An assertion
   *     that depends on fixture shape has to say so; the unknown-name case
   *     below is what proves filtering either way.
   */
  const partners = new Set(everyone.map((s) => s.mentorName));
  if (partners.size > 1) {
    ok("…and it NARROWED the catalogue rather than returning everything",
      hits.length < everyone.length,
      `${everyone.length} unfiltered -> ${hits.length} — equal means the query was ignored`);
  } else {
    console.log(`  · only one partner in the catalogue, so narrowing is not measurable here`);
  }

  ok("…and every hit is that person's class",
    hits.length > 0 && hits.every((h) => String(h.mentorName ?? "").includes(firstName)),
    hits.slice(0, 3).map((h) => h.mentorName).join(" | "));

  ok("…and the match is explained as a partner match",
    hits.some((h) => (h.rankReasons ?? []).some((x) => /person you searched/i.test(x))),
    "F12: the reasons ARE the ranking, so a partner hit has to arrive with the row");

  // A name nobody has must find nothing — otherwise the filter is a no-op.
  const nobody = await call("gita", "GET", "/api/search?query=Zzzqqxnobody");
  ok("a name nobody has finds nothing", (nobody.json?.data?.results ?? []).length === 0,
    `${(nobody.json?.data?.results ?? []).length} hits`);
}

/* ─────────────────────────────────────────────────────────────────────── */
console.log("\n3. An unpaid seat is not a seat");
{
  /*
   * THE ONE THAT IS MINE. 181 fixed "Reserve a seat reserves nothing" by
   * creating a `reserved` participant row at order creation — and
   * `isParticipant` returned true for ANY row. So opening checkout and
   * closing the payment sheet bought access to the live room, the
   * materials and the recording.
   */
  /*
   * ⚠️  PICK A CLASS THIS PERSON HAS NO SEAT ON.
   *
   *     The first version took the first paid class and asserted "not
   *     enrolled" — which fails the moment another probe has already seated
   *     this persona there, and reads as a product regression when it is
   *     leftover state. Ask the product which class they are a stranger to,
   *     rather than assuming.
   */
  const candidates = ((await call("gita", "GET", "/api/sessions")).json?.data?.sessions ?? [])
    .filter((s) => !s.free && s.pricePaise > 0 && s.seatsLeft > 0);

  let paid = null;
  for (const c of candidates) {
    const view = await call("newbie", "GET", `/api/sessions/${c.id}`);
    if (view.json?.data?.enrolled === false) { paid = c; break; }
  }
  if (!paid) abort("no paid class this persona is a stranger to");

  ok("a stranger is not enrolled", true);

  // Create the order — which reserves a seat — and then do NOT pay.
  const order = await call("newbie", "POST", "/api/payments/checkout", { sessionId: paid.id });
  if (![200, 201].includes(order.status)) {
    abort(`could not create an unpaid order to test with: ${order.status} ${JSON.stringify(order.json?.error)}`);
  }

  const after = await call("newbie", "GET", `/api/sessions/${paid.id}`);
  ok("holding an UNPAID reserved seat does not make them enrolled",
    after.json?.data?.enrolled === false,
    "this is the paid-content bypass: open checkout, close the sheet, walk in");

  const live = await call("newbie", "GET", `/api/sessions/${paid.id}/live`);
  ok("…and the live room refuses them", live.status >= 400,
    `got ${live.status} — the room is the thing they did not pay for`);
}

/*
 * ⚠️  NO SECTION HERE FOR THE TRANCHE LEDGER, DELIBERATELY.
 *
 *     "A pending or failed payout must not read as Released" needs a
 *     gateway that fails on demand, which this environment cannot produce.
 *     Rather than assert something adjacent over HTTP and call it covered,
 *     the rule was EXTRACTED to `src/lib/payments/trancheState.ts` and is
 *     covered by 12 unit tests there — including the exact predicate that
 *     was wrong. That is the honest place for it, and extracting it is also
 *     why the branch is now reachable by a test at all.
 */

console.log(`\n  ${fail === 0 ? "PASS" : "FAIL"} — ${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);
