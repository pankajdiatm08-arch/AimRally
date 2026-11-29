/**
 * The milestone → payout chain, end to end over HTTP.
 *
 * ⚠️  THIS CHAIN WAS A COMPLETE DEAD END UNTIL 6 SEP 2026.
 *
 *     `mark_milestone_complete` (migration 020), the mock RPC,
 *     `disputes.markComplete` and `markMilestoneComplete` all existed. There
 *     was no API route and no UI control, so **no milestone could ever be
 *     marked delivered** — while `/sessions/[id]/manage` rendered a
 *     "{delivered} of {n} delivered" count from that same data, and
 *     `/admin/payouts` waited for something it could never receive.
 *
 *     Reported by an external audit. Nothing in 62 journeys, 196 screenshots
 *     or 1197 unit tests touched it, because there was no control to click
 *     and nothing to fail.
 *
 *     usage: node scripts/probe-milestone-payout.mjs
 */
const B = process.env.BASE_URL ?? "http://127.0.0.1:3000";

let failures = 0;
let checks = 0;
function check(label, cond, detail) {
  checks += 1;
  if (cond) console.log(`  PASS  ${label}`);
  else { failures += 1; console.log(`  FAIL  ${label}`); if (detail) console.log(`        ${detail}`); }
}

async function jar(as) {
  const r = await fetch(`${B}/api/dev/mock-signin`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ as }),
  });
  return (r.headers.getSetCookie?.() ?? []).map((l) => l.split(";")[0]).join("; ");
}

async function main() {
  console.log(`\n  base  ${B}\n`);

  const mentor = await jar("dual");   // Anita — learner + verified partner
  const learner = await jar("learner");

  // Find a session this partner runs that has deliverables.
  const mine = await (await fetch(`${B}/api/me`, { headers: { cookie: mentor } })).json();
  const mentorId = mine?.data?.user?.id;
  check("signed in as the partner", Boolean(mentorId), `/api/me gave ${JSON.stringify(mine).slice(0, 120)}`);

  /**
   * Seeded: session …0008 has deliverables. Discovered by reading
   * `mock-data/session_deliverables.csv` rather than guessed — a probe that
   * guesses an id reports "not found" as though it were a defect.
   */
  const SESSION = process.env.SESSION_ID ?? "11111111-1111-4111-8111-000000000008";

  const page = await fetch(`${B}/sessions/${SESSION}/manage`, { headers: { cookie: mentor } });
  check("the partner can open the manage page", page.status === 200, `answered ${page.status}`);
  const html = await page.text();

  check(
    "the manage page now offers a way to mark a milestone delivered",
    /Mark .* delivered|Mark delivered/i.test(html),
    "no control found - the chain is a dead end again",
  );

  // The deliverable ids are in the rendered aria-labels; pull one that is not
  // already delivered by asking the API the page asks.
  const list = await (await fetch(`${B}/api/sessions/${SESSION}/milestones`, { headers: { cookie: mentor } })).json();
  void list; // chapters, not deliverables - kept to show they are different

  /**
   * !!  READ `data-deliverable-id`, NOT A URL IN THE MARKUP.
   *
   *     A first version searched for `/milestones/<uuid>/complete` in the
   *     HTML — but that URL is built inside a click handler, so it is never
   *     server-rendered. The probe reported "no id found" while the control
   *     was present and working, which is a false accusation.
   */
  const undelivered = [...html.matchAll(/data-deliverable-id="([0-9a-f-]{36})"\s+data-delivered="false"/g)]
    .map((m) => m[1]);
  const fromAria = [...html.matchAll(/aria-label="Mark ([^"]+) delivered"/g)].map((m) => m[1]);
  console.log(`        deliverables offering the control: ${fromAria.length}`);
  console.log(`        undelivered ids readable:           ${undelivered.length}`);
  const idMatch = undelivered;

  /**
   * The route is the assertion, not the DOM: drive it directly with a
   * deliverable id taken from the page, or fall back to reporting that the
   * page rendered none.
   */
  if (fromAria.length === 0) {
    check("at least one undelivered milestone to act on", false, "the seeded session has none");
    console.log(`\n  ${checks - failures}/${checks} checks passed\n`);
    process.exit(1);
  }

  // A learner must NOT be able to mark it delivered — the SQL owns that rule.
  const deliverableId = idMatch[0] ?? null;
  if (deliverableId) {
    const asLearner = await fetch(`${B}/api/sessions/${SESSION}/milestones/${deliverableId}/complete`, {
      method: "POST", headers: { cookie: learner },
    });
    const lj = await asLearner.json().catch(() => ({}));
    check(
      "a learner is refused - only the session's own partner may mark delivery",
      lj?.ok === false,
      `answered ${asLearner.status} ${JSON.stringify(lj).slice(0, 140)}`,
    );

    const asMentor = await fetch(`${B}/api/sessions/${SESSION}/milestones/${deliverableId}/complete`, {
      method: "POST", headers: { cookie: mentor },
    });
    const mj = await asMentor.json().catch(() => ({}));
    check(
      "the partner CAN mark it delivered",
      mj?.ok === true,
      `answered ${asMentor.status} ${JSON.stringify(mj).slice(0, 200)}`,
    );

    // Idempotent: migration 020 refuses or no-ops a second attempt rather
    // than starting a second dispute window.
    const again = await fetch(`${B}/api/sessions/${SESSION}/milestones/${deliverableId}/complete`, {
      method: "POST", headers: { cookie: mentor },
    });
    const aj = await again.json().catch(() => ({}));
    check(
      "marking twice does not start a second window",
      aj?.ok === true || aj?.error?.code === "CONFLICT" || aj?.error?.code === "ALREADY_REVIEWED",
      `answered ${again.status} ${JSON.stringify(aj).slice(0, 160)}`,
    );

    /**
     * !!  BEFORE VS AFTER, NOT "IS THE WORD PRESENT".
     *
     *     A first version asserted `/Delivered/.test(html)` — and this
     *     session already had three delivered milestones, so it would have
     *     passed without anything happening at all. An external reviewer
     *     spotted the identical flaw in their own script ("checked delivered
     *     > 0 instead of comparing before/after"), which is what prompted
     *     re-reading mine.
     *
     *     Counting `data-delivered="false"` is the honest measure: it must
     *     drop by exactly one for the milestone that was marked.
     */
    const after = await (await fetch(`${B}/sessions/${SESSION}/manage`, { headers: { cookie: mentor } })).text();
    const undeliveredAfter = [...after.matchAll(/data-delivered="false"/g)].length;
    const undeliveredBefore = undelivered.length;
    check(
      `the undelivered count fell by exactly one (${undeliveredBefore} -> ${undeliveredAfter})`,
      undeliveredAfter === undeliveredBefore - 1,
      `expected ${undeliveredBefore - 1}, got ${undeliveredAfter} - marking did not change the page`,
    );
    check(
      "and the marked one specifically now reads delivered",
      new RegExp(`data-deliverable-id="${deliverableId}"\\s+data-delivered="true"`).test(after),
      "that deliverable is still marked false after a successful POST",
    );
  } else {
    check("a deliverable id was rendered for the control", false, "no id found in the markup");
  }

  console.log(`\n  ${checks - failures}/${checks} checks passed\n`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
