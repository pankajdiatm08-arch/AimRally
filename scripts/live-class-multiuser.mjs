/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  FOUR PEOPLE SIGNED IN AT THE SAME TIME, ON ONE LIVE CLASS, WITH MONEY.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Real Chromium, real Postgres (pglite), real HTTP through the app's own API.
 * Nothing is stubbed and nothing is fabricated.
 *
 * ⚠️  WHY THIS EXISTS WHEN THERE ARE ALREADY 63 UI JOURNEYS.
 *
 *     Every one of those journeys drives ONE persona at a time. It signs in,
 *     acts, asserts, and the next journey replaces the session. So the whole
 *     suite has never once had a learner, a second learner, a mentor, an
 *     institution owner and a staff admin holding LIVE SESSIONS
 *     SIMULTANEOUSLY and acting on the same class.
 *
 *     That matters because the interesting failures are relational: does the
 *     mentor SEE the question the learner just asked; does the second learner
 *     see the answer; does a non-participant get refused while a participant
 *     succeeds on the identical endpoint in the same second; does the
 *     institution owner's view stay their own while four other people are
 *     writing. None of that is observable one persona at a time.
 *
 *     Each actor is a SEPARATE BROWSER CONTEXT — its own cookie jar, its own
 *     storage. API calls go through `context.request`, so they carry that
 *     browser's real cookies rather than a header this script assembled.
 *     A bug that mixed two users' sessions would surface here and nowhere
 *     else in the suite.
 *
 * ⚠️  WHAT THIS CANNOT PROVE: TRUE WRITE CONCURRENCY.
 *
 *     PGlite is single-connection. Two writes fired with `Promise.all` reach
 *     Postgres serialised, so a lost update or a deadlock that a real
 *     multi-connection server would expose stays invisible here. Scenario 15
 *     fires simultaneous writes and asserts the OUTCOME is coherent, which is
 *     worth having — but it is not a concurrency proof and is not claimed as
 *     one. That needs the Supabase QA project.
 *
 * Usage:
 *   npm run dev:pglite          (on PORT=3100)
 *   node scripts/live-class-multiuser.mjs
 */
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3100";

/* ── seeded fixtures, taken from mock-data rather than invented ─────────── */
const LIVE = "11111111-1111-4111-8111-000000000011"; // status `live`, ₹799
const PAID = "11111111-1111-4111-8111-000000000014"; // `scheduled`, ₹1999
const SCHEDULED = "11111111-1111-4111-8111-000000000009"; // `scheduled`, ₹1299

/**
 * `confirmed`, free, with Ravi AND Priya both confirmed on it — so it is the
 * right subject for pre-class Q&A between two learners and the mentor.
 *
 * ⚠️  Q&A IS A PRE-CLASS FEATURE. THE LIVE ROOM HAS ITS OWN SURFACE.
 *
 *     The first version of this script asked questions on the LIVE class and
 *     got `409 SESSION_CLOSED` on every attempt. That is not a defect:
 *     migration 146 states in its own comments that "`live` IS DELIBERATELY
 *     NOT ADDED. Questions during delivery are the live room's chat and pace
 *     signals, which have their own gates in 029." So `ask_question` accepts
 *     `scheduled` and `confirmed` only, and in-class interaction is `/chat`
 *     and `/pulse` — which scenario 11 now drives instead.
 *
 *     ⚠️  AND I NEARLY WROTE A MIGRATION TO "FIX" A NON-BUG. Reading
 *         `ask_question` in **028** — the OLDEST of its three definitions —
 *         showed `<> 'scheduled'`, which really would refuse a confirmed
 *         class. I concluded a defect of a family this repo has already been
 *         bitten by. Testing it over HTTP first returned **201**: migration
 *         **146** had fixed exactly that, 32 migrations earlier. CLAUDE.md
 *         warns about this precise mistake for the flag resolver ("do not
 *         read the resolver from 034, it is the oldest version"); it applies
 *         to every re-declared function.
 */
const CONFIRMED = "11111111-1111-4111-8111-000000000001";

/** Anita runs every seeded class; Ravi/Priya/Sunil are on LIVE and PAID. */
/**
 * A per-run marker, appended to anything the product deduplicates. Asking the
 * same question twice on one class is refused by design, so a constant string
 * would make this test pass exactly once per database and fail after.
 */
const RUN = Date.now().toString(36);

const IDS = {
  learner: "00000000-0000-0000-0000-000000000001", // Ravi
  mentor: "00000000-0000-0000-0000-000000000002", // Anita
  admin: "00000000-0000-0000-0000-000000000003", // Staff Admin
  learner2: "00000000-0000-0000-0000-000000000004", // Priya
  college: "00000000-0000-0000-0000-000000000009", // Ritwik, institution owner
  rahul: "00000000-0000-0000-0000-00000000000d", // ordinary learner, NOT a participant
};

/* ── reporting ─────────────────────────────────────────────────────────── */
let pass = 0;
let fail = 0;
const failures = [];
let scenario = "";

const start = (n, title) => {
  scenario = `${n}. ${title}`;
  console.log(`\n${scenario}`);
};
const ok = (label, cond, detail = "") => {
  if (cond) { pass++; console.log(`   ✓ ${label}`); }
  else {
    fail++;
    console.log(`   ✗ ${label}${detail ? ` — ${detail}` : ""}`);
    failures.push(`${scenario} → ${label}${detail ? ` (${detail})` : ""}`);
  }
};

/* ── actors ────────────────────────────────────────────────────────────── */
/**
 * Label → the persona key `/api/dev/mock-signin` actually accepts.
 *
 * ⚠️  THERE IS NO PERSONA CALLED `mentor`. The first run of this script
 *     assumed there was and died on `422` — the mentor of every seeded class
 *     is **`dual`** (Anita), who is deliberately BOTH a learner and a
 *     verified mentor, because that is the identity model: roles are
 *     memberships, so the same human is both. `mentor2` is the
 *     verification-pending edge case and `mentor3`/`mentor4` are other
 *     tracks — none of them runs these classes.
 *
 *     The labels below are kept human so the scenarios read properly.
 */
