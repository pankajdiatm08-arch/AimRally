/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE RICH SURFACES STAY RICH, AND THE RESTRAINED ONES STAY RESTRAINED
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  WHY THIS EXISTS. An external review asked for more "visual
 *      liveness" on seven named surfaces, with an explicit constraint: **do
 *      not redesign the palette**, and keep finance, admin and trust
 *      restrained.
 *
 *      Measuring first turned the brief into something much smaller than it
 *      sounded. Four of the seven — Landing, Search, Discover and the
 *      partner profile — already carried `domain-art` and `data-domain`,
 *      24 to 60 occurrences each. **Pool, Demand Feed and the class page
 *      carried zero.** The gap was not "needs a richer design"; it was
 *      "three surfaces never adopted the system the other four use".
 *
 *      So nothing new was invented: the class and pool pages got the same
 *      `DomainArtwork` band Discover's cards use, and the demand feed's
 *      pool rows got `card-interactive`, which is what the product already
 *      uses for a clickable card. No token changed. No hue changed.
 *
 *  ⚠️  IT ASSERTS BOTH DIRECTIONS, WHICH IS THE ONLY WAY A "KEEP IT
 *      RESTRAINED" CONSTRAINT CAN BE ENFORCED. A check that only demands
 *      richness will happily pass a product that has sprayed gradients over
 *      the refund console. Earnings, admin refunds and the trust centre
 *      must therefore keep ZERO of these primitives — that is a
 *      requirement, not an omission.
 *
 *  ⚠️  THE HOVER AFFORDANCE IS PART OF THE MEANING. `card-interactive`
 *      lifts and changes border on hover, so it belongs on rows that are
 *      links (the demand feed) and NOT on the class or pool hero bands,
 *      which are not clickable. A band that lifts under the cursor and does
 *      nothing is a worse lie than a flat one.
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
  if (!who) return "";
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

async function htmlOf(path, who) {
  const cookie = await cookieFor(who);
  const r = await fetch(`${B}${path}`, { headers: cookie ? { cookie } : {}, cache: "no-store" });
  return { status: r.status, html: await r.text() };
}

const count = (html, re) => (html.match(re) ?? []).length;
const DOMAIN_HUED = /data-domain="/g;
/*
 * `domain-rule` added 8 Oct 2026: the design-system brief removed the
 * pastel band (`domain-art`) from the class and pool detail pages, which now
 * carry their track as the thin rule on a header card. The rule still fails
 * a money/staff/trust page here — the RESTRAINED list must have none of it.
 */
const RICH = /class="[^"]*(?:card-interactive|domain-art|domain-rule)/g;

/** The seven surfaces the review named. */
const LIVELY = [
  ["Landing",         "/",                                               null],
  ["Search",          "/search?q=bpsc",                                  "learner"],
  ["Discover",        "/discover",                                       "learner"],
  ["Pool",            "/campaigns/22222222-2222-4222-8222-000000000002",  "learner"],
  ["Demand Feed",     "/mentor/demand",                                  "dual"],
  ["Class detail",    "/sessions/11111111-1111-4111-8111-000000000009",   "learner"],
  ["Partner profile", "/mentors/00000000-0000-0000-0000-000000000002",    "learner"],
];

/** Money, staff and trust. Deliberately plain, and it must stay that way. */
const RESTRAINED = [
  ["Partner earnings", "/mentor/earnings",   "dual"],
  ["Admin refunds",    "/admin/refunds",     "admin"],
  ["Admin flags",      "/admin/flags",       "admin"],
  ["Trust centre",     "/trust",             "learner"],
  ["Checkout",         "/sessions/11111111-1111-4111-8111-000000000009/checkout", "learner"],
];

console.log("\n═══ Visual liveness, with the palette frozen ═══\n");

