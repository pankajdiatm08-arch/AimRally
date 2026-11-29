#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE FOUR FEATURES 157 AND 158 SHIPPED WITHOUT A WAY IN
 * ═══════════════════════════════════════════════════════════════════════
 *  All seven of their unreachable functions, exercised end to end through
 *  the routes a screen actually calls:
 *
 *    1. an institution's own refund policy      set_institution_refund_policy
 *    2. institution-owned teachers              invite_/respond_institution_mentor
 *    3. delegation                              request_/decide_refund_policy_delegation
 *    4. per-class terms                         cohort_class_terms_state, refund_terms_owner
 *
 *  ⚠️  THE ASSERTIONS THAT MATTER ARE THE REFUSALS. Each of these features
 *      exists to STOP something: a college claiming a teacher who never
 *      agreed, an institution asking for a capability over somebody who is
 *      not theirs, staff settling a dispute nobody brought them. A probe that
 *      only walks the happy path proves the buttons are wired and nothing
 *      about whether the rules hold.
 *
 *  ⚠️  WRITES. Offline mock driver only. Snapshot first.
 */
const BASE = process.argv[2] ?? process.env.BASE_URL ?? "http://127.0.0.1:3000";

// Durgapur: verified, owned by `college` (Ritwik), with `coordinator` (Farida)
// as scoped staff and two cohorts.
const DURGAPUR = "aaaa0037-aaaa-4aaa-8aaa-000000000002";
const PATNA = "aaaa0037-aaaa-4aaa-8aaa-000000000001";
// Patna's evening batch, with session …0002 attached and Anita as its partner.
const PATNA_COHORT = "bbbb0037-bbbb-4bbb-8bbb-000000000001";
const PATNA_SESSION = "11111111-1111-4111-8111-000000000002";

let bad = 0;
const check = (label, pass, detail) => {
  console.log(`  ${pass ? "PASS" : "FAIL"} ${label}${detail ? ` - ${detail}` : ""}`);
  if (!pass) bad++;
};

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

async function call(as, method, path, body) {
  const cookie = await cookieFor(as);
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json", cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let j = null; try { j = await res.json(); } catch { /* */ }
  return { status: res.status, ok: j?.ok === true, code: j?.error?.code, message: j?.error?.message, data: j?.data };
}

/*
 * ⚠️  THE MASTER SWITCH IS NOT ENOUGH, AND THIS PROBE ONLY EVER SET THE MASTER.
 *
 *     Written for the CSV mock, whose resolver ignored audiences. On real
 *     Postgres `enableCohorts` carries `learner_enabled = mentor_enabled =
 *     anonymous_enabled = false` explicitly (037), so turning the master on
 *     still answered "Institutions are not available right now" to the
 *     college owner and "Cohorts are not available" to the partner, and
 *     14 checks failed against a door the probe never opened (3 Oct 2026).
 *     Worse, "a decision without a real reason is refused" PASSED for the
 *     wrong reason: the queue was empty, `requestId` was undefined, and Zod
 *     refused the missing id, not the bad reason.
 *
 *     So: master AND the three audiences, the previous state remembered, and
 *     everything put back at the end — the same contract as
 *     `forceFlagOn`/`restoreFlags` in shoot-screens.mjs.
 */
const AUDIENCES = [
  { api: "learner", field: "learnerEnabled" },
  { api: "mentor", field: "mentorEnabled" },
  { api: "anonymous", field: "anonymousEnabled" },
];
const flagRestore = [];

async function patchFlag(body) {
  const cookie = await cookieFor("admin");
  const r = await fetch(`${BASE}/api/admin/flags`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify({ ...body, reason: `authority probe: ${body.key}` }),
  });
  const j = await r.json().catch(() => ({}));
  if (!j.ok) throw new Error(`could not set ${body.key}: ${j.error?.code} ${j.error?.message}`);
}

async function readFlag(key) {
  const cookie = await cookieFor("admin");
  const r = await fetch(`${BASE}/api/admin/flags`, { headers: { cookie }, cache: "no-store" });
  const j = await r.json().catch(() => ({}));
  const rows = j?.data?.flags ?? j?.data ?? [];
  return Array.isArray(rows) ? rows.find((f) => f.key === key) : undefined;
}

