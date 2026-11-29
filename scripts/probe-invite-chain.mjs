#!/usr/bin/env node
/**
 * The moat journey: a learner forms a group BY INVITATION, then recruits.
 *
 * ⚠️  THERE IS NO "JOIN THIS CAMPAIGN" ENDPOINT, AND THAT IS THE DESIGN.
 *     A probe for `POST /api/campaigns/:id/join` got 404 and I nearly filed
 *     it as a gap. Membership comes from an invite — exactly the stated
 *     differentiator. Nor is acceptance on the token route itself: that is
 *     GET-only (the public preview) and answered 405. Accepting is
 *     `POST /api/invites/:token/accept`.
 *
 * Covers: who may invite, the public preview's privacy promise, acceptance,
 * replay, the onward invite chain, and decline.
 */
const BASE = process.argv[2] ?? process.env.PROBE_BASE ?? process.env.BASE_URL ?? "http://127.0.0.1:3100";
const CAMPAIGN = "22222222-2222-4222-8222-000000000001";
const MEERA = "00000000-0000-0000-0000-000000000007";
const SIXTH = "00000000-0000-0000-0000-000000000006";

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
  let j = null; try { j = await res.json(); } catch { /* non-JSON */ }
  return { status: res.status, ok: j?.ok, code: j?.error?.code, message: j?.error?.message, data: j?.data };
}

/** Three outcomes, not two: `ok === undefined` is neither allowed nor refused. */
const verdict = (r) =>
  r.ok === true ? "ALLOWED"
  : r.ok === false ? "refused"
  : `*** UNCLEAR (${r.status}) ***`;

const count = async () =>
  (await call("learner", "GET", `/api/campaigns/${CAMPAIGN}`)).data?.campaign?.learnerCount;

const invite = (as, inviteeUserId) =>
  call(as, "POST", `/api/campaigns/${CAMPAIGN}/invites`, { inviteeUserId });
const tokenOf = (r) => r.data?.invite?.token ?? r.data?.token ?? null;

let bad = 0, ok = 0;
const check = (label, pass, detail) => {
  console.log(`  ${pass ? "PASS" : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
  pass ? ok++ : bad++;
};

console.log(`=== who may invite (campaign has ${await count()} committed) ===`);
const outsider = await invite("mentor3", MEERA);
console.log(`  non-member  → ${outsider.status} ${outsider.code ?? ""} ${verdict(outsider)}`);
check("a non-member cannot invite into someone else's pool", outsider.ok === false);

const anon = await call(null, "POST", `/api/campaigns/${CAMPAIGN}/invites`, { inviteeUserId: MEERA });
console.log(`  anonymous   → ${anon.status} ${anon.code ?? ""} ${verdict(anon)}`);
check("anonymous cannot invite", anon.ok === false);

const member = await invite("learner", MEERA);
console.log(`  member      → ${member.status} ${member.code ?? ""} ${verdict(member)}`);
check("a committed member can invite", member.ok === true);

const token = tokenOf(member);
if (!token) {
  console.log(`\nno token in the response — keys: ${Object.keys(member.data ?? {}).join(", ")}`);
  process.exit(1);
}

console.log("\n=== the public preview an invited peer sees ===");
const preview = await call(null, "GET", `/api/invites/${token}`);
console.log(`  anonymous GET → ${preview.status} ok=${preview.ok}`);
check("the token alone is the authorisation — no sign-in to look", preview.ok === true);
const blob = JSON.stringify(preview.data ?? {});
// Feature 16 privacy scenario: the count and the pot, never who the others are.
const names = ["Ravi", "Priya", "Anita", "Sunita", "Vikram", "Meera"]
  .filter((n) => blob.includes(n));
check("no other learner is named", names.length === 0, names.join(", ") || undefined);
check("emails are not leaked", !/@/.test(blob));
console.log(`  shows: ${preview.data?.campaign?.learnerCount} committed, ` +
  `₹${(preview.data?.campaign?.pooledPaise ?? 0) / 100} pooled, ` +
  `partner=${preview.data?.mentor?.fullName ?? "none yet"}`);

console.log("\n=== accepting ===");
const before = await count();
const accept = await call("newbie", "POST", `/api/invites/${token}/accept`);
console.log(`  → ${accept.status} ok=${accept.ok} ${accept.code ?? ""} ${(accept.message ?? "").slice(0, 60)}`);
check("the invited peer joins", accept.ok === true);
const after = await count();
console.log(`  committed ${before} → ${after}`);
check("the pool grew by exactly one", after === before + 1, `grew by ${after - before}`);
check("no money captured on join", accept.data?.paymentCaptured === false,
  `paymentCaptured=${accept.data?.paymentCaptured}`);

const replay = await call("newbie", "POST", `/api/invites/${token}/accept`);
const afterReplay = await count();
console.log(`\n  replaying the same accept → ${replay.status} ${replay.code ?? ""}`);
check("accepting twice does not double-count", afterReplay === after,
  `count ${after} → ${afterReplay}`);

console.log("\n=== the invite chain: a joined peer invites onward ===");
const chained = await invite("newbie", SIXTH);
console.log(`  → ${chained.status} ${chained.code ?? ""} ${verdict(chained)}`);
check("any member may invite, not only the originator", chained.ok === true);

console.log("\n=== declining ===");
const forDecline = await invite("learner", SIXTH);
const dt = tokenOf(forDecline);
const beforeDecline = await count();
const declined = await call("mentor3", "DELETE", `/api/invites/${dt}/accept`);
const declinedAlt = declined.status === 405
  ? await call("mentor3", "POST", `/api/invites/${dt}/decline`)
  : declined;
console.log(`  → ${declinedAlt.status} ${declinedAlt.code ?? ""} ${verdict(declinedAlt)}`);
const afterDecline = await count();
check("declining does not add a member", afterDecline === beforeDecline,
  `count ${beforeDecline} → ${afterDecline}`);

console.log(`\n=== ${bad === 0 ? "all clear" : `${bad} FAILURES`} — ok=${ok} bad=${bad} ===`);
