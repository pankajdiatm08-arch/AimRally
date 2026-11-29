/**
 * ═══════════════════════════════════════════════════════════════════════
 *  START RECORDING, FROM INSIDE THE CLASS (202)
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  WHAT IT PROVES, AND WHAT IT CANNOT. With `LIVE_PROVIDER=jitsi` the
 *      provider's `canRecord` is FALSE — public `meet.jit.si` has no
 *      server-side recorder — so pressing Start cannot make a file appear.
 *      This asserts the part that IS real: who may start, that everyone in
 *      the room is told, that two taps are one recording, and that
 *      `providerCanRecord` reports the truth rather than flattering the
 *      button. A control that claimed capture here would be the exact
 *      defect `index.ts:186` refuses to allow.
 *
 *  ⚠️  BOTH DIRECTIONS ON PERMISSION, because "the owner can start" passes
 *      trivially on a system where everyone can. A learner must be refused
 *      BEFORE the grant and allowed AFTER it, in one run.
 *
 *  Run `npm run dev:pglite` first.
 */
const B = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const CLASS = "11111111-1111-4111-8111-000000000009";   // scheduled, Anita's
const OWNER = "dual";                                    // Anita
const LEARNER = "learner";                               // Ravi, enrolled on it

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
const api = async (who, method, path, body) => {
  const r = await fetch(`${B}${path}`, {
    method, headers: { cookie: await cookieFor(who), "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined, cache: "no-store",
  });
  let json = null;
  try { json = await r.json(); } catch { /* html */ }
  return { status: r.status, json };
};
const ROUTE = `/api/sessions/${CLASS}/live/recording`;
const act = (who, body) => api(who, "POST", ROUTE, body);
const state = (who) => api(who, "GET", ROUTE);

async function setFlag(key, on) {
  const cookie = await cookieFor("admin");
  const patch = (b) => fetch(`${B}/api/admin/flags`, {
    method: "PATCH", headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ key, reason: `recording-control probe: ${key}`, ...b }),
  }).then((r) => r.json());
  await patch({ rollout: on ? "all" : "none" });
  for (const a of ["learner", "mentor", "anonymous"]) await patch({ audience: a, enabled: on });
  await new Promise((r) => setTimeout(r, 600));
}

console.log("\n═══ Start recording in the class ═══\n");

/* ── 1. Off means absent, not merely unclickable ──────────────────────── */
await setFlag("enableLiveRecordingControl", false);
{
  const r = await act(OWNER, { action: "start" });
  ok("with the flag OFF the route refuses",
    r.json?.error?.code === "FEATURE_DISABLED",
    `${r.status} ${JSON.stringify(r.json?.error)}`);
}

await setFlag("enableLiveRecordingControl", true);

/* ── 2. Clean slate: stop anything a previous run left running ────────── */
await act(OWNER, { action: "stop" });

/* ── 3. The owner starts it ───────────────────────────────────────────── */
let recordingId = null;
{
  const r = await act(OWNER, { action: "start" });
  recordingId = r.json?.data?.recordingId ?? null;
  ok("the class owner can start recording",
    [200, 201].includes(r.status) && Boolean(recordingId),
    `${r.status} ${JSON.stringify(r.json?.error)}`);
  ok("…and it is a fresh stretch, not a resumed one",
    r.json?.data?.alreadyRunning === false);
}

/* ── 4. Two taps are ONE recording ────────────────────────────────────── */
{
  const again = await act(OWNER, { action: "start" });
  ok("a second Start returns the same recording rather than opening another",
    again.json?.data?.recordingId === recordingId && again.json?.data?.alreadyRunning === true,
    JSON.stringify(again.json?.data));
}

/* ── 5. Everyone in the room is told, and by whom ─────────────────────── */
{
  const seen = await state(LEARNER);
  const d = seen.json?.data ?? {};
  ok("a learner in the room sees that recording is on", d.recording === true, JSON.stringify(d));
  ok("…and who started it", typeof d.startedByName === "string" && d.startedByName.length > 0,
    `startedByName=${JSON.stringify(d.startedByName)} — a recording nobody was told about is the failure that matters`);
  ok("…and is honestly told the provider cannot capture",
    d.providerCanRecord === false,
    `providerCanRecord=${d.providerCanRecord} — jitsi's canRecord is false, so true here would be a lie`);
  ok("…while not being offered the control", d.canStart === false,
    "an enrolled learner is not a co-teacher");
}

/* ── 6. Ask, and be allowed ───────────────────────────────────────────── */
{
  const refused = await act(LEARNER, { action: "start" });
  ok("a learner cannot start before being granted",
    refused.json?.error?.code === "FORBIDDEN",
    `${refused.status} ${JSON.stringify(refused.json?.error)}`);

  const asked = await act(LEARNER, { action: "request", reason: "I am presenting the second half." });
  ok("a learner in the room may ASK", [200, 201].includes(asked.status),
    `${asked.status} ${JSON.stringify(asked.json?.error)}`);

  const pending = await state(OWNER);
  const reqs = pending.json?.data?.pendingRequests ?? [];
  ok("the owner sees the request", Array.isArray(reqs) && reqs.length > 0,
    JSON.stringify(reqs));

  const me = await api(LEARNER, "GET", "/api/me");
  const learnerId = me.json?.data?.user?.id;
  if (!learnerId) abort("could not resolve the learner's id");

  const granted = await act(OWNER, { action: "grant", userId: learnerId });
  ok("the owner can grant it", granted.status === 200,
    `${granted.status} ${JSON.stringify(granted.json?.error)}`);

  const after = await state(LEARNER);
  ok("…and the learner may now start", after.json?.data?.canStart === true,
    JSON.stringify(after.json?.data?.canStart));

  /* Only the OWNER grants — a granted learner cannot deputise further. */
  const sneaky = await act(LEARNER, { action: "grant", userId: learnerId });
  ok("a granted learner cannot grant to anybody else",
    sneaky.json?.error?.code === "FORBIDDEN" || sneaky.json?.error?.code === "CONFLICT",
    `${sneaky.status} ${JSON.stringify(sneaky.json?.error)}`);
}

/* ── 7. Stop, and stopping twice ──────────────────────────────────────── */
{
  const stopped = await act(OWNER, { action: "stop" });
  ok("the owner can stop it", stopped.status === 200 && stopped.json?.data?.stopped === true,
    `${stopped.status} ${JSON.stringify(stopped.json?.error)}`);

  const again = await act(OWNER, { action: "stop" });
  ok("stopping twice says there is nothing running",
    again.json?.error?.code === "NOT_FOUND",
    `${again.status} ${JSON.stringify(again.json?.error)}`);

  const seen = await state(LEARNER);
  ok("the room no longer shows recording", seen.json?.data?.recording === false,
    JSON.stringify(seen.json?.data?.recording));
}

/* ── put the flag back ────────────────────────────────────────────────── */
await setFlag("enableLiveRecordingControl", false);
console.log("\n  restored enableLiveRecordingControl to OFF (its shipped default)");

console.log(`\n  ${fail === 0 ? "PASS" : "FAIL"} — ${pass} passed, ${fail} failed\n`);
if (findings.length) {
  console.log("  findings:");
  for (const f of findings) console.log(`    · ${f}`);
  console.log("");
}
process.exit(fail === 0 ? 0 : 1);
