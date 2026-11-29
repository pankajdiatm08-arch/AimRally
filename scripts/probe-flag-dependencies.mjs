#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A CHILD FEATURE WITH ITS PARENT SWITCHED OFF
 * ═══════════════════════════════════════════════════════════════════════
 *  Raised by an independent review as untested. Several flags only make
 *  sense underneath another: pre-join questions need questions, a cohort
 *  space needs cohorts, chat needs a live room, refunds need payments.
 *
 *  Nothing in the flag store expresses that relationship — there is no
 *  parent column — so every pair below is a place where somebody can create
 *  a combination the product never intended. The question is whether the
 *  code fails closed on the parent, or whether the child quietly works on
 *  its own.
 *
 *  ⚠️  BOTH DIRECTIONS, OR THIS PROVES NOTHING. A child that is refused
 *      when its parent is off might simply be broken. Each pair is checked
 *      with the parent ON first — if the child does not work THEN, the
 *      refusal afterwards means nothing.
 *
 *  ⚠️  RUN INSIDE A SNAPSHOT, AND NOT TWICE IN A ROW WITHOUT ONE:
 *
 *        node scripts/mock-snapshot.mjs save
 *        node scripts/probe-flag-dependencies.mjs
 *        node scripts/mock-snapshot.mjs restore
 *
 *      The pre-join case WRITES a question, and a learner may hold only two
 *      open ones. A second run without a restore hits
 *      `OPEN_QUESTION_LIMIT`, the pair goes inconclusive, and the honest
 *      reading of that is "my fixture is dirty", not "the product changed".
 *      That happened on the second run of this file.
 */
const BASE = process.argv[2] ?? process.env.PROBE_BASE ?? process.env.BASE_URL ?? "http://127.0.0.1:3100";