console.log("the seven named surfaces carry the domain system:");
for (const [label, path, who] of LIVELY) {
  const { status, html } = await htmlOf(path, who);
  if (status !== 200) { ok(`  ${label} loads`, false, `HTTP ${status}`); continue; }
  const rich = count(html, RICH);
  const hued = count(html, DOMAIN_HUED);
  ok(`  ${label.padEnd(16)} rich=${String(rich).padStart(2)} hued=${String(hued).padStart(2)}`,
    rich > 0 && hued > 0,
    "this surface has none of the treatment the others carry");
}

console.log("\nmoney, staff and trust stay plain:");
for (const [label, path, who] of RESTRAINED) {
  const { status, html } = await htmlOf(path, who);
  if (status !== 200) { ok(`  ${label} loads`, false, `HTTP ${status}`); continue; }
  const rich = count(html, RICH);
  const hued = count(html, DOMAIN_HUED);
  ok(`  ${label.padEnd(16)} rich=${rich} hued=${hued} — restrained`,
    rich === 0 && hued === 0,
    "a decorated refund or flag console is a defect, not an improvement");
}

/*
 * ⚠️  AND THE PALETTE ITSELF DID NOT MOVE. The brief's one hard constraint.
 *     Checked against the token values in `globals.css` as served, so a
 *     "small tweak" to a hue fails here rather than being noticed months
 *     later by somebody comparing screenshots.
 */
console.log("\nthe palette is unchanged:");
{
  const { html } = await htmlOf("/", null);
  const FROZEN = [
    /*
   * Re-frozen 30 Sep 2026 at the colour-restraint pass. The primary moved
   * from `245 63% 54%` (#4c40d4) to `244 58% 51%` (#433acb): deeper and
   * LESS saturated, so white on it measures 7.90:1 rather than 7.02:1.
   *
   * The probe was right to fail — that is what a frozen token is for. The
   * change was deliberate and measured, so the freeze moves with it.
   */
    /*
     * Re-frozen 8 Oct 2026 at the owner's design-system brief: the deep
     * indigo `231 56% 25%` (#1c2763), white on it 13.82:1 (was 7.76:1).
     * Decided, with the reasons, in docs/ui-review/COLOUR_DECISIONS.md.
     */
  ["--primary", "231 56% 25%"],
    // New 8 Oct 2026: marigold, "something is forming" — a fill only.
    ["--forming", "40 90% 49%"],
    // Re-frozen 3 Oct 2026: 38% → 33% (orange text on its own tint was
    // 3.99–4.21:1; see the note beside the token in globals.css).
    ["--urgent", "25 95% 33%"],
    // Re-frozen 3 Oct 2026: 30% → 27%, same hue and saturation. Green text
    // on its own `/15` tint measured 4.30:1; 27% clears every tint (see the
    // note beside the token in globals.css).
    ["--success", "152 60% 27%"],
    // Re-frozen 3 Oct 2026: 45% → 42% (red text on its /15 tint was 4.31:1).
    ["--destructive", "0 72% 42%"],
  ];
  /*
   * The tokens live in a stylesheet, not the document, so fetch it. Next
   * fingerprints the filename, hence discovering it from the markup.
   */
  const href = /href="(\/_next\/static\/[^"]*\.css)"/.exec(html)?.[1];
  if (!href) {
    ok("  the stylesheet is discoverable", false, "could not find a CSS link in the landing markup");
  } else {
    const css = await (await fetch(`${B}${href}`)).text();
    for (const [token, value] of FROZEN) {
      ok(`  ${token}: ${value}`, css.includes(`${token}: ${value}`) || css.includes(`${token}:${value}`),
        "a frozen palette token moved — the brief said do not redesign the palette");
    }
  }
}

console.log(`\n  ${fail === 0 ? "PASS" : "FAIL"} — ${pass} passed, ${fail} failed\n`);
if (findings.length) {
  console.log("  findings:");
  for (const f of findings) console.log(`    · ${f}`);
  console.log("");
}
process.exit(fail === 0 ? 0 : 1);