async function setFlag(key, on) {
  const before = await readFlag(key);
  if (before && !flagRestore.some((f) => f.key === key)) flagRestore.push({ key, before });
  if (on) {
    // Master first: an audience on a flag whose master is off resolves off.
    await patchFlag({ scope: "flag", key, enabled: true });
    for (const { api } of AUDIENCES) await patchFlag({ audience: api, key, enabled: true });
  } else {
    await patchFlag({ scope: "flag", key, enabled: false });
  }
}

async function restoreFlags() {
  for (const { key, before } of flagRestore.reverse()) {
    for (const { api, field } of AUDIENCES) {
      if (typeof before[field] === "boolean") await patchFlag({ audience: api, key, enabled: before[field] }).catch(() => {});
    }
    await patchFlag({ scope: "flag", key, enabled: before.enabled === true }).catch(() => {});
  }
}
process.on("exit", () => { if (flagRestore.length) console.log(`  (flags restored: ${flagRestore.map((f) => f.key).join(", ")})`); });

async function settle(key, expected, timeoutMs = 30_000) {
  const started = Date.now();
  const cookie = await cookieFor("admin");
  while (Date.now() - started < timeoutMs) {
    const r = await fetch(`${BASE}/api/config`, { headers: { cookie } });
    const b = await r.json().catch(() => ({}));
    if (b.data?.flags?.[key] === expected) return true;
    await new Promise((res) => setTimeout(res, 700));
  }
  return false;
}

console.log(`\n157/158 refund authority - ${BASE}\n`);

await setFlag("enableRefunds", true);
await setFlag("enableCohorts", true);
await setFlag("enableRefundPolicies", true);
await setFlag("enableInstitutionRefundRuleSetting", false);
await settle("enableInstitutionRefundRuleSetting", false);

// ── 1. The institution's own policy ────────────────────────────────────
console.log("1. An institution's refund policy");
{
  // The rung first, with the flag off. It has never been enforced anywhere
  // before now — `verify:flag-truth` reported it read by nothing.
  const off = await call("college", "PUT", `/api/institutions/${DURGAPUR}/refund-policy`, {
    allowedTiers: ["standard"], reason: "probe: flag is off, this must refuse",
  });
  check("the flag refuses the write", off.code === "FEATURE_DISABLED", `${off.status} ${off.code}`);

  // Reading is NOT gated: terms already in force must stay visible.
  const read = await call("college", "GET", `/api/institutions/${DURGAPUR}/refund-policy`);
  check("reading is still allowed", read.ok, `${read.status} ${read.code ?? ""}`);

  await setFlag("enableInstitutionRefundRuleSetting", true);
  await settle("enableInstitutionRefundRuleSetting", true);

  const set = await call("college", "PUT", `/api/institutions/${DURGAPUR}/refund-policy`, {
    allowedTiers: ["standard", "strict"], requiredTier: "standard",
    reason: "probe: matches our published fee schedule",
  });
  check("an owner can set it", set.ok, `${set.status} ${set.code ?? ""} ${set.message ?? ""}`);
  check(
    "it reads back",
    set.data?.policy?.allowedTiers?.length === 2 && set.data?.policy?.requiredTier === "standard",
    JSON.stringify(set.data?.policy?.allowedTiers)
  );

  const outsider = await call("dual", "GET", `/api/institutions/${DURGAPUR}/refund-policy`);
  check(
    "another institution's owner sees nothing",
    outsider.ok && outsider.data?.policy === null,
    `policy = ${JSON.stringify(outsider.data?.policy)} - a college's fee rules are its own business`
  );
}