const PERSONA = {
  learner: "learner",     // Ravi — learner only
  learner2: "learner2",   // Priya — second learner, on the same classes
  mentor: "dual",         // Anita — runs every seeded class
  college: "college",     // Ritwik — institution owner
  admin: "admin",         // Staff admin
  rahul: "rahul",         // ordinary learner, NOT on these classes
};

const browser = await chromium.launch();
const actors = {};

/**
 * Sign a persona in INSIDE its own browser context.
 *
 * ⚠️  BOTH COOKIES OR NEITHER. `mock_uid` alone yields a response that looks
 *     signed in and 401s on the next request — a trap this repo has already
 *     paid for twice. Going through the browser means the Set-Cookie handling
 *     is the browser's, so we cannot get this subtly wrong by hand.
 */
async function signIn(label) {
  const persona = PERSONA[label];
  if (!persona) throw new Error(`no persona mapped for "${label}"`);

  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on("pageerror", (e) => consoleErrors.push(String(e.message ?? e)));
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });

  const res = await context.request.post(`${BASE}/api/dev/mock-signin`, { data: { as: persona } });
  if (!res.ok()) {
    throw new Error(`mock-signin failed for ${label} (persona "${persona}"): ${res.status()} ` +
      `— valid personas are listed in src/app/api/dev/mock-signin/route.ts`);
  }

  actors[label] = { label, persona, context, page, consoleErrors };
  return actors[label];
}

const api = async (who, method, path, data) => {
  const a = actors[who];
  const res = await a.context.request.fetch(`${BASE}${path}`, {
    method,
    ...(data === undefined ? {} : { data }),
    headers: { "content-type": "application/json" },
  });
  let json = null;
  try { json = await res.json(); } catch { /* some routes answer no body */ }
  return { status: res.status(), json, data: json?.data ?? null, error: json?.error ?? null };
};

/* ── flags ─────────────────────────────────────────────────────────────── */
/**
 * ⚠️  ROLLOUT **AND** ALL THREE AUDIENCES.
 *
 *     `rollout` is the real switch (`enabled` is trigger-derived), and an
 *     audience pinned to an explicit `false` does NOT inherit the master. A
 *     helper that sets only the master tests a door it never opened — which
 *     is exactly how an earlier probe in this repo reported the pre-existing
 *     state as the state it had caused.
 */
const flagBackup = new Map();

async function captureFlags(keys) {
  const res = await api("admin", "GET", "/api/admin/flags");
  for (const row of res.data?.flags ?? []) {
    if (keys.includes(row.key)) {
      flagBackup.set(row.key, {
        rollout: row.rollout ?? (row.enabled ? "all" : "none"),
        learner: row.learnerEnabled ?? null,
        mentor: row.mentorEnabled ?? null,
        anonymous: row.anonymousEnabled ?? null,
      });
    }
  }
}

async function setFlag(key, on) {
  const reason = "live-class multi-actor run";
  const calls = [
    api("admin", "PATCH", "/api/admin/flags", { key, rollout: on ? "all" : "none", reason }),
    ...["learner", "mentor", "anonymous"].map((audience) =>
      api("admin", "PATCH", "/api/admin/flags", { key, audience, enabled: on, reason })),
  ];
  const results = [];
  for (const c of calls) results.push(await c);
  const bad = results.filter((r) => r.status !== 200);
  if (bad.length) throw new Error(`flag ${key}: ${results.map((r) => r.status).join(",")}`);
}

async function restoreFlags() {
  const reason = "live-class multi-actor restore";
  let restored = 0;
  for (const [key, want] of flagBackup) {
    await api("admin", "PATCH", "/api/admin/flags", { key, rollout: want.rollout, reason });
    for (const audience of ["learner", "mentor", "anonymous"]) {
      await api("admin", "PATCH", "/api/admin/flags", { key, audience, enabled: want[audience], reason });
    }
    restored++;
  }
  return restored;
}

const NEEDED = [
  "enableLiveSessions", "enableSessionQuestions", "enableRecordings",
  "enablePayments", "enableRefunds", "enableLiveScreenShare",
  "enableLiveVideo", "enableLiveAudio",
  // Added after the first run: without these the join-request handshake and
  // the in-class surfaces answer 403, which reads exactly like a refusal.
  "enableLateJoinRequests", "enableSessionChat", "enableLivePulse",
  // Captured for restore, and toggled ON only inside scenario 11c. It must
  // start OFF, which is the point of the first half of that scenario.
  "enableSingleDeviceLiveJoin",
];

/* ═══════════════════════════════════════════════════════════════════════ */

console.log(`\n  base    ${BASE}`);
console.log(`  actors  learner (Ravi) · learner2 (Priya) · mentor (Anita) · college (Ritwik) · admin · rahul`);
console.log(`  class   ${LIVE} (live)  ·  ${PAID} (paid, scheduled)`);

for (const who of ["learner", "learner2", "mentor", "college", "admin", "rahul"]) {
  await signIn(who);
}

/**
 * ⚠️  ANITA HOLDS BOTH ROLES, SO HER ACTIVE ROLE HAS TO BE CHOSEN.
 *
 *     Roles are memberships, not a column — `dual` is genuinely a learner AND
 *     a verified mentor. Ownership checks like "is this your class" are
 *     id-based and work either way, but any route behind
 *     `requireRole(["mentor"])` reads the ACTIVE role, which defaults to
 *     whichever membership comes back first. Switching explicitly means a
 *     refusal in this run is a real refusal and not an accident of ordering.
 *
 *     The cookie is only ever a hint — every guard re-validates it against
 *     `role_memberships` — so this cannot grant anything she does not hold.
 */
{
  const switched = await api("mentor", "POST", "/api/roles/switch", { role: "mentor" });
  if (switched.status !== 200) {
    throw new Error(`could not switch Anita to her mentor role: ${switched.status} ` +
      JSON.stringify(switched.error ?? {}));
  }
  const me = await api("mentor", "GET", "/api/me");
  const active = me.data?.identity?.activeRole ?? me.data?.activeRole ?? me.data?.user?.activeRole;
  console.log(`  mentor  Anita active role: ${active ?? "(not reported)"}`);
}

