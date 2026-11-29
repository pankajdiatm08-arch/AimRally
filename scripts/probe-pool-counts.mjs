/**
 * ═══════════════════════════════════════════════════════════════════════
 *  EVERY SURFACE MUST AGREE ABOUT HOW BIG A POOL IS
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  WHY THIS EXISTS. The partner demand feed described ONE pool two ways
 *      about 300 pixels apart: "2 learners gathering" in one section and
 *      "0 learners committed · pot ₹0" in the next. The money line was the
 *      wrong one — the pool really has two members at ₹1,000 each — so a
 *      partner deciding whether to take the group saw ₹0 of committed
 *      money against a real ₹2,000.
 *
 *      Cause: 010's `campaign_members_visible` grants a row to the member,
 *      an admin or a campaign party, and a pool waiting for a partner has
 *      `mentor_id = NULL`, so a prospective partner is none of those. They
 *      correctly read ZERO ROWS, and the repository reported zero LEARNERS.
 *      Migration 140 had already written the security-definer aggregate and
 *      wired it into `summary()` only; `listByStatus()` kept counting rows.
 *
 *  ⚠️  IT IS A CROSS-SURFACE PROBE ON PURPOSE. Every individual page was
 *      self-consistent — the contradiction lived BETWEEN them, which is why
 *      no test of any one of them failed. The only assertion that catches
 *      this shape is "these two screens say the same number".
 *
 *  ⚠️  IT ALSO ASSERTS THE PRIVACY THAT MAKES THE FIX LEGAL. 200 is
 *      security definer, so it bypasses RLS by construction; the reason
 *      that is acceptable is that it returns COUNTS AND NOTHING ELSE. If a
 *      member's name ever appears to a non-party, the aggregate has grown
 *      into a leak and this must fail.
 *
 *  ⚠️  AND THE SHOPFRONT-PARITY CHECK. Found while verifying the above:
 *      `/discover` showed a signed-out stranger 8 classes and 2 pools, and
 *      the same page signed in as a learner showed NOTHING, because the
 *      strict-domain allow-list was initialised empty and only filled when
 *      three flags were all on. Signing in emptied the shop.
 *
 *  ⚠️  RUN THIS ON A FRESHLY STARTED SERVER, AND DISTRUST ANY RLS RESULT
 *      THAT IS NOT. Found while mutation-testing this probe: PGlite is a
 *      SINGLE CONNECTION, and role state set while executing a
 *      `security definer` function is not reset afterwards. So the first
 *      request to call any definer RPC can leave the connection in a
 *      different effective role for every later request in the same
 *      process.
 *
 *      Concretely: with the fix reverted but the now-unused
 *      `campaign_learner_counts` call left in place, the count came back
 *      CORRECT — the definer call had unfiltered the connection, and the
 *      broken row-count read then saw every member row. Removing the call
 *      entirely reproduced "0 learners committed" immediately. Two
 *      measurements of the same code disagreed purely on request order.
 *
 *      This sits alongside the documented pglite limits (`auth.uid()`,
 *      `auth.users` and `storage.buckets` are shims; single connection, so
 *      concurrency races are reasoned rather than demonstrated). It is
 *      narrower than those and sharper: it can make an RLS defect
 *      disappear rather than merely go unobserved.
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
  if (who === null) return "";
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

async function page(path, who) {
  const cookie = await cookieFor(who);
  const res = await fetch(`${B}${path}`, { headers: cookie ? { cookie } : {}, cache: "no-store" });
  const html = await res.text();
  return {
    status: res.status,
    text: html
      .replace(/<script[\s\S]*?<\/script>/g, "")
      .replace(/<[^>]+>/g, " ")
      .replace(/&#x27;|&#39;/g, "'")
      .replace(/&amp;/g, "&")
      .replace(/\s+/g, " "),
  };
}

/*
 * From `mock-data/`: the pool has TWO `campaign_members` rows at ₹1,000
 * each, is `open_to_mentors`, and has `mentor_id` empty — so nobody
 * browsing it is a party to it, which is the whole point.
 */
const POOL_ID = "22222222-2222-4222-8222-000000000002";
const POOL_TITLE = "BPSC interview panel practice";
const TRUE_COUNT = 2;
const TRUE_POT = "₹2,000";
/** Its two members, who must never be named to a non-party. */
const MEMBER_NAMES = ["Sunil Verma"];

console.log("\n═══ Every surface agrees about how big a pool is ═══\n");