// ── 2. Institution-owned teachers ──────────────────────────────────────
console.log("\n2. Claiming a teacher as your own");
{
  // Anita (`dual`) is a verified partner and owns Patna, so she is a real
  // independent who Durgapur might want to claim.
  const claim = await call("college", "POST", `/api/institutions/${DURGAPUR}/mentors`, {
    username: "anita",
  });
  check("an owner can ask", claim.ok, `${claim.status} ${claim.code ?? ""} ${claim.message ?? ""}`);
  check(
    "it starts as invited, NOT active",
    claim.data?.mentors?.find((m) => m.fullName?.includes("Anita"))?.status === "invited",
    "a one-sided claim would be a way to seize an independent partner's terms"
  );

  // Scoped staff, not an owner.
  const byStaff = await call("coordinator", "POST", `/api/institutions/${DURGAPUR}/mentors`, {
    username: "sanjay",
  });
  check("scoped staff cannot claim", !byStaff.ok, `${byStaff.status} ${byStaff.code ?? "ACCEPTED!"}`);

  // The teacher's own side — the consent that was unreachable.
  const mine = await call("dual", "GET", "/api/mentor/institution-invites");
  check(
    "the teacher can see they were asked",
    mine.ok && mine.data?.invites?.some((i) => i.institutionId === DURGAPUR && i.status === "invited"),
    `${mine.data?.invites?.length ?? 0} invite(s) visible`
  );

  const accepted = await call("dual", "POST", "/api/mentor/institution-invites", {
    institutionId: DURGAPUR, accept: true,
  });
  check(
    "and accept it",
    accepted.ok && accepted.data?.invites?.some((i) => i.institutionId === DURGAPUR && i.status === "active"),
    `${accepted.status} ${accepted.code ?? ""}`
  );

  const unverified = await call("college", "POST", `/api/institutions/${DURGAPUR}/mentors`, {
    username: "vikram",
  });
  check(
    "an unverified partner cannot be claimed",
    !unverified.ok,
    `${unverified.code ?? "ACCEPTED!"} - affiliation must not be a back door around verification`
  );
}

// ── 3. Delegation ──────────────────────────────────────────────────────
console.log("\n3. Asking us to let their teacher set terms");
{
  const asked = await call("college", "POST", `/api/institutions/${DURGAPUR}/delegation`, {
    mentorId: "00000000-0000-0000-0000-000000000002",
    reason: "probe: she runs her own evening batch and prices it separately",
  });
  check("an owner can ask for their own teacher", asked.ok, `${asked.status} ${asked.code ?? ""} ${asked.message ?? ""}`);

  // Sanjay is verified but NOT one of Durgapur's teachers.
  const notMine = await call("college", "POST", `/api/institutions/${DURGAPUR}/delegation`, {
    mentorId: "00000000-0000-0000-0000-000000000008",
    reason: "probe: this person is not one of ours",
  });
  check(
    "but not for an independent partner",
    !notMine.ok,
    `${notMine.code ?? "ACCEPTED!"} - an independent already has their own terms and needs nobody's permission`
  );

  const queue = await call("admin", "GET", "/api/admin/delegation-requests");
  check("staff see the queue", queue.ok && (queue.data?.requests?.length ?? 0) > 0,
    `${queue.data?.requests?.length ?? 0} waiting`);

  const noReason = await call("admin", "POST", "/api/admin/delegation-requests", {
    requestId: queue.data?.requests?.[0]?.id, approve: true, reason: "ok",
  });
  // Only meaningful with a real request to decide: with an empty queue the
  // id is undefined and Zod refuses THAT, which once passed this check.
  check(
    "a decision without a real reason is refused",
    Boolean(queue.data?.requests?.[0]?.id) && !noReason.ok,
    queue.data?.requests?.[0]?.id ? `${noReason.code ?? "ACCEPTED!"}` : "no request in the queue to decide — vacuous, so failed",
  );

  const decided = await call("admin", "POST", "/api/admin/delegation-requests", {
    requestId: queue.data?.requests?.[0]?.id, approve: true,
    reason: "probe: reasonable given she prices that batch herself",
  });
  check("staff can approve with one", decided.ok, `${decided.status} ${decided.code ?? ""} ${decided.message ?? ""}`);

  // Approval must WRITE THE GRANT, not just record a decision.
  const after = await call("college", "GET", `/api/institutions/${DURGAPUR}/mentors`);
  check(
    "approval actually granted the capability",
    after.data?.mentors?.find((m) => m.userId === "00000000-0000-0000-0000-000000000002")?.canSetOwnTerms === true,
    "a decision recorded without the grant it authorises is a screen saying 'approved' over nothing"
  );

  const notFinance = await call("dual", "GET", "/api/admin/delegation-requests");
  check("a non-admin cannot read the queue", !notFinance.ok, `${notFinance.status} ${notFinance.code}`);
}

