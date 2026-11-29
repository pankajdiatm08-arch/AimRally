#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WHICH PAGES CHANGE WHEN RLS IS ENFORCED?
 * ═══════════════════════════════════════════════════════════════════════
 *  A drop log is not a bug list. Most of the 230 drops the walk recorded are
 *  RLS doing exactly its job — a learner not seeing another learner's rows —
 *  and the code never wanted those rows anyway. The filter was redundant.
 *
 *  The only drops that matter are the ones that CHANGE WHAT A PAGE SHOWS. So
 *  this fetches every surface twice, once with the simulation off and once
 *  with it strict, and reports the differences. A difference is a page that
 *  will render differently in production than it does in development, which
 *  is the entire bug class migration 162 belonged to.
 *
 *  ⚠️  RUN AGAINST TWO SERVERS, NOT ONE. `DB_RLS_SIM` is read from
 *      `process.env` at request time, so it cannot be flipped per request —
 *      and flipping it mid-run would silently compare a page against itself.
 *      Pass both base URLs.
 *
 *  Usage: node scripts/diff-rls-impact.mjs http://127.0.0.1:3000 http://127.0.0.1:3001
 *                                          (off)                 (strict)
 */
const OFF = process.argv[2] ?? process.env.BASE_URL ?? "http://127.0.0.1:3000";
const STRICT = process.argv[3] ?? "http://127.0.0.1:3001";

const SURFACES = [
  ["/orders", "learner"],
  ["/orders", "learner4"],
  ["/progress", "learner"],
  ["/discover", "learner"],
  ["/mentor", "dual"],
  ["/mentor/earnings", "dual"],
  ["/mentor/payouts", "dual"],
  ["/sessions/11111111-1111-4111-8111-000000000002", "learner"],
  ["/sessions/11111111-1111-4111-8111-000000000002/manage", "dual"],
  ["/cohorts", "college"],
  ["/cohorts/bbbb0037-bbbb-4bbb-8bbb-000000000001", "dual"],
  ["/cohorts/bbbb0037-bbbb-4bbb-8bbb-000000000002", "college"],
  ["/institutions/aaaa0037-aaaa-4aaa-8aaa-000000000002", "college"],
  ["/mentors/00000000-0000-0000-0000-000000000002", "learner"],
  ["/admin/verifications", "admin"],
  ["/admin/refunds", "admin"],
  ["/settings/notifications", "learner"],
];

const jars = new Map();
async function cookieFor(base, as) {
  const key = `${base}|${as}`;
  if (jars.has(key)) return jars.get(key);
  const r = await fetch(`${base}/api/dev/mock-signin`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ as }),
  });
  const c = (r.headers.getSetCookie?.() ?? []).join("; ");
  jars.set(key, c);
  return c;
}

/**
 * Strip what legitimately differs between two runs: ids, timestamps, nonces,
 * and Next's build-specific script chunks. Without this every page differs and
 * the report is noise — the third probe this session to need exactly this.
 */
function normalise(html) {
  return html
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "<uuid>")
    .replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z?/g, "<time>")
    .replace(/nonce="[^"]*"/g, "")
    .replace(/\/_next\/static\/[^"']+/g, "<chunk>")
    .replace(/self\.__next_f\.push\([\s\S]*?\)/g, "<flight>")
    .replace(/\s+/g, " ")
    .trim();
}

/** The visible words, so a report can say WHAT went missing. */
function words(html) {
  const text = html
    .replace(/<script[\s\S]*?<\/script>/g, " ")
    .replace(/<style[\s\S]*?<\/style>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z]+;/g, " ");
  return new Set(text.split(/\s+/).filter((w) => /^[A-Za-z][A-Za-z'-]{2,}$/.test(w)));
}

console.log(`\nRLS impact diff`);
console.log(`  off    ${OFF}`);
console.log(`  strict ${STRICT}\n`);

let changed = 0;
let broke = 0;

for (const [path, as] of SURFACES) {
  let a, b;
  try {
    const [ca, cb] = await Promise.all([cookieFor(OFF, as), cookieFor(STRICT, as)]);
    const [ra, rb] = await Promise.all([
      fetch(`${OFF}${path}`, { headers: { cookie: ca } }),
      fetch(`${STRICT}${path}`, { headers: { cookie: cb } }),
    ]);
    a = { status: ra.status, html: await ra.text() };
    b = { status: rb.status, html: await rb.text() };
  } catch (e) {
    console.log(`  ?? ${path} as ${as} — ${e.message}`);
    continue;
  }

  if (a.status !== b.status) {
    broke++;
    console.log(`  !! ${path.padEnd(52)} as ${as.padEnd(11)} ${a.status} -> ${b.status}`);
    continue;
  }
  if (b.status >= 500) {
    broke++;
    console.log(`  !! ${path.padEnd(52)} as ${as.padEnd(11)} crashes under RLS (${b.status})`);
    continue;
  }

  /**
   * ⚠️  JUDGE ON VISIBLE TEXT, NOT ON THE BYTES.
   *
   *     A first run reported all 17 surfaces as differing, and exactly one of
   *     them had lost any content. The other 16 differed in React's flight
   *     payload and per-instance markers that `normalise` does not fully
   *     strip — two separate dev servers never emit byte-identical HTML. A
   *     report where every row is flagged is a report nobody can act on, and
   *     it would have let me claim 17 findings when there was one.
   *
   *     Words that appear or disappear are what a user would notice, and they
   *     are what an RLS filter actually causes.
   */
  const lost = [...words(a.html)].filter((w) => !words(b.html).has(w));
  const gained = [...words(b.html)].filter((w) => !words(a.html).has(w));

  if (lost.length === 0 && gained.length === 0) {
    const bytes = normalise(a.html) === normalise(b.html) ? "identical" : "same visible text";
    console.log(`     ${path.padEnd(52)} as ${as.padEnd(11)} ${bytes}`);
    continue;
  }

  changed++;
  console.log(`  ** ${path.padEnd(52)} as ${as.padEnd(11)} CONTENT CHANGES`);
  if (lost.length) console.log(`       disappears: ${lost.slice(0, 12).join(", ")}${lost.length > 12 ? ` (+${lost.length - 12})` : ""}`);
  if (gained.length) console.log(`       appears:    ${gained.slice(0, 12).join(", ")}${gained.length > 12 ? ` (+${gained.length - 12})` : ""}`);
}

console.log(`\n${"=".repeat(72)}`);
console.log(`${SURFACES.length} surface(s) · ${changed} render differently · ${broke} break outright`);
console.log(
  changed === 0 && broke === 0
    ? "no surface changes when RLS is enforced, for the rules the model covers"
    : "each difference above is a page that behaves differently in production than in dev"
);
console.log(`${"=".repeat(72)}\n`);
