#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WALK THE PRODUCT WITH RLS SIMULATED AND SEE WHAT DROPS
 * ═══════════════════════════════════════════════════════════════════════
 *  Run the dev server with `DB_RLS_SIM=warn` (or `strict`), then this. Every
 *  page and endpoint below is fetched as each persona who plausibly reaches
 *  it, and the server logs one `[rls-sim]` line per policy drop.
 *
 *  ⚠️  `warn` FIRST, NOT `strict`. In warn mode the data still comes back and
 *      the log tells you what Postgres would have removed — so a page renders
 *      and you can read the whole list. In strict mode the first drop
 *      cascades into empty screens and you learn about one problem at a time.
 *
 *  ⚠️  A CLEAN RUN PROVES LESS THAN IT LOOKS. 198 of 346 rule instances use
 *      joins or correlated subqueries the model cannot evaluate, and those
 *      are allowed through. Silence here means nothing tripped the 148 rules
 *      that ARE modelled. It is not a certificate.
 *
 *  ⚠️  IT ALSO CANNOT SEE PAST A SECURITY-DEFINER RPC, and that is correct
 *      rather than a gap: those genuinely bypass RLS in Postgres too. The
 *      surfaces worth watching are the ones that read a TABLE directly.
 */
const BASE = process.argv[2] ?? process.env.BASE_URL ?? "http://127.0.0.1:3000";

const PERSONAS = ["learner", "dual", "admin", "college", "coordinator", "learner4", "mentor4"];

/**
 * The routes that read a table directly, chosen from the `.from("…")` census
 * rather than from a guess about which pages matter. Money and identity
 * first — those are where a silent drop costs the most.
 */
const SURFACES = [
  ["/orders", ["learner", "learner4", "dual"]],
  ["/credit", ["learner"]],
  ["/discover", ["learner", "dual", "college"]],
  ["/progress", ["learner", "learner4"]],
  ["/mentor", ["dual", "mentor4"]],
  ["/mentor/earnings", ["dual"]],
  ["/mentor/payouts", ["dual"]],
  ["/mentor/sessions", ["dual"]],
  ["/cohorts", ["college", "coordinator", "learner4", "dual"]],
  ["/institutions", ["college", "coordinator", "dual"]],
  ["/settings/notifications", ["learner", "dual"]],
  ["/admin/flags", ["admin"]],
  ["/admin/verifications", ["admin"]],
  ["/admin/refunds", ["admin"]],
  ["/admin/refund-authority", ["admin"]],
  ["/api/config", PERSONAS],
  ["/api/notifications", ["learner", "dual", "admin"]],
];

const cookies = new Map();
async function cookieFor(as) {
  if (cookies.has(as)) return cookies.get(as);
  const r = await fetch(`${BASE}/api/dev/mock-signin`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ as }),
  });
  const c = (r.headers.getSetCookie?.() ?? []).join("; ");
  cookies.set(as, c);
  return c;
}

console.log(`\nRLS simulation walk - ${BASE}`);
console.log("watch the dev server log for [rls-sim] lines\n");

let requests = 0;
let broke = 0;

for (const [path, who] of SURFACES) {
  const results = [];
  for (const as of who) {
    const cookie = await cookieFor(as);
    try {
      const res = await fetch(`${BASE}${path}`, { headers: { cookie } });
      requests++;
      /**
       * ⚠️  A 500 IS THE FINDING, NOT AN OBSTACLE. A page that crashes when a
       *     query returns zero rows is a page that would crash in production
       *     the first time RLS filtered something — which is a worse outcome
       *     than an empty state, because the user gets nothing and no
       *     explanation. Recorded separately from the drop log.
       */
      if (res.status >= 500) broke++;
      results.push(`${as}:${res.status}`);
    } catch (e) {
      broke++;
      results.push(`${as}:threw`);
    }
  }
  const bad = results.some((r) => /5\d\d|threw/.test(r));
  console.log(`  ${bad ? "!!" : "  "} ${path.padEnd(30)} ${results.join(" ")}`);
}

console.log(`\n${requests} request(s), ${broke} that failed outright`);
console.log(
  broke === 0
    ? "nothing crashed - now read the [rls-sim] lines in the server log for what would have been filtered"
    : "the failures above are pages that cannot survive a query returning zero rows"
);
console.log("");