// ── 4. Per-class terms ─────────────────────────────────────────────────
console.log("\n4. Agreeing terms on one class");
{
  const owner = await call("dual", "GET",
    `/api/cohorts/${PATNA_COHORT}/class-terms?sessionId=${PATNA_SESSION}`);
  check("the state is readable", owner.ok, `${owner.status} ${owner.code ?? ""} ${owner.message ?? ""}`);
  check(
    "it starts not_proposed",
    owner.data?.state === "not_proposed",
    `state = ${owner.data?.state} - this was the ONLY reachable value before 165`
  );
  check("and it says who owns the terms", typeof owner.data?.owner?.detail === "string",
    owner.data?.owner?.detail ?? "no detail");

  const proposed = await call("dual", "POST", `/api/cohorts/${PATNA_COHORT}/class-terms`, {
    action: "propose", sessionId: PATNA_SESSION, tier: "standard",
  });
  check("a proposal can now be written", proposed.ok, `${proposed.status} ${proposed.code ?? ""} ${proposed.message ?? ""}`);

  /**
   * ⚠️  ANITA IS BOTH SIDES HERE, AND `agreed` IS THE RIGHT ANSWER.
   *
   *     She is the class's partner AND the owner of Patna Prep Centre, which
   *     owns this cohort. One human wearing both hats agrees with herself the
   *     moment she proposes — anything else would leave her staring at a
   *     "waiting for you" prompt on her own proposal.
   *
   *     The first version of this check asserted `awaiting_*` and reported a
   *     failure that was entirely the fixture's doing. The invariant worth
   *     asserting is not the literal state, it is that PROPOSING TICKS THE
   *     PROPOSER'S OWN SIDE — which is what both outcomes below express.
   */
  check(
    "proposing ticks the proposer's own side",
    ["awaiting_institution", "awaiting_mentor", "agreed"].includes(proposed.data?.state),
    `state = ${proposed.data?.state} (this fixture's partner also owns the institution, so "agreed" is correct)`
  );
  check(
    "and it is never left at not_proposed",
    proposed.data?.state !== "not_proposed",
    "a write that leaves the state unchanged is the 158 bug all over again"
  );

  const escalated = await call("dual", "POST", `/api/cohorts/${PATNA_COHORT}/class-terms`, {
    action: "escalate", sessionId: PATNA_SESSION,
    reason: "probe: we cannot agree on the withdrawal band",
  });
  check("either side can escalate", escalated.ok && escalated.data?.state === "escalated",
    `state = ${escalated.data?.state}`);

  const staffQueue = await call("admin", "GET", "/api/admin/class-terms");
  check("it reaches the staff queue", staffQueue.ok && (staffQueue.data?.escalated?.length ?? 0) > 0,
    `${staffQueue.data?.escalated?.length ?? 0} waiting`);
  check(
    "the queue carries the escalation reason",
    typeof staffQueue.data?.escalated?.[0]?.escalationReason === "string",
    "read from the append-only audit row, the only copy nobody can edit later"
  );

  const settled = await call("admin", "POST", "/api/admin/class-terms", {
    cohortId: PATNA_COHORT, sessionId: PATNA_SESSION, tier: "standard",
    reason: "probe: standard is the fair middle here",
  });
  check("staff can settle it", settled.ok && settled.data?.state === "arbitrated",
    `${settled.status} ${settled.code ?? ""} state = ${settled.data?.state}`);

  const again = await call("dual", "POST", `/api/cohorts/${PATNA_COHORT}/class-terms`, {
    action: "propose", sessionId: PATNA_SESSION, tier: "flexible",
  });
  check("a settled negotiation cannot be reopened by one side", !again.ok, `${again.code ?? "ACCEPTED!"}`);

  const unasked = await call("admin", "POST", "/api/admin/class-terms", {
    cohortId: PATNA_COHORT, sessionId: PATNA_SESSION, tier: "strict",
    reason: "probe: nobody escalated this one",
  });
  check(
    "staff cannot settle something twice, or unasked",
    !unasked.ok,
    `${unasked.code ?? "ACCEPTED!"} - deciding a dispute nobody brought us makes us a party to it`
  );
}

await restoreFlags();
console.log(`\n${bad === 0 ? "all checks passed" : `${bad} check(s) failed`}\n`);
process.exit(bad === 0 ? 0 : 1);
