/**
 * ═══════════════════════════════════════════════════════════════════════
 *  AN ADMIN CAN REQUIRE THAT EVERY ASKER IS NAMED — WITHOUT UNMASKING
 *  ANYONE WHO ALREADY ASKED
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  WHY THIS EXISTS. Anonymous questions invite spam, so
 *      `enableAnonymousQuestions` (201) lets an admin switch anonymity off
 *      and require a name. Two things make that dangerous to get wrong:
 *
 *        · HIDING THE CHECKBOX IS NOT ENFORCEMENT. The route is still
 *          reachable by anybody posting `anonymous: true`, so the refusal
 *          is a `before insert` trigger in the database.
 *        · IT MUST NOT BE RETROACTIVE. Every question already asked was
 *          asked under a promise that the asker would not be named.
 *          Publishing those names later is the one outcome worse than
 *          spam, so each row carries `anonymous_locked` and the projection
 *          honours that instead of the flag's current value.
 *
 *  ⚠️  ASSERTS BOTH DIRECTIONS AND THE HISTORY. "The control is gone when
 *      off" passes for a control that is absent always. "A name appears
 *      when off" passes even if it also appears for the old rows, which is
 *      the privacy break. So: present when on, gone when on→off, a NEW
 *      question named, and an OLD question still unnamed — in one run.
 *
 *  Run `npm run dev:pglite` first.
 */
const B = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const CLASS = "11111111-1111-4111-8111-000000000009";   // scheduled, so questions are open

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
async function pageText(who, path) {
  const r = await fetch(`${B}${path}`, { headers: { cookie: await cookieFor(who) }, cache: "no-store" });
  return (await r.text())
    .replace(/<script[\s\S]*?<\/script>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&").replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");
}

const TOUCHED = [];
async function setFlag(key, on) {
  const cookie = await cookieFor("admin");
  const patch = (b) => fetch(`${B}/api/admin/flags`, {
    method: "PATCH", headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ key, reason: `anonymous-questions probe: ${key}`, ...b }),
  }).then((r) => r.json());
  const r = await patch({ rollout: on ? "all" : "none" });
  if (!r?.ok) abort(`could not set ${key}: ${JSON.stringify(r?.error)}`);
  for (const a of ["learner", "mentor", "anonymous"]) await patch({ audience: a, enabled: on });
  if (!TOUCHED.includes(key)) TOUCHED.push(key);
  await new Promise((res) => setTimeout(res, 500));
}

console.log("\n═══ Anonymity is an admin decision, and not retroactive ═══\n");

/* Questions have to be on at all, or every assertion is about a blank panel. */
for (const k of ["enableSessionQuestions", "enablePreJoinQuestions"]) await setFlag(k, true);

/* ── 1. An OLD question, asked while anonymity was permitted ──────────── */
await setFlag("enableAnonymousQuestions", true);

const OLD_ASKER = "learner4";
/*
 * ⚠️  THE CHECKBOX BELONGS TO THE ENROLLED-PARTICIPANT COMPOSER, not the
 *     pre-join one. `canAsk` requires a confirmed seat, and the only
 *     persona holding one on this class is `learner` (Ravi). The first
 *     draft asserted it as `learner4`, a PROSPECTIVE learner who has never
 *     been offered that control — three failures that read like product
 *     defects and were the probe pointing at the wrong composer.
 */
const ENROLLED = "learner";
{
  const text = await pageText(ENROLLED, `/sessions/${CLASS}`);
  ok("with anonymity ON, the composer offers to ask without a name",
    text.includes("Ask without my name"),
    "without this the OFF assertions below prove nothing");
  ok("…and does not pre-announce a name", !text.includes("Your name will be shown"));

  if (!text.includes("Asked before joining")) {
    const asked = await api(OLD_ASKER, "POST", `/api/sessions/${CLASS}/questions/prejoin`, {
      body: "Does this assume I have already finished the NCERT basics?",
    });
    ok("an anonymous-era pre-join question can be asked",
      [200, 201].includes(asked.status),
      `${asked.status} ${JSON.stringify(asked.json?.error)}`);
  } else {
    ok("an anonymous-era pre-join question already exists", true);
  }
}

/* ── 2. Switch anonymity OFF ──────────────────────────────────────────── */
await setFlag("enableAnonymousQuestions", false);