/* ── 1. The reported contradiction, on one screen ─────────────────────── */
{
  console.log("the partner demand feed:");
  const d = await page("/mentor/demand", "dual");
  if (d.status !== 200) abort(`/mentor/demand answered ${d.status}`);

  ok(`the pool is listed`, d.text.includes(POOL_TITLE));
  ok(`says "${TRUE_COUNT} learner…committed", not 0`,
    new RegExp(`${TRUE_COUNT} learner\\s*s? committed`).test(d.text),
    `the section text near the pool: ${d.text.slice(d.text.lastIndexOf("Groups waiting for"), d.text.lastIndexOf("Groups waiting for") + 260)}`);
  // The label is "₹X pooled, before platform fee" since 1 Oct 2026 — "pot"
  // read as take-home and overstated a partner's earnings (see the comment
  // in mentor/demand/page.tsx). The NUMBER is what this asserts.
  ok(`the pooled amount is ${TRUE_POT}, not ₹0`,
    d.text.includes(`${TRUE_POT} pooled`),
    "pooledPaise is derived from the same count, so a zero count zeroes the money");
  ok(`does NOT also say "0 learners committed" anywhere`,
    !/0 learner\s*s? committed/.test(d.text),
    "that was the reported string");
  console.log("");
}

/* ── 2. The pool's own page has always been right; they must now agree ── */
{
  console.log("the pool's own page vs the lists:");
  const own = await page(`/campaigns/${POOL_ID}`, null);
  ok(`the pool page says ${TRUE_COUNT} learners`,
    new RegExp(`${TRUE_COUNT} learners (ready|committed|joined)`).test(own.text),
    "this surface used `campaign_summary_secure` and was correct all along");

  const disc = await page("/discover", null);
  ok(`/discover agrees — ${TRUE_COUNT}, not 0`,
    disc.text.includes(POOL_TITLE) &&
    new RegExp(`${TRUE_COUNT} learners committed`).test(disc.text),
    "the list path is the one that counted rows");

  ok(`/discover no longer tells a learner to recruit people it already has`,
    !/2 more people and this opens to partners/.test(disc.text),
    "the wrong count drove the stage AND the call to action");
  console.log("");
}

/* ── 3. The count is the same for everyone who can see the pool ───────── */
{
  console.log("the same number for every viewer:");
  for (const who of [null, "learner3", "dual", "rahul"]) {
    const p = await page("/discover", who);
    const seen = new RegExp(`${TRUE_COUNT} learners committed`).test(p.text);
    ok(`  ${who ?? "signed out"} sees ${TRUE_COUNT}`, seen,
      "a count that depends on who is asking is the bug this replaced");
  }
  console.log("");
}

/* ── 4. Counts, and ONLY counts ───────────────────────────────────────── */
{
  console.log("privacy — an aggregate, not a member list:");
  /*
   * ⚠️  SCOPED TO THE POOL CARD, AND TO PERSONAS WHO ARE NOT MEMBERS.
   *     The first draft searched the whole page as `learner3` — who IS
   *     Sunil Verma, one of the two members, so his own name in the
   *     "Signed in as…" header read as a leak. A privacy assertion over a
   *     whole page will eventually match the reader's own name; the claim
   *     is about the CARD.
   */
  for (const who of [null, "rahul", "dual"]) {
    const p = await page("/discover", who);
    const at = p.text.indexOf(POOL_TITLE);
    const card = at < 0 ? "" : p.text.slice(at, at + 420);
    ok(`  the card shown to ${who ?? "a stranger"} names no member`,
      at >= 0 && MEMBER_NAMES.every((n) => !card.includes(n)),
      at < 0 ? "the pool was not on the page, so this asserts nothing"
             : `card text: ${card.slice(0, 200)}`);
  }
  console.log("");
}

/* ── 5. Signing in must not empty the shopfront ───────────────────────── */
{
  console.log("shopfront parity, signed out vs signed in:");
  const count = (t) => ({
    classes: (t.match(/seats left/g) ?? []).length,
    pools: (t.match(/learner requested/g) ?? []).length,
  });
  const out = count((await page("/discover", null)).text);
  ok(`  a stranger sees something at all`, out.classes > 0 && out.pools > 0,
    `${out.classes} classes, ${out.pools} pools — nothing below means anything if this is 0`);

  for (const who of ["learner", "rahul", "newbie"]) {
    const mine = count((await page("/discover", who)).text);
    ok(`  ${who} sees at least as much as a stranger ` +
       `(${mine.classes}/${mine.pools} vs ${out.classes}/${out.pools})`,
      mine.classes >= out.classes && mine.pools >= out.pools,
      "signing in used to empty the page: the strict-domain allow-list was " +
      "initialised empty and only filled when three flags were all on");
  }
}

console.log(`\n  ${fail === 0 ? "PASS" : "FAIL"} — ${pass} passed, ${fail} failed\n`);
if (findings.length) {
  console.log("  findings:");
  for (const f of findings) console.log(`    · ${f}`);
  console.log("");
}
process.exit(fail === 0 ? 0 : 1);
