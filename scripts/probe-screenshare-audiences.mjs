#!/usr/bin/env node
/**
 * Can an admin allow screen sharing for partners and deny it to learners?
 *
 * Yes — and the capability was already there, in full. Flags carry
 * per-audience columns on top of the master switch, `getConfig()` resolves
 * them against `identity.activeRole`, and the admin console renders a
 * three-state control per audience (on / off / follow the master):
 *
 *   PATCH /api/admin/flags { key, audience: "learner"|"mentor"|"anonymous",
 *                            enabled: true|false|null, reason }
 *
 * `enabled: null` un-pins that audience so it follows the master again.
 * Admin-scoped, a reason is mandatory, and every change is audited.
 *
 * Precedence, per the console's own copy: rollout "off for everyone" beats
 * everything, then a named user override, then "only the people I list",
 * then the audience column, then the master.
 *
 * ⚠️  A RESOLVED FLAG IS NOT THE SAME AS A GRANTED CAPABILITY. Screen
 *     sharing needs three more things after the flag: an interactive (not
 *     receive-only) participant, `mediaMode === "video_audio"`, and a
 *     provider ticket that grants it. Offline the rooms are the in-product
 *     mock provider, which has no video to share over, so
 *     `screenShareAvailable` stays false here whatever the flag says. So
 *     this probe asserts the FLAG resolution per role — the part an admin
 *     controls — and reports the ticket separately rather than pretending
 *     the two are one thing.
 *
 * ⚠️  THIS FILE WAS REWRITTEN AFTER A SHELL ROUND-TRIP DESTROYED IT.
 *     A PowerShell `-replace | Set-Content` double-encoded every em-dash,
 *     and the latin1 repair then stripped them and left a stray leading
 *     byte, so the file stopped parsing. Third time the shell has mangled
 *     non-ASCII in this project. Edit files with the file tools, never by
 *     piping them through PowerShell.
 */
const BASE = process.argv[2] ?? process.env.PROBE_BASE ?? process.env.BASE_URL ?? "http://127.0.0.1:3100";
const KEY = "enableLiveScreenShare";
const LIVE = "11111111-1111-4111-8111-000000000007";