{
  const text = await pageText(ENROLLED, `/sessions/${CLASS}`);
  ok("the checkbox is GONE", !text.includes("Ask without my name"),
    "a switched-off feature must not leave its control behind");
  ok("…and the page says so before anybody types",
    text.includes("Your name will be shown"),
    "a control that silently vanishes tells the asker nothing");
}

/* ── 3. THE PRIVACY GUARANTEE: the old question stays unnamed ─────────── */
{
  /*
   * Read as a DIFFERENT learner — the asker themself always sees their own
   * question, so asserting as `OLD_ASKER` would pass on a full leak.
   */
  const text = await pageText("learner", `/sessions/${CLASS}`);
  ok("a question asked under the old promise is still unnamed",
    text.includes("Asked by a prospective learner"),
    "switching the flag must not republish a name somebody was promised was hidden");
  ok("…and the old asker's name is not on the page",
    !text.includes("Arjun Das"),
    "this is the outcome worse than spam");
}

/* ── 4. A NEW question, asked with anonymity off, IS named ────────────── */
{
  const NEW_ASKER = "learner3";                       // Sunil Verma
  const before = await pageText(NEW_ASKER, `/sessions/${CLASS}`);
  if (!before.includes("Sunil Verma") || !before.includes("Asked before joining")) {
    const asked = await api(NEW_ASKER, "POST", `/api/sessions/${CLASS}/questions/prejoin`, {
      body: "Will there be a recording if I am on a night shift that week?",
    });
    if (![200, 201].includes(asked.status)) {
      ok("a named-era pre-join question can be asked", false,
        `${asked.status} ${JSON.stringify(asked.json?.error)}`);
    } else {
      ok("a named-era pre-join question can be asked", true);
    }
  } else {
    ok("a named-era pre-join question already exists", true);
  }

  const text = await pageText("learner", `/sessions/${CLASS}`);
  ok("the NEW asker is named", text.includes("Sunil Verma"),
    "with anonymity off, a stranger must be able to see who asked — that is the point");
}

/* ── 5. The trigger, not the checkbox, is the enforcement ─────────────── */
{
  /*
   * Post `anonymous: true` straight at the participant route with the flag
   * off. The question must be recorded NON-anonymously — the UI never
   * offered the option, so anything sending it is bypassing the UI.
   *
   * Needs somebody enrolled on this class; if nobody is, say so rather
   * than report a pass.
   */
  const r = await api("learner", "POST", `/api/sessions/${CLASS}/questions`, {
    body: "Posting this straight at the route with anonymous set to true.",
    anonymous: true,
  });
  const posted = [200, 201].includes(r.status);
  const duplicate = r.json?.error?.code === "DUPLICATE_QUESTION";

  if (r.json?.error?.code === "NOT_A_PARTICIPANT") {
    console.log("  · skipped the route-level check: this persona is not enrolled on the class");
  } else if (posted || duplicate) {
    /*
     * ⚠️  A DUPLICATE REFUSAL STILL PROVES THE POINT, so check the row
     *     rather than reporting "inconclusive" on every run after the
     *     first. `DUPLICATE_QUESTION` means the question from an earlier
     *     run is already there — and it was inserted through this same
     *     path, so its stored anonymity is exactly what is under test.
     */
    const list = await api("dual", "GET", `/api/sessions/${CLASS}/questions`);
    const rows = list.json?.data?.questions ?? list.json?.data ?? [];
    const forced = rows.find((q) => String(q.body).includes("straight at the route"));
    ok("a question forced anonymous at the route is NOT anonymous",
      Boolean(forced) && forced.anonymous === false && forced.askerName === "Ravi Learner",
      forced
        ? `anonymous=${forced.anonymous} askerName=${JSON.stringify(forced.askerName)} — ` +
          "hiding the checkbox is cosmetic; the trigger is the enforcement"
        : "the forced question is not in the list at all");
  } else {
    ok("the route-level check ran", false, `${r.status} ${JSON.stringify(r.json?.error)}`);
  }
}

/* ── put it back ──────────────────────────────────────────────────────── */
await setFlag("enableAnonymousQuestions", true);
console.log(`\n  restored enableAnonymousQuestions to ON (its shipped default)`);

console.log(`\n  ${fail === 0 ? "PASS" : "FAIL"} — ${pass} passed, ${fail} failed\n`);
if (findings.length) {
  console.log("  findings:");
  for (const f of findings) console.log(`    · ${f}`);
  console.log("");
}
process.exit(fail === 0 ? 0 : 1);
