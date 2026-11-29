/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE HEADER MUST NOT CALL A PARTNER A LEARNER
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  WHY THIS EXISTS. Reported from a cross-device review and reproduced
 *      on real Postgres: signed in as any dual-role persona,
 *      `/mentor/demand` and `/mentor/verify` rendered correctly and the
 *      header chip read **Learner**. "What people want" — a partner's
 *      to-do list — under a badge saying they were a learner.
 *
 *      Access was never wrong. `requireRole(["mentor"])` validates against
 *      `role_memberships`, not the cookie, exactly as guards.ts intends.
 *      The chip reported the `active_role` COOKIE, which is a UI-mode
 *      preference and says nothing about the page you are on — and partner
 *      nav links are gated on `activeRole === "mentor"`, so this shows up
 *      on a DEEP LINK: a bookmark, the back button, or a notification about
 *      one of their own classes.
 *
 *  ⚠️  THE TWO NEGATIVES ARE THE POINT. Anyone can make a partner page say
 *      "Partner"; the risk is saying it where it is false.
 *
 *        · `/mentors/<id>` is a PUBLIC profile a learner reads while
 *          shopping. `startsWith("/mentor")` matches it, so a careless fix
 *          badges every shopper as a Partner — the same lie, reversed.
 *        · `mentor2` holds a PENDING mentor membership. Badging them
 *          Partner would invent a role, which is worse than mislabelling
 *          one.
 *
 *  ⚠️  RUN IT AFTER A COLD START. Establishing this cost real time: on a
 *      warm dev server `/mentor/verify` kept serving a CLIENT CHUNK
 *      compiled before the fix, so it reported the old label while
 *      `/mentor/demand` reported the new one. Identical code, two answers,
 *      and the difference was Turbopack's cache, not the product. `rm -rf
 *      .next` and restart before believing a negative result here.
 *
 *  Run `npm run dev:pglite` first.
 */
const B = process.env.BASE_URL ?? "http://127.0.0.1:3000";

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

/** The role word inside the switcher's badge, as rendered. */
async function chip(path, who) {
  const cookie = await cookieFor(who);
  const res = await fetch(`${B}${path}`, { headers: { cookie }, cache: "no-store" });
  const html = await res.text();
  const at = html.indexOf("data-role-switcher");
  if (at < 0) return { status: res.status, badge: null };
  // The badge is the first `<span class="inline-flex …">` inside the trigger.
  const after = html.slice(at, at + 1600);
  /*
   * ⚠️  TWO BADGES SINCE 8 OCT 2026: the phone shows the SHORT word
   *     ("Partner", below 640px) and the desktop the full term. The first
   *     match used to be the only badge; it is now the phone's. So `badge` is
   *     the FULL one (the defect this probe exists for is unchanged), and
   *     `short` is checked to be its last word — both must name the same area.
   */
  const badges = [...after.matchAll(/<span class="inline-flex[^"]*">([^<]+)</g)].map((m) => m[1].trim());
  const badge = (badges.length > 1 ? badges[1] : badges[0]) ?? null;
  const short = badges.length > 1 ? badges[0] : null;
  return { status: res.status, badge, short };
}

const PARTNER_AREA = ["/mentor/demand", "/mentor/verify", "/mentor/sessions/new"];
const SHARED = ["/discover", "/search", "/settings"];
const PUBLIC_PROFILE = "/mentors/00000000-0000-0000-0000-000000000002";

/** Dual-role personas: they hold learner AND an ACTIVE mentor membership. */
const DUAL = ["dual", "raj", "gita"];

console.log("\n═══ The header names the area you are in ═══\n");

for (const who of DUAL) {
  console.log(`${who} (learner + active partner):`);
  for (const path of PARTNER_AREA) {
    const c = await chip(path, who);
    if (c.status !== 200) { ok(`  ${path} loads`, false, `HTTP ${c.status}`); continue; }
    ok(`  ${path} → "Learning Partner"`, c.badge === "Learning Partner",
      `badge was ${JSON.stringify(c.badge)} — this was the reported defect`);
    ok(`  ${path} → phone badge "Partner"`, c.short === null || c.short === "Partner",
      `phone badge was ${JSON.stringify(c.short)} — the short word must name the same area`);
  }
  for (const path of SHARED) {
    const c = await chip(path, who);
    if (c.status !== 200) continue;
    ok(`  ${path} → "Learner" (shared product, their active mode)`,
      c.badge === "Learner",
      `badge was ${JSON.stringify(c.badge)}`);
  }
  /* The trap: a public profile is a SHOPPING surface, not a partner area. */
  {
    const c = await chip(PUBLIC_PROFILE, who);
    ok(`  ${PUBLIC_PROFILE} → "Learner" — a public profile is shopping`,
      c.badge === "Learner",
      `badge was ${JSON.stringify(c.badge)} — /mentors/<id> must not be read as the partner area`);
  }
  console.log("");
}

/* ── A role that is not ACTIVE is not a role ──────────────────────────── */
{
  console.log("mentor2 (mentor membership PENDING):");
  for (const path of PARTNER_AREA) {
    const c = await chip(path, "mentor2");
    if (c.status !== 200) continue;
    ok(`  ${path} → "Learner", not an invented Partner badge`,
      c.badge === "Learner",
      `badge was ${JSON.stringify(c.badge)} — a pending role must never be displayed as held`);
  }
  console.log("");
}

/* ── And somebody who simply is not a partner ─────────────────────────── */
{
  console.log("learner (no partner role at all):");
  const c = await chip("/mentor/demand", "learner");
  ok(`  a partner URL does not badge a learner as a Partner`,
    c.badge === null || c.badge === "Learner",
    `badge was ${JSON.stringify(c.badge)}`);
}

console.log(`\n  ${fail === 0 ? "PASS" : "FAIL"} — ${pass} passed, ${fail} failed\n`);
if (findings.length) {
  console.log("  findings:");
  for (const f of findings) console.log(`    · ${f}`);
  console.log("");
}
process.exit(fail === 0 ? 0 : 1);