await captureFlags(NEEDED);
for (const key of NEEDED) {
  // `enableSingleDeviceLiveJoin` is the one flag NOT opened here — scenario
  // 11c asserts it is off by default, then switches it on itself.
  if (key === "enableSingleDeviceLiveJoin") continue;
  await setFlag(key, true);
}
console.log(`  flags   ${NEEDED.length} opened, ${flagBackup.size} captured for restore`);

/**
 * ⚠️  THIS RUN NEEDS A FRESHLY BOOTED SERVER, AND SAYS SO RATHER THAN
 *     REPORTING PHANTOM DEFECTS.
 *
 *     The scenarios below are DESTRUCTIVE by design: scenario 17 cancels a
 *     class and 18 completes one. Under `DB_DRIVER=pglite` the database lives
 *     in the server process, so a second run against the same server starts
 *     with a completed live class and a cancelled scheduled one — and then
 *     reports `SESSION_CLOSED` opening the room, `SESSION_CANCELLED`
 *     cancelling, and `ROOM_NOT_OPEN` closing. That is exactly what happened
 *     on the second run of this script, and every one of those reads like a
 *     product failure while being nothing but leftover state.
 *
 *     So the preconditions are checked and NAMED. A polluted database is an
 *     operator error with a one-line fix; a silent pass or an unexplained
 *     failure is a wasted investigation.
 */
{
  const want = [
    [LIVE, "live", "the live-room scenarios"],
    [SCHEDULED, "scheduled", "the join-window and cancellation scenarios"],
    [CONFIRMED, "confirmed", "the pre-class Q&A scenarios"],
    [PAID, "scheduled", "the checkout and refund scenarios"],
  ];
  const wrong = [];
  for (const [id, expected, why] of want) {
    const res = await api("mentor", "GET", `/api/sessions/${id}`);
    const status = res.data?.session?.status ?? res.data?.status ?? `http ${res.status}`;
    if (status !== expected) wrong.push(`  ${id.slice(-4)} is "${status}", ${why} need "${expected}"`);
  }
  if (wrong.length) {
    console.log(`\n  ✗ THE DATABASE IS NOT IN ITS SEEDED STATE:\n${wrong.join("\n")}`);
    console.log(`\n  This script cancels and completes classes, and pglite keeps its database`);
    console.log(`  inside the server process — so it needs a freshly booted server:`);
    console.log(`\n      node scripts/dev-stop.mjs 3100`);
    console.log(`      PORT=3100 npm run dev:pglite`);
    console.log(`      npm run multiuser\n`);
    await restoreFlags().catch(() => undefined);
    await browser.close();
    process.exit(2);
  }
  console.log(`  state   all four classes are in their seeded status\n`);
}

