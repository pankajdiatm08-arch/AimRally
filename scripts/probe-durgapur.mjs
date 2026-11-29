#!/usr/bin/env node
/**
 * Durgapur Institute of Technology, driven as a college would use it.
 *
 * Checks the three things Patna Prep Centre could never show — a verified
 * institution, two batches, and a coordinator who is not the owner — plus
 * the advisory case that had no eligible partner in the dataset at all.
 */
const BASE = process.argv[2] ?? process.env.PROBE_BASE ?? process.env.BASE_URL ?? "http://127.0.0.1:3100";

const FDE_BATCH = "bbbb0037-bbbb-4bbb-8bbb-000000000002";
const CUET_BATCH = "bbbb0037-bbbb-4bbb-8bbb-000000000003";
const NEHA = "00000000-0000-0000-0000-00000000000b";
const ANITA = "00000000-0000-0000-0000-000000000002";

let bad = 0;
const check = (label, pass, detail) => {
  console.log(`  ${pass ? "PASS" : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!pass) bad++;
};

async function cookieFor(as) {
  const r = await fetch(`${BASE}/api/dev/mock-signin`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ as }),
  });
  const j = await r.json().catch(() => null);
  return { cookie: (r.headers.getSetCookie?.() ?? []).join("; "), status: r.status, ok: j?.ok };
}

async function api(as, method, path, body) {
  const { cookie } = as ? await cookieFor(as) : { cookie: "" };
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let j = null; try { j = await res.json(); } catch { /* */ }
  return { status: res.status, ok: j?.ok, code: j?.error?.code, message: j?.error?.message, data: j?.data };
}

console.log("=== the new personas sign in ===");
for (const who of ["college", "coordinator", "mentor4", "learner4"]) {
  const r = await cookieFor(who);
  check(`${who} resolves to a seeded profile`, r.ok === true, `${r.status}`);
}

console.log("\n=== the institution ===");
const inst = await api("college", "GET", "/api/institutions");
const durgapur = (inst.data?.institutions ?? []).find((i) => i.name?.includes("Durgapur"));
check("the owner sees Durgapur", Boolean(durgapur), durgapur?.name);
check("it is a college, not a coaching centre", durgapur?.kind === "college", durgapur?.kind);
check("it is VERIFIED — the state Patna cannot show", durgapur?.verified === true,
  `verified=${durgapur?.verified}`);
check("the owner's role is owner", durgapur?.adminRole === "owner", durgapur?.adminRole);
check("it has two batches", durgapur?.cohortCount === 2, `${durgapur?.cohortCount}`);

console.log("\n=== the coordinator is scoped to ONE batch (154) ===");
const asOwner = await api("college", "GET", "/api/cohorts");
const ownerSees = (asOwner.data?.cohorts ?? []).filter((c) => c.institutionName?.includes("Durgapur"));
check("the owner administers both", ownerSees.filter((c) => c.isAdmin).length === 2,
  ownerSees.map((c) => `${c.name}:${c.isAdmin}`).join(" | "));
check("the owner is flagged as owner", ownerSees.every((c) => c.isOwner === true));

const asCoord = await api("coordinator", "GET", "/api/cohorts");
const coordSees = (asCoord.data?.cohorts ?? []);
const fde = coordSees.find((c) => c.cohortId === FDE_BATCH);
const cuet = coordSees.find((c) => c.cohortId === CUET_BATCH);
check("the coordinator administers the placement batch", fde?.isAdmin === true, `isAdmin=${fde?.isAdmin}`);
check("the coordinator is NOT an owner", fde?.isOwner === false, `isOwner=${fde?.isOwner}`);
check("the coordinator does NOT administer the CUET batch",
  !cuet || cuet.isAdmin === false, cuet ? `isAdmin=${cuet.isAdmin}` : "not visible at all");

console.log("\n=== and the server agrees, not just the page ===");
const ownRename = await api("coordinator", "PATCH", `/api/cohorts/${FDE_BATCH}/details`,
  { name: "2026 placement batch — full-stack" });
check("she can edit her own batch", ownRename.ok === true, `${ownRename.status} ${ownRename.code ?? ""}`);

const otherRename = await api("coordinator", "PATCH", `/api/cohorts/${CUET_BATCH}/details`,
  { name: "Renamed by the wrong coordinator" });
check("she CANNOT edit the other batch", otherRename.ok === false,
  `${otherRename.status} ${otherRename.code ?? ""}`);

const promote = await api("coordinator", "POST", `/api/cohorts/${CUET_BATCH}/admins`,
  { userId: "00000000-0000-0000-0000-00000000000a" });
check("she cannot appoint herself to the other batch", promote.ok === false,
  `${promote.status} ${promote.code ?? ""}`);

console.log("\n=== advisory finally has a partner who can take it ===");
const request = (partner) => ({
  kind: "onboarding_readiness",
  title: "Prepare for my first 30 days as a data analyst",
  goal: "I want a plan for my first month so I am useful quickly.",
  contextSummary: "Joining a mid-sized product company next month.",
  preferredPartnerId: partner,
  language: "en", mode: "video", visibility: "selected_partner",
  durationMinutes: 45, budgetMaxPaise: 150000, confidentialityAcknowledged: true,
  timezone: "Asia/Kolkata",
});

const toNeha = await api("learner4", "POST", "/api/advisory", request(NEHA));
check("a request to the FDE partner is ACCEPTED", toNeha.ok === true,
  `${toNeha.status} ${toNeha.code ?? ""} ${(toNeha.message ?? "").slice(0, 60)}`);

const toAnita = await api("learner4", "POST", "/api/advisory", request(ANITA));
check("the identical request to an exam qualifier is refused",
  toAnita.code === "ADVISORY_NOT_OFFERED", `${toAnita.status} ${toAnita.code ?? ""}`);

console.log(`\n=== ${bad === 0 ? "Durgapur is live and behaves" : `${bad} FAILURE(S)`} ===`);
process.exit(bad === 0 ? 0 : 1);