let bad = 0;
const check = (label, pass, detail) => {
  console.log(`  ${pass ? "PASS" : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!pass) bad++;
};

async function cookieFor(as) {
  const r = await fetch(`${BASE}/api/dev/mock-signin`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ as }),
  });
  return (r.headers.getSetCookie?.() ?? []).join("; ");
}
async function api(as, method, path, body) {
  const cookie = as ? await cookieFor(as) : "";
  const res = await fetch(`${BASE}${path}`, {
    method, headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let j = null; try { j = await res.json(); } catch { /* */ }
  return { status: res.status, ok: j?.ok, code: j?.error?.code, message: j?.error?.message, data: j?.data };
}
const patch = (body) => api("admin", "PATCH", "/api/admin/flags",
  { reason: "screen-share audience drive: proving per-role control", ...body });

/**
 * What the app resolves for one persona — polled until it settles.
 *
 * ⚠️  SAMPLING ONCE AFTER A FIXED SLEEP READ ONE SECTION BEHIND. The first
 *     version waited ~3s and took whatever it saw, and every section
 *     reported the PREVIOUS section's values: a change has to get through
 *     the 5s config cache and a CSV reload before it is visible. So it
 *     "proved" the audiences were not independent while they were — and it
 *     would equally have missed the case where they truly were not.
 *
 *     Polling for the expected value cannot invent a pass: if it never
 *     arrives, `converged` is false and the check fails. The elapsed time is
 *     worth reporting on its own — an admin flipping a switch wants to know
 *     whether it takes a second or a minute.
 */
async function awaitResolved(as, key, expected, timeoutMs = 30_000) {
  const t0 = Date.now();
  let last;
  while (Date.now() - t0 < timeoutMs) {
    const cfg = await api(as, "GET", "/api/config");
    last = cfg.data?.flags?.[key];
    if (last === expected) return { value: last, seconds: Math.round((Date.now() - t0) / 1000), converged: true };
    await new Promise((s) => setTimeout(s, 1000));
  }
  return { value: last, seconds: Math.round((Date.now() - t0) / 1000), converged: false };
}

/**
 * ⚠️  THE AUDIENCE FOLLOWS `activeRole`, NOT "WHAT ROLES YOU HOLD".
 *
 *     `getConfig()` keys on `identity.activeRole`, so the dual-role persona
 *     — learner AND verified partner — reads whichever column her CURRENT
 *     role names, and hers is `learner`. Two runs of this probe used her as
 *     "the partner" and both sections returned the learner's value; it
 *     looked like the audiences were not independent. They are. I was
 *     reading the same column twice.
 *
 *     It is also a real product property worth stating plainly: a dual-role
 *     user's screen-sharing permission changes when they switch role, so the
 *     same human can be allowed to share as a partner and denied as a
 *     learner.
 */
const PARTNER = "mentor3";

async function roleOf(as) {
  const me = await api(as, "GET", "/api/me");
  return me.data?.activeRole ?? me.data?.profile?.activeRole ?? "(unknown)";
}
console.log(`personas: ${PARTNER} activeRole=${await roleOf(PARTNER)}, ` +
  `learner activeRole=${await roleOf("learner")}, dual activeRole=${await roleOf("dual")}`);

const before = await api("admin", "GET", "/api/admin/flags");
const found = (before.data?.flags ?? []).find((f) => f.key === KEY);
console.log(`as found: master=${found?.enabled} learner=${found?.learnerEnabled} ` +
  `mentor=${found?.mentorEnabled} anonymous=${found?.anonymousEnabled} ` +
  `rollout=${found?.rollout} isConnected=${found?.isConnected}`);
check("the flag is wired to a reader, so the audience controls are usable",
  found?.isConnected === true, `isConnected=${found?.isConnected}`);

console.log("\n=== only an admin may change an audience ===");
for (const who of ["learner", "dual", null]) {
  const r = await api(who, "PATCH", "/api/admin/flags",
    { key: KEY, audience: "learner", enabled: true, reason: "a non-admin trying to widen screen sharing" });
  check(`${who ?? "anonymous"} cannot set an audience`, r.ok === false, `${r.status} ${r.code}`);
}
const noReason = await api("admin", "PATCH", "/api/admin/flags", { key: KEY, audience: "learner", enabled: true });
check("a change with no reason is refused", noReason.ok === false, `${noReason.status} ${noReason.code}`);

console.log("\n=== partners yes, learners no ===");
/**
 * ⚠️  ROLLOUT FIRST. As found, this flag's rollout is `none` — the emergency
 *     stop, which beats everything including a pinned audience. The first run
 *     set the audiences and left the rollout alone, got false for both, and
 *     reported the audiences as broken. The test has to honour the
 *     precedence in the same order the app applies it.
 */
await patch({ key: KEY, rollout: "all" });
await patch({ key: KEY, audience: "global", enabled: true });
await patch({ key: KEY, audience: "mentor", enabled: true });
await patch({ key: KEY, audience: "learner", enabled: false });

const partnerSees = await awaitResolved(PARTNER, KEY, true);
const learnerSees = await awaitResolved("learner", KEY, false);
check("a partner is allowed", partnerSees.converged, `resolved ${partnerSees.value} after ${partnerSees.seconds}s`);
check("a learner is not", learnerSees.converged, `resolved ${learnerSees.value} after ${learnerSees.seconds}s`);

console.log("\n=== and the other way round ===");
await patch({ key: KEY, audience: "mentor", enabled: false });
await patch({ key: KEY, audience: "learner", enabled: true });
const partnerNow = await awaitResolved(PARTNER, KEY, false);
const learnerNow = await awaitResolved("learner", KEY, true);
check("the two audiences are genuinely independent",
  partnerNow.converged && learnerNow.converged,
  `partner=${partnerNow.value} (${partnerNow.seconds}s), learner=${learnerNow.value} (${learnerNow.seconds}s)`);

console.log("\n=== off for everyone beats both audiences ===");
await patch({ key: KEY, rollout: "none" });
const partnerStopped = await awaitResolved(PARTNER, KEY, false);
const learnerStopped = await awaitResolved("learner", KEY, false);
check("the emergency stop overrides a pinned audience",
  partnerStopped.converged && learnerStopped.converged,
  `partner=${partnerStopped.value} learner=${learnerStopped.value} — the learner audience is still pinned ON underneath`);

console.log("\n=== what the join ticket does with it ===");
await patch({ key: KEY, rollout: "all" });
await patch({ key: KEY, audience: "mentor", enabled: true });
await patch({ key: KEY, audience: "learner", enabled: false });
// The class's OWN partner, not just any mentor: a mentor who is not on the
// class is refused a ticket outright, which says nothing about sharing.
// That is why the previous run printed `undefined` here.
const classPartner = "dual";
const partnerTicket = await api(classPartner, "GET", `/api/sessions/${LIVE}/live`);
const learnerTicket = await api("learner", "GET", `/api/sessions/${LIVE}/live`);
console.log(`  partner ticket (the class's own): mediaMode=${partnerTicket.data?.mediaMode} ` +
  `screenShare=${partnerTicket.data?.screenShareAvailable} receiveOnly=${partnerTicket.data?.receiveOnly}`);
console.log(`  learner ticket: mediaMode=${learnerTicket.data?.mediaMode} ` +
  `screenShare=${learnerTicket.data?.screenShareAvailable} receiveOnly=${learnerTicket.data?.receiveOnly}`);
check("a denied learner is never granted screen publishing",
  learnerTicket.data?.screenShareAvailable !== true, `${learnerTicket.data?.screenShareAvailable}`);
console.log("  note: both tickets are false because this room is the in-product mock provider, " +
  "which grants no screen publishing at all. The flag is necessary but not sufficient, and offline " +
  "it cannot be observed as true. The grant itself is covered in live/provider.test.ts.");

console.log("\n=== restoring ===");
await patch({ key: KEY, audience: "learner", enabled: found?.learnerEnabled ?? null });
await patch({ key: KEY, audience: "mentor", enabled: found?.mentorEnabled ?? null });
await patch({ key: KEY, audience: "anonymous", enabled: found?.anonymousEnabled ?? null });
await patch({ key: KEY, rollout: found?.rollout ?? "all" });
await patch({ key: KEY, audience: "global", enabled: found?.enabled === true });
const after = await api("admin", "GET", "/api/admin/flags");
const now = (after.data?.flags ?? []).find((f) => f.key === KEY);
console.log(`restored to: master=${now?.enabled} learner=${now?.learnerEnabled} ` +
  `mentor=${now?.mentorEnabled} anonymous=${now?.anonymousEnabled} rollout=${now?.rollout}`);
check("left exactly as found",
  now?.enabled === found?.enabled && now?.learnerEnabled === found?.learnerEnabled
  && now?.mentorEnabled === found?.mentorEnabled && now?.rollout === found?.rollout,
  "master/learner/mentor/rollout all match");

console.log(`\n=== ${bad === 0 ? "all clear" : `${bad} FAILURES`} ===`);