try {
  /* ─────────────────────────────────────────────────────────────────────── */
  start(1, "Six people are signed in at once, and each session is genuinely their own");
  {
    const seen = {};
    for (const who of ["learner", "learner2", "mentor", "college", "admin", "rahul"]) {
      const me = await api(who, "GET", "/api/me");
      seen[who] = me.data?.user?.id ?? null;
      ok(`${who} is authenticated`, me.status === 200, `got ${me.status}`);
    }
    // The assertion that matters: six DISTINCT ids, live simultaneously.
    const ids = Object.values(seen).filter(Boolean);
    ok("all six resolve to different user ids", new Set(ids).size === 6, JSON.stringify(seen));
    ok("the learner really is Ravi", seen.learner === IDS.learner, String(seen.learner));
    ok("the mentor really is Anita", seen.mentor === IDS.mentor, String(seen.mentor));
  }

  /* ─────────────────────────────────────────────────────────────────────── */
  start(2, "Only the mentor can open the live room");
  {
    const byLearner = await api("learner", "POST", `/api/sessions/${LIVE}/live`);
    ok("a learner is refused (403)", byLearner.status === 403, `got ${byLearner.status}`);

    const byMentor = await api("mentor", "POST", `/api/sessions/${LIVE}/live`);
    ok("the mentor opens it", byMentor.status === 200 || byMentor.status === 201 || byMentor.status === 202,
      `got ${byMentor.status} ${JSON.stringify(byMentor.error ?? {})}`);
  }

  /* ─────────────────────────────────────────────────────────────────────── */
  start(3, "Two learners and the mentor hold join tickets for the same room at the same time");
  {
    const [t1, t2, tm] = await Promise.all([
      api("learner", "GET", `/api/sessions/${LIVE}/live`),
      api("learner2", "GET", `/api/sessions/${LIVE}/live`),
      api("mentor", "GET", `/api/sessions/${LIVE}/live`),
    ]);
    ok("learner has a ticket", t1.status === 200, `got ${t1.status}`);
    ok("learner2 has a ticket", t2.status === 200, `got ${t2.status}`);
    ok("mentor has a ticket", tm.status === 200, `got ${tm.status}`);
    ok("the room is open for everyone", [t1, t2, tm].every((t) => t.data?.open === true),
      JSON.stringify([t1.data?.open, t2.data?.open, tm.data?.open]));
    // The role must not be a client-side claim: the server decides.
    ok("only the mentor's ticket says isMentor", tm.data?.isMentor === true
      && t1.data?.isMentor === false && t2.data?.isMentor === false,
      JSON.stringify({ mentor: tm.data?.isMentor, l1: t1.data?.isMentor, l2: t2.data?.isMentor }));
  }

  /* ─────────────────────────────────────────────────────────────────────── */
  start(4, "A stranger cannot get into the room, while participants are inside it");
  {
    const stranger = await api("rahul", "GET", `/api/sessions/${LIVE}/live`);
    ok("a non-participant is refused", stranger.status === 403, `got ${stranger.status}`);
    ok("…with a reason, not a 500", stranger.error?.code === "NOT_A_PARTICIPANT",
      JSON.stringify(stranger.error ?? {}));
  }

  /* ─────────────────────────────────────────────────────────────────────── */
  start(5, "Screen share is decided by the server, per participant");
  {
    const [tm, t1] = await Promise.all([
      api("mentor", "GET", `/api/sessions/${LIVE}/live`),
      api("learner", "GET", `/api/sessions/${LIVE}/live`),
    ]);
    ok("the mentor is told whether screen share is available",
      typeof tm.data?.screenShareAvailable === "boolean", JSON.stringify(tm.data?.screenShareAvailable));
    ok("so is the learner", typeof t1.data?.screenShareAvailable === "boolean");
    // Not asserting mentor-true/learner-false: that is an audience decision
    // owned by the flag, and `probe:screenshare` covers the matrix. What must
    // hold here is that the SERVER states it for each caller.
    ok("the media mode is server-stated", typeof tm.data?.mediaMode === "string",
      String(tm.data?.mediaMode));
  }

  /* ─────────────────────────────────────────────────────────────────────── */
  let questionId = null;
  start(6, "A learner asks a question and the mentor sees it — the relational case");
  {
    /**
     * ⚠️  UNIQUE PER RUN. A FIXED BODY GETS `409 DUPLICATE_QUESTION` THE
     *     SECOND TIME, WHICH READS AS THE FEATURE BEING BROKEN.
     *
     *     The product refuses a repeat of the same question on the same class
     *     — correctly, it is the cheapest spam vector. A test that asks a
     *     constant string therefore passes once per database and fails
     *     forever after, and the failure names the wrong culprit.
     */
    const asked = await api("learner", "POST", `/api/sessions/${CONFIRMED}/questions`,
      { body: `How do we pace section two under time pressure? (${RUN})`, anonymous: false });
    ok("the question is accepted", asked.status === 201, `got ${asked.status} ${JSON.stringify(asked.error ?? {})}`);
    questionId = asked.data?.questionId ?? null;
    ok("…and has an id", Boolean(questionId));

    // The mentor's OWN session reads it. This is the assertion one-persona
    // journeys cannot make.
    const asMentor = await api("mentor", "GET", `/api/sessions/${CONFIRMED}/questions`);
    const found = (asMentor.data?.questions ?? []).some((q) => q.id === questionId);
    ok("the mentor sees it in their own session", found,
      `${(asMentor.data?.questions ?? []).length} question(s) visible`);
  }

  /* ─────────────────────────────────────────────────────────────────────── */
  start(7, "The second learner upvotes it while the first is still connected");
  {
    const voted = await api("learner2", "PATCH", `/api/sessions/${CONFIRMED}/questions`,
      { questionId, voted: true });
    ok("the vote is recorded", voted.status === 200, `got ${voted.status} ${JSON.stringify(voted.error ?? {})}`);

    // Idempotent in intent: the same state twice must not double-count.
    const again = await api("learner2", "PATCH", `/api/sessions/${CONFIRMED}/questions`,
      { questionId, voted: true });
    ok("voting the same way twice is not a second vote", again.status === 200, `got ${again.status}`);
  }

  /* ─────────────────────────────────────────────────────────────────────── */
  start(8, "The mentor answers, and BOTH learners see the answer");
  {
    const answered = await api("mentor", "PUT", `/api/sessions/${CONFIRMED}/questions`,
      { questionId, answer: "Bank the first eight, then commit — do not re-read." });
    ok("the mentor may answer", answered.status === 200, `got ${answered.status} ${JSON.stringify(answered.error ?? {})}`);

    const [q1, q2] = await Promise.all([
      api("learner", "GET", `/api/sessions/${CONFIRMED}/questions`),
      api("learner2", "GET", `/api/sessions/${CONFIRMED}/questions`),
    ]);
    const answeredFor = (r) => {
      const row = (r.data?.questions ?? []).find((q) => q.id === questionId);
      return Boolean(row && (row.answer ?? row.answerBody ?? row.answeredAt));
    };
    ok("learner sees the answer", answeredFor(q1));
    ok("learner2 sees the same answer", answeredFor(q2));
  }

  /* ─────────────────────────────────────────────────────────────────────── */
  start(9, "A learner cannot answer, and a stranger cannot ask");
  {
    const learnerAnswers = await api("learner", "PUT", `/api/sessions/${CONFIRMED}/questions`,
      { questionId, answer: "I will just answer my own question then." });
    ok("a learner answering is refused", learnerAnswers.status >= 400,
      `got ${learnerAnswers.status}`);

    const strangerAsks = await api("rahul", "POST", `/api/sessions/${CONFIRMED}/questions`,
      { body: "Can I ask something about a class I am not on?", anonymous: false });
    ok("a non-participant asking is refused", strangerAsks.status >= 400,
      `got ${strangerAsks.status}`);
  }

  /* ─────────────────────────────────────────────────────────────────────── */
  start(10, "Presence: both learners heartbeat, and time present accrues");
  {
    const [h1, h2] = await Promise.all([
      api("learner", "PATCH", `/api/sessions/${LIVE}/live`),
      api("learner2", "PATCH", `/api/sessions/${LIVE}/live`),
    ]);
    ok("learner heartbeat accepted", h1.status === 200, `got ${h1.status}`);
    ok("learner2 heartbeat accepted", h2.status === 200, `got ${h2.status}`);
    ok("presence is a number for both",
      typeof h1.data?.secondsPresent === "number" && typeof h2.data?.secondsPresent === "number",
      JSON.stringify([h1.data?.secondsPresent, h2.data?.secondsPresent]));
  }

  /* ─────────────────────────────────────────────────────────────────────── */
  start(11, "In the live room: a learner speaks up, the mentor sees it, a stranger cannot");
  {
    /**
     * This is what "asking in a live class" actually is. Pre-class Q&A is a
     * different feature on a different status (see the CONFIRMED note above),
     * so driving `/questions` here would only ever prove that 146 refuses it.
     */
    const sent = await api("learner", "POST", `/api/sessions/${LIVE}/chat`,
      { body: "Could you slow down on the second worked example?" });
    ok("a learner can speak in the live room", sent.status === 200 || sent.status === 201,
      `got ${sent.status} ${JSON.stringify(sent.error ?? {})}`);

    // The relational assertion: the mentor's own session reads it.
    const asMentor = await api("mentor", "GET", `/api/sessions/${LIVE}/chat`);
    ok("the mentor can read the room", asMentor.status === 200, `got ${asMentor.status}`);
    const msgs = asMentor.data?.messages ?? asMentor.data ?? [];
    ok("the mentor sees what the learner just said",
      Array.isArray(msgs) && msgs.some((m) => /slow down on the second/.test(m.body ?? "")),
      `${Array.isArray(msgs) ? msgs.length : "non-array"} message(s)`);

    const bySecondLearner = await api("learner2", "GET", `/api/sessions/${LIVE}/chat`);
    const msgs2 = bySecondLearner.data?.messages ?? bySecondLearner.data ?? [];
    ok("the other learner sees it too",
      Array.isArray(msgs2) && msgs2.some((m) => /slow down on the second/.test(m.body ?? "")));

    /**
     * ⚠️  THE STRANGER GETS 200 AND ZERO ROWS. THAT IS RLS WORKING, NOT A
     *     MISSING GUARD — AND ASSERTING `>= 400` HERE WAS TESTING THE WRONG
     *     MECHANISM.
     *
     *     The route has no participant check of its own by design: the read
     *     goes through `liveDelivery.chat(id)` and Postgres filters rows the
     *     caller may not see (rule 3, default deny then grant). So a
     *     non-participant is handed an empty list rather than a refusal.
     *
     *     Content is therefore the assertion worth making, and it is stronger
     *     than a status check: it fails if RLS ever hands over one row.
     */
    const byStranger = await api("rahul", "GET", `/api/sessions/${LIVE}/chat`);
    const strangerMsgs = byStranger.data?.messages ?? [];
    ok("a non-participant is handed NONE of the room's messages",
      Array.isArray(strangerMsgs) && strangerMsgs.length === 0,
      `${Array.isArray(strangerMsgs) ? strangerMsgs.length : "non-array"} message(s) leaked`);

    const strangerWrites = await api("rahul", "POST", `/api/sessions/${LIVE}/chat`,
      { body: "I am not on this class and should not be able to say this." });
    ok("…and cannot post into it", strangerWrites.status >= 400, `got ${strangerWrites.status}`);

    // Pace signal — the other half of in-class interaction (029).
    const pulse = await api("learner", "PUT", `/api/sessions/${LIVE}/pulse`, { signal: "too_fast" });
    ok("a learner can send a pace signal", pulse.status < 500,
      `got ${pulse.status} ${JSON.stringify(pulse.error ?? {})}`);
    const asMentorPulse = await api("mentor", "GET", `/api/sessions/${LIVE}/pulse`);
    ok("the mentor can read the pace signals", asMentorPulse.status === 200,
      `got ${asMentorPulse.status}`);
  }

  start("11c", "One login, two devices — allowed by default, refused when the guardrail is on");
  {
    /**
     * The owner's decision, encoded as a test: sharing a login is PERMITTED
     * at launch to spread the product, and the guardrail exists to be
     * switched on later. So both halves are asserted — that it is open now,
     * and that the switch genuinely works — because a guardrail nobody has
     * ever exercised is not a guardrail.
     */
    /**
     * ⚠️  `learner3` (SUNIL), NOT `learner` — AND THAT IS NOT ARBITRARY.
     *
     *     Ravi's actor context has ALREADY claimed a device by this point:
     *     every earlier scenario called `GET /live` as him, and the route
     *     sets the device cookie. Adding a phone and a laptop would give him
     *     three live devices, so `extraDevices` reads 2 and the guardrail
     *     refuses everything — which is correct behaviour and useless as a
     *     two-device test. The first run of this scenario asserted "exactly
     *     one extra device" against a genuine count of two and blamed the
     *     product.
     *
     *     Sunil is a seeded participant of this class who has not been signed
     *     in during this run, so he starts with no claim at all.
     */
    const device = async (label) => {
      const ctx = await browser.newContext();
      const signed = await ctx.request.post(`${BASE}/api/dev/mock-signin`, { data: { as: "learner3" } });
      if (!signed.ok()) throw new Error(`${label}: signin ${signed.status()}`);
      return {
        label,
        ticket: async () => {
          const r = await ctx.request.get(`${BASE}/api/sessions/${LIVE}/live`);
          let j = null; try { j = await r.json(); } catch { /* no body */ }
          return { status: r.status(), data: j?.data ?? null, error: j?.error ?? null };
        },
        close: () => ctx.close(),
      };
    };

    /**
     * Baseline BEFORE Sunil's two devices exist. Other actors legitimately
     * hold devices by now, so every count below is asserted as a DELTA —
     * absolute numbers here would encode the order of earlier scenarios.
     */
    const baseline = await api("mentor", "GET", `/api/sessions/${LIVE}/devices`);
    ok("the mentor can read the device count", baseline.status === 200,
      `got ${baseline.status} ${JSON.stringify(baseline.error ?? {})}`);
    const base = baseline.data ?? {};

    const phone = await device("phone");
    const laptop = await device("laptop");

    const t1 = await phone.ticket();
    const t2 = await laptop.ticket();
    ok("with the guardrail OFF, the first device joins", t1.status === 200, `got ${t1.status}`);
    ok("…and so does the second, on the same login", t2.status === 200, `got ${t2.status}`);
    ok("…and neither is told a limit applies",
      t1.data?.deviceLimit === false && t2.data?.deviceLimit === false,
      JSON.stringify([t1.data?.deviceLimit, t2.data?.deviceLimit]));

    /**
     * ⚠️  READ HERE, NOT AT THE END OF THE SCENARIO. THE LATER STEPS CREATE
     *     MORE DEVICES AND THE ARITHMETIC STOPS MEANING ANYTHING.
     *
     *     Measured at the end, the delta was +3 devices rather than +2,
     *     because the flag-off step opens a further browser to prove a new
     *     device is admitted again. That is the scenario doing its job, and it
     *     made the count assertion look wrong. Two devices for one learner is
     *     the fact worth pinning, so it is pinned at the moment exactly two
     *     exist.
     */
    const summary = await api("mentor", "GET", `/api/sessions/${LIVE}/devices`);
    const now = summary.data ?? {};
    ok("Sunil's two devices add exactly ONE extra device",
      now.extraDevices === (base.extraDevices ?? 0) + 1,
      `${base.extraDevices} -> ${now.extraDevices}`);
    ok("…counted as two devices but one more learner",
      now.learnerDevicesPresent === (base.learnerDevicesPresent ?? 0) + 2
      && now.learnersPresent === (base.learnersPresent ?? 0) + 1,
      `${JSON.stringify(base)} -> ${JSON.stringify(now)}`);

    await setFlag("enableSingleDeviceLiveJoin", true);

    /**
     * ⚠️  SWITCHING THE GUARDRAIL ON DOES NOT EVICT ANYBODY ALREADY IN THE
     *     ROOM. IT REFUSES THE NEXT NEW DEVICE.
     *
     *     Discovered by this assertion failing: after enabling the flag, the
     *     phone still joined with 200. That is correct — it already held a
     *     fresh claim, and "an existing holder keeps its seat" is the rule
     *     that stops two devices locking each other out. Throwing learners
     *     out of a class in progress because an operator flipped a switch
     *     would be hostile, and the switch is meant to change what happens
     *     next, not to punish people mid-lesson.
     *
     *     So the refusal has to be demonstrated with a device that has never
     *     been seen — a THIRD browser, which is what somebody sharing their
     *     login would actually be.
     */
    const stillIn = await Promise.all([phone.ticket(), laptop.ticket()]);
    ok("with it ON, devices already in the room are not evicted",
      stillIn.every((t) => t.status === 200), stillIn.map((t) => t.status).join(","));
    ok("…and they are told the limit is now active",
      stillIn.every((t) => t.data?.deviceLimit === true),
      JSON.stringify(stillIn.map((t) => t.data?.deviceLimit)));

    const shared = await device("a friend's laptop");
    const refused = await shared.ticket();
    ok("…but a NEW device on the same login is refused", refused.status === 409,
      `got ${refused.status}`);
    ok("…with a code the UI can act on", refused.error?.code === "DEVICE_LIMIT_REACHED",
      JSON.stringify(refused.error ?? {}));
    await shared.close();

    // The mentor must never be limited: running the room from a laptop while
    // watching chat on a phone is normal, and refusing the person delivering
    // the class is the one outcome nobody would accept.
    const mentorStill = await api("mentor", "GET", `/api/sessions/${LIVE}/live`);
    ok("the mentor is exempt from the limit", mentorStill.status === 200,
      `got ${mentorStill.status}`);

    await setFlag("enableSingleDeviceLiveJoin", false);
    const reopened = await device("a friend's laptop, again");
    const reopenedTicket = await reopened.ticket();
    ok("switching it back off lets a new device in again", reopenedTicket.status === 200,
      `got ${reopenedTicket.status}`);
    await reopened.close();

    /**
     * The measurement, which is the half that should come first: how many
     * devices against how many learners. Both of Ravi's devices are now
     * beating, so exactly one extra device should be reported.
     */
    /**
     * The objections raised against this count, asserted rather than assumed.
     * Each one, if unhandled, would make an honest class look shared.
     */
    const settled = await api("mentor", "GET", `/api/sessions/${LIVE}/devices`);
    const extraBefore = settled.data?.extraDevices;

    // (2) The mentor is in the room, on more than one context — the `api()`
    //     request context and the page context are separate browsers.
    await actors.mentor.page.goto(`${BASE}/sessions/${LIVE}`, { waitUntil: "domcontentloaded" });
    const afterMentorDevice = await api("mentor", "GET", `/api/sessions/${LIVE}/devices`);
    ok("the mentor's own devices never count as sharing",
      afterMentorDevice.data?.extraDevices === extraBefore,
      `${extraBefore} -> ${afterMentorDevice.data?.extraDevices}`);

    // (3) A moderator or any non-participant is never recorded at all.
    await api("rahul", "GET", `/api/sessions/${LIVE}/live`).catch(() => undefined);
    const afterStranger = await api("mentor", "GET", `/api/sessions/${LIVE}/devices`);
    ok("a non-participant cannot inflate the count",
      afterStranger.data?.extraDevices === extraBefore,
      `${extraBefore} -> ${afterStranger.data?.extraDevices}`);

    // And a learner must not be able to see how many devices their
    // classmates are on.
    const byLearner = await api("learner", "GET", `/api/sessions/${LIVE}/devices`);
    ok("a learner cannot read the device count", byLearner.status >= 400,
      `got ${byLearner.status}`);

    await phone.close();
    await laptop.close();
  }

  start("11b", "Recording is the mentor's, not a learner's");
  {
    const learnerReads = await api("learner", "GET", `/api/sessions/${LIVE}/recording`);
    const mentorReads = await api("mentor", "GET", `/api/sessions/${LIVE}/recording`);
    ok("the mentor can read the recording state", mentorReads.status === 200,
      `got ${mentorReads.status} ${JSON.stringify(mentorReads.error ?? {})}`);
    ok("a learner's read is answered deliberately, not with a 500",
      learnerReads.status < 500, `got ${learnerReads.status}`);

    const strangerUploads = await api("rahul", "POST", `/api/sessions/${LIVE}/recording/uploads`, {});
    ok("a stranger cannot start an upload", strangerUploads.status >= 400,
      `got ${strangerUploads.status}`);
  }

  /* ─────────────────────────────────────────────────────────────────────── */
  start(12, "Request to join, then the mentor decides — a two-actor handshake");
  {
    /**
     * ⚠️  A JOIN REQUEST NEEDS A WINDOW THE MENTOR HAS OPENED. The first run
     *     of this script skipped that and read the resulting `403` as a
     *     product refusal. It was not: `submit_join_request` (043, redeclared
     *     in 125) requires `enableLateJoinRequests` for the caller AND a
     *     `session_join_windows` row whose open/close times bracket `now()`.
     *     With no window it raises `WINDOW_CLOSED`; with the flag off,
     *     `FEATURE_DISABLED` — and both surface as 403.
     *
     *     `manual` mode is used deliberately: `auto` admits immediately, so
     *     there would be no decision for the mentor to make and the handshake
     *     this scenario exists to test would not happen.
     */
    const opened = await api("mentor", "POST", `/api/sessions/${SCHEDULED}/join-window`, {
      mode: "manual",
      opensAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      closesAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    });
    ok("the mentor opens a manual join window", opened.status === 200,
      `got ${opened.status} ${JSON.stringify(opened.error ?? {})}`);

    const byLearner = await api("rahul", "POST", `/api/sessions/${SCHEDULED}/join-window`, {
      mode: "auto",
    });
    ok("a learner cannot open a window on someone else's class", byLearner.status >= 400,
      `got ${byLearner.status}`);

    const requested = await api("rahul", "POST", `/api/sessions/${SCHEDULED}/join-requests`);
    ok("the request is queued for the mentor (202)", requested.status === 202,
      `got ${requested.status} ${JSON.stringify(requested.error ?? {})}`);

    const queue = await api("mentor", "GET", `/api/sessions/${SCHEDULED}/join-requests`);
    ok("the mentor can read the queue", queue.status === 200, `got ${queue.status}`);

    const rows = queue.data?.requests ?? queue.data ?? [];
    const mine = Array.isArray(rows) ? rows.find((r) => r.learnerId === IDS.rahul || r.userId === IDS.rahul) : null;

    if (mine?.id) {
      const decided = await api("mentor", "POST", `/api/sessions/${SCHEDULED}/join-requests/decide`,
        { requestId: mine.id, decision: "approve", reason: "multi-actor run" });
      ok("the mentor's decision is accepted", decided.status === 200,
        `got ${decided.status} ${JSON.stringify(decided.error ?? {})}`);

      const stranger = await api("rahul", "POST", `/api/sessions/${SCHEDULED}/join-requests/decide`,
        { requestId: mine.id, decision: "approve", reason: "deciding my own request" });
      ok("a learner cannot decide their own request", stranger.status >= 400, `got ${stranger.status}`);
    } else {
      // Not a silent skip: say what was observed, so a real regression here
      // cannot hide behind "no request found".
      ok("a request row exists to decide on", false,
        `queue returned ${Array.isArray(rows) ? rows.length : "non-array"}; request status was ${requested.status}`);
    }
  }

  /* ─────────────────────────────────────────────────────────────────────── */
  let orderId = null;
  start(13, "Priya pays for a class while everyone else is mid-session");
  {
    const checkout = await api("learner2", "POST", "/api/payments/checkout", { sessionId: PAID });
    ok("checkout is accepted", checkout.status === 201,
      `got ${checkout.status} ${JSON.stringify(checkout.error ?? {})}`);
    orderId = checkout.data?.orderId ?? checkout.data?.order?.id ?? null;
    ok("…and returns an order id", Boolean(orderId), JSON.stringify(checkout.data ?? {}));

    const amount = checkout.data?.amountPaise ?? checkout.data?.order?.amountPaise;
    if (amount !== undefined) {
      // Rule 1. A float here is a rounding loss at scale.
      ok("the amount is integer paise", Number.isInteger(amount), String(amount));
      ok("…and matches the seeded ₹1999 price", amount === 199900, String(amount));
    }

    // Rule 2: idempotent. A double click must not create a second order.
    const twice = await api("learner2", "POST", "/api/payments/checkout", { sessionId: PAID });
    if (twice.status === 429) {
      ok("a repeat is rate-limited rather than duplicated", true);
    } else {
      const secondId = twice.data?.orderId ?? twice.data?.order?.id ?? null;
      ok("a repeat returns the SAME order, not a second one", secondId === orderId,
        `first ${orderId}, second ${secondId}`);
    }

    // And it must be hers alone.
    const ravisView = await api("learner", "GET", "/api/orders");
    const rows = ravisView.data?.orders ?? ravisView.data ?? [];
    const leaked = Array.isArray(rows) && rows.some((o) => o.id === orderId);
    ok("Ravi is not handed Priya's order", !leaked);
  }

  /* ─────────────────────────────────────────────────────────────────────── */
  start(14, "Refund: quote, then request, then prove it did not double-refund");
  {
    if (!orderId) {
      ok("an order exists to refund", false, "checkout did not yield an order id");
    } else {
      const quote = await api("learner2", "POST", "/api/payments/refund-quote",
        { orderId, // `learner_withdrawal`, not `learner_withdrew` — the first run guessed the
// verb form and got a 422 that helpfully listed all eight legal values.
situation: "learner_withdrawal" });
      ok("a quote is produced", quote.status === 200 || quote.status === 201,
        `got ${quote.status} ${JSON.stringify(quote.error ?? {})}`);

      const quoted = quote.data?.refundPaise ?? quote.data?.amountPaise ?? quote.data?.quote?.refundPaise;
      if (quoted !== undefined) {
        ok("the quote is integer paise", Number.isInteger(quoted), String(quoted));
        ok("…and never exceeds what was paid", quoted <= 199900, String(quoted));
      }

      const amount = Number.isInteger(quoted) && quoted > 0 ? quoted : 100;
      const first = await api("learner2", "POST", "/api/payments/refund",
        { orderId, amountPaise: amount, reason: "multi-actor run: learner withdrew" });
      ok("the refund request is answered deliberately", first.status < 500,
        `got ${first.status} ${JSON.stringify(first.error ?? {})}`);

      // Rule 2 again, on the way out. The same request twice must not pay twice.
      const second = await api("learner2", "POST", "/api/payments/refund",
        { orderId, amountPaise: amount, reason: "multi-actor run: learner withdrew" });
      ok("a repeated refund does not create a second one",
        second.status >= 400 || JSON.stringify(second.data) === JSON.stringify(first.data),
        `first ${first.status}, second ${second.status}`);

      const byStranger = await api("rahul", "POST", "/api/payments/refund",
        { orderId, amountPaise: amount, reason: "refunding somebody else's order" });
      ok("a stranger cannot refund another learner's order", byStranger.status >= 400,
        `got ${byStranger.status}`);
    }
  }

  /* ─────────────────────────────────────────────────────────────────────── */
  start(15, "Simultaneous writes from four actors leave a coherent result");
  {
    /**
     * ⚠️  NOT A CONCURRENCY PROOF. PGlite is single-connection, so these
     *     arrive serialised. What is asserted is that four different people
     *     writing to the same class in the same instant all get a definite,
     *     non-500 answer and the class is still readable afterwards.
     */
    const results = await Promise.all([
      api("learner", "POST", `/api/sessions/${CONFIRMED}/questions`, { body: `Simultaneous question from Ravi (${RUN})`, anonymous: false }),
      api("learner2", "POST", `/api/sessions/${CONFIRMED}/questions`, { body: `Simultaneous question from Priya (${RUN})`, anonymous: true }),
      api("learner", "PATCH", `/api/sessions/${LIVE}/live`),
      api("mentor", "PATCH", `/api/sessions/${LIVE}/live`),
    ]);
    ok("no simultaneous write produced a 500", results.every((r) => r.status < 500),
      results.map((r) => r.status).join(","));

    const after = await api("mentor", "GET", `/api/sessions/${CONFIRMED}/questions`);
    ok("the class is still readable afterwards", after.status === 200, `got ${after.status}`);
    ok("both simultaneous questions landed",
      (after.data?.questions ?? []).filter((q) => /^Simultaneous question/.test(q.body ?? "")).length === 2,
      `${(after.data?.questions ?? []).length} total`);

    const anon = (after.data?.questions ?? []).find((q) => /Priya/.test(q.body ?? ""));
    if (anon) {
      // The projection must blank the asker on an anonymous question — the
      // route never sees `asked_by` for one, so it cannot leak it.
      ok("the anonymous question does not carry its asker",
        !anon.askedBy && !anon.asked_by, JSON.stringify(Object.keys(anon)));
    }
  }

  /* ─────────────────────────────────────────────────────────────────────── */
  start(16, "The institution owner's world stays their own while five others write");
  {
    const mine = await api("college", "GET", "/api/institutions");
    ok("the owner can read institutions", mine.status === 200, `got ${mine.status}`);

    const asLearner = await api("rahul", "GET", "/api/admin/flags");
    ok("an ordinary learner still cannot read the admin flag console",
      asLearner.status >= 400, `got ${asLearner.status}`);

    const learnerCancels = await api("learner", "POST", `/api/sessions/${SCHEDULED}/cancel`,
      { reason: "a learner should not be able to cancel a class" });
    ok("a learner cannot cancel the mentor's class", learnerCancels.status >= 400,
      `got ${learnerCancels.status}`);
  }

  /* ─────────────────────────────────────────────────────────────────────── */
  start(17, "The mentor cancels a class, and the learner on it is told");
  {
    const cancelled = await api("mentor", "POST", `/api/sessions/${SCHEDULED}/cancel`,
      { reason: "multi-actor run: mentor cancels with reason" });
    ok("the mentor may cancel with a reason", cancelled.status === 200,
      `got ${cancelled.status} ${JSON.stringify(cancelled.error ?? {})}`);

    const noReason = await api("mentor", "POST", `/api/sessions/${LIVE}/cancel`, { reason: "x" });
    ok("a cancellation without a real reason is refused", noReason.status === 422,
      `got ${noReason.status}`);

    /**
     * ⚠️  `status === "cancelled" || http === 200` WAS THE FIRST VERSION OF
     *     THIS ASSERTION, AND IT PASSES WHATEVER HAPPENS.
     *
     *     Any readable class answers 200, so the second branch swallows the
     *     first — it would have reported success against a cancellation that
     *     never took effect. Exactly the vacuous shape found in the branding
     *     probe earlier. The status alone is the assertion.
     */
    const asLearner = await api("learner", "GET", `/api/sessions/${SCHEDULED}`);
    ok("the learner can still read the class", asLearner.status === 200, `got ${asLearner.status}`);
    const status = asLearner.data?.session?.status ?? asLearner.data?.status;
    ok("…and it now reads as cancelled", status === "cancelled", `status is "${status}"`);
  }

  /* ─────────────────────────────────────────────────────────────────────── */
  start(18, "The mentor completes the live class and closes the room");
  {
    const closed = await api("mentor", "DELETE", `/api/sessions/${LIVE}/live`);
    ok("the room closes", closed.status === 200, `got ${closed.status} ${JSON.stringify(closed.error ?? {})}`);

    const completed = await api("mentor", "POST", `/api/sessions/${LIVE}/complete`);
    ok("the class can be completed", completed.status === 200,
      `got ${completed.status} ${JSON.stringify(completed.error ?? {})}`);

    const byLearner = await api("learner", "POST", `/api/sessions/${LIVE}/complete`);
    ok("a learner cannot complete a class", byLearner.status >= 400, `got ${byLearner.status}`);

    const rated = await api("learner", "POST", `/api/sessions/${LIVE}/rating`,
      { rating: 5, comment: "Genuinely useful pacing advice." });
    ok("a learner who attended may rate it", rated.status < 500, `got ${rated.status}`);
  }

  /* ─────────────────────────────────────────────────────────────────────── */
  start(19, "Every privileged mutation left an audit row (rule 6)");
  {
    const res = await api("admin", "GET", "/api/admin/audit?limit=100");
    ok("the admin can read the audit log", res.status === 200, `got ${res.status}`);
    const rows = res.data?.rows ?? res.data?.entries ?? res.data ?? [];
    const list = Array.isArray(rows) ? rows : [];
    ok("it is not empty", list.length > 0, `${list.length} rows`);

    const byLearner = await api("learner", "GET", "/api/admin/audit?limit=10");
    ok("a learner cannot read the audit log", byLearner.status >= 400, `got ${byLearner.status}`);
  }

  /* ─────────────────────────────────────────────────────────────────────── */
  start(20, "The class page renders in every actor's real browser, with no console errors");
  {
    for (const who of ["learner", "learner2", "mentor"]) {
      const a = actors[who];
      const res = await a.page.goto(`${BASE}/sessions/${LIVE}`, { waitUntil: "domcontentloaded" });
      ok(`${who} loads the class page`, res?.status() === 200, `got ${res?.status()}`);
    }
    // A server-render throw surfaces as a client pageerror with HTTP still
    // 200 — which is exactly how migration 117's defect hid. Status alone is
    // not evidence.
    for (const who of ["learner", "learner2", "mentor"]) {
      const errs = actors[who].consoleErrors.filter((e) => !/404|Failed to load resource/i.test(e));
      ok(`${who}'s browser reported no unexpected errors`, errs.length === 0,
        errs.slice(0, 2).join(" | "));
    }
  }
} finally {
  const restored = await restoreFlags().catch((e) => `FAILED: ${e.message}`);
  console.log(`\n  flags restored: ${restored}`);
  await browser.close();
}

console.log(`\n${"─".repeat(72)}`);
console.log(`  ${fail === 0 ? "PASS" : "FAIL"} — ${pass} passed, ${fail} failed, across 20 scenarios`);
if (failures.length) {
  console.log(`\n  what failed:`);
  for (const f of failures) console.log(`    · ${f}`);
}
console.log();
process.exit(fail === 0 ? 0 : 1);