let bad = 0, unclear = 0;
const check = (label, pass, detail) => {
  console.log(`  ${pass ? "PASS" : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!pass) bad++;
};
const note = (label, detail) => { console.log(`  info  ${label} — ${detail}`); unclear++; };

async function cookieFor(as) {
  const r = await fetch(`${BASE}/api/dev/mock-signin`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ as }),
  });
  return (r.headers.getSetCookie?.() ?? []).join("; ");
}

async function call(as, method, path, body) {
  const cookie = as ? await cookieFor(as) : "";
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let j = null; try { j = await res.json(); } catch { /* */ }
  return { status: res.status, ok: j?.ok, code: j?.error?.code, data: j?.data };
}

async function setFlag(key, on) {
  const cookie = await cookieFor("admin");
  const r = await fetch(`${BASE}/api/admin/flags`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify({ scope: "flag", key, enabled: on, reason: `dependency probe: ${key} ${on}` }),
  });
  const b = await r.json().catch(() => ({}));
  return r.ok && b.ok !== false;
}

async function waitForFlags(expected, timeoutMs = 45_000) {
  const started = Date.now();
  const cookie = await cookieFor("learner");
  while (Date.now() - started < timeoutMs) {
    const r = await fetch(`${BASE}/api/config`, { headers: { cookie } });
    const b = await r.json().catch(() => ({}));
    if (Object.entries(expected).every(([k, v]) => b.data?.flags?.[k] === v)) return true;
    await new Promise((r) => setTimeout(r, 1500));
  }
  return false;
}

const WORDS = ["amber", "cobalt", "harbour", "lantern", "meadow", "quartz", "thistle", "walnut"];
const stamp = () => Array.from({ length: 3 }, () => WORDS[Math.floor(Math.random() * WORDS.length)]).join(" ");

const SESSION = "11111111-1111-4111-8111-000000000001";
const COHORT = "bbbb0037-bbbb-4bbb-8bbb-000000000001";

/**
 * Each pair: the child feature's own exercise, and the parent it depends on.
 * `run` must SUCCEED with both on, and be REFUSED with the parent off.
 */
const PAIRS = [
  {
    name: "pre-join questions under session questions",
    parent: "enableSessionQuestions",
    child: "enablePreJoinQuestions",
    // `newbie` got enrolled by an earlier probe and answered
    // ALREADY_A_PARTICIPANT — a pre-join question is by definition asked by
    // somebody who has NOT joined. `learner3` holds no seat here.
    run: () => call("learner3", "POST", `/api/sessions/${SESSION}/questions/prejoin`,
      { body: `Is this suitable if I start late? (${stamp()})` }),
  },
  {
    name: "cohort spaces under cohorts",
    parent: "enableCohorts",
    child: "enableCohortSpaces",
    run: () => call("dual", "GET", `/api/cohorts/${COHORT}/space`),
  },
  {
    name: "cohort leaderboard under cohorts",
    parent: "enableCohorts",
    child: "enableCohortLeaderboard",
    // The leaderboard lives INSIDE the cohort space, so spaces is a second
    // parent. With only cohorts on it refused as disabled and the pair was
    // inconclusive — which is the probe being wrong about the hierarchy,
    // not the product.
    alsoNeeds: ["enableCohortSpaces"],
    run: () => call("dual", "GET", `/api/cohorts/${COHORT}/leaderboard`),
  },
  /**
   * ⚠️  "REFUNDS UNDER PAYMENTS" WAS HERE, AND IT WAS A WRONG ASSUMPTION —
   *     REMOVED RATHER THAN LEFT FAILING.
   *
   *     With the right fixture it reported "STILL WORKED — the child does
   *     not check its parent", which reads like a money bug. It is not.
   *     `enablePayments` is described as the "master switch for TAKING
   *     money"; a refund moves money the other way. Blocking refunds
   *     because payments are off would trap a learner's money during
   *     exactly the incident that made somebody switch payments off — and
   *     `enableAutoRefunds` is a GUARDRAIL for the same reason, "a
   *     mandatory learner-protection invariant" that cannot be disabled at
   *     all.
   *
   *     So they are siblings governing opposite directions, not a
   *     parent and child. The split is documented in
   *     `src/lib/payments/service.ts` and enforced by
   *     `scripts/audit-money-flag-guards.mjs`, which is the right place for
   *     it — a dependency probe cannot express "deliberately independent".
   */
];

for (const pair of PAIRS) {
  console.log(`\n=== ${pair.name} ===`);

  // ── Both on: does the child work at all? ──────────────────────────────
  const extras = pair.alsoNeeds ?? [];
  await setFlag(pair.parent, true);
  await setFlag(pair.child, true);
  for (const f of extras) await setFlag(f, true);

  const allOn = { [pair.parent]: true, [pair.child]: true };
  for (const f of extras) allOn[f] = true;
  const bothOn = await waitForFlags(allOn);
  if (!bothOn) { note(pair.name, "flags never propagated; skipped"); continue; }

  const withParent = await pair.run();
  const childWorks = withParent.ok === true;

  if (!childWorks) {
    // Honest: with both switched on the child still refused, so a refusal
    // with the parent off tells us nothing about the dependency.
    note("child does not succeed even with the parent ON",
      `${withParent.status} ${withParent.code ?? ""} — the pair below is not conclusive`);
  } else {
    check("with both ON, the child feature works", true, `${withParent.status}`);
  }

  // ── Parent off, child still on: the combination nobody intended ───────
  await setFlag(pair.parent, false);
  const flipped = await waitForFlags({ [pair.parent]: false, [pair.child]: true });
  if (!flipped) { note(pair.name, "parent flag never propagated; skipped"); continue; }

  const withoutParent = await pair.run();
  const refused = withoutParent.ok === false || withoutParent.status >= 400;
  const crashed = withoutParent.status >= 500;

  if (crashed) {
    check(`${pair.child} with ${pair.parent} OFF`, false,
      `*** ${withoutParent.status} — a flag combination should never 5xx ***`);
  } else if (childWorks) {
    check(`${pair.child} fails closed when ${pair.parent} is OFF`, refused,
      refused ? `${withoutParent.status} ${withoutParent.code ?? ""}`
              : `*** STILL WORKED — the child does not check its parent ***`);
  } else {
    note(`${pair.child} with ${pair.parent} OFF`,
      `${withoutParent.status} ${withoutParent.code ?? ""} (inconclusive — see above)`);
  }

  // Leave the tree as we found it.
  await setFlag(pair.parent, false);
  await setFlag(pair.child, false);
  for (const f of extras) await setFlag(f, false);
}

/**
 * ⚠️  DO NOT REPORT A CLEAN PASS ON THE STRENGTH OF `bad === 0`. The first
 *     run printed "no child feature outlives its parent" while three of the
 *     four pairs were inconclusive — the child had refused even with its
 *     parent ON, so the later refusal proved nothing. Zero failures and
 *     zero conclusions look identical in a count and could not be more
 *     different in meaning.
 */
const conclusive = PAIRS.length - unclear / 2;   // two notes per skipped pair
console.log(
  `\n=== ${conclusive} of ${PAIRS.length} pair(s) conclusively verified · ` +
  `${bad} failure(s) ===`
);
if (unclear > 0) {
  console.log(
    "    The inconclusive pairs need a fixture where the child actually\n" +
    "    succeeds with its parent on. Until then they are UNTESTED, not clean."
  );
}
process.exit(bad === 0 ? 0 : 1);
