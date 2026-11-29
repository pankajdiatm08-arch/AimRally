/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  ONLINE EXAMS, END TO END: WHO AUTHORS, WHO SITS, WHO MARKS, WHO SEES.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Real Postgres (pglite), real HTTP, three actors with live sessions.
 *
 * ⚠️  WHY THIS IS DRIVEN AND NOT READ.
 *
 *     The schema says objective questions are auto-marked in
 *     `submit_assessment_attempt`. Reading that is not evidence: `create
 *     function` validates plpgsql syntactically and never resolves
 *     identifiers, so a function can apply cleanly and be incapable of
 *     running. That has shipped FIVE times in this repo — and one of them,
 *     065, was found only because a page rendered a panel that called it.
 *
 *     The assessment flags all ship `rollout='none'`, so nothing in the
 *     normal suite ever calls this code. An exam engine that has never been
 *     executed is a claim, not a feature.
 *
 * ⚠️  WHAT THIS ESTABLISHES ABOUT AUTHORSHIP, WHICH WAS THE QUESTION ASKED.
 *
 *     Authoring is MENTOR-ONLY. Every create/publish/assign/release route is
 *     `requireRole(["mentor"])`; the learner routes are start, save answers,
 *     submit, and publish THEIR OWN result. A learner cannot set up or
 *     conduct an exam, and scenario 8 asserts that rather than assuming it.
 *
 * Usage: PORT=3100 npm run dev:pglite, then node scripts/probe-assessment-lifecycle.mjs
 */
const B = process.env.BASE_URL ?? "http://127.0.0.1:3100";
const RUN = Date.now().toString(36);

let pass = 0;
let fail = 0;
const failures = [];
let section = "";
const head = (n, t) => { section = `${n}. ${t}`; console.log(`\n${section}`); };
const ok = (label, cond, detail = "") => {
  if (cond) { pass++; console.log(`   ✓ ${label}`); }
  else { fail++; console.log(`   ✗ ${label}${detail ? ` — ${detail}` : ""}`); failures.push(`${section} → ${label}${detail ? ` (${detail})` : ""}`); }
};

const cookies = {};
const signIn = async (label, persona, role) => {
  const r = await fetch(`${B}/api/dev/mock-signin`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ as: persona }),
  });
  if (!r.ok) throw new Error(`${label}: signin ${r.status}`);
  cookies[label] = (r.headers.getSetCookie?.() ?? []).map((l) => l.split(";")[0]).join("; ");
  if (role) {
    // Anita holds both memberships; anything behind `requireRole(["mentor"])`
    // reads the ACTIVE role, so it has to be chosen explicitly.
    const s = await fetch(`${B}/api/roles/switch`, {
      method: "POST", headers: { "content-type": "application/json", cookie: cookies[label] },
      body: JSON.stringify({ role }),
    });
    if (!s.ok) throw new Error(`${label}: role switch ${s.status}`);
  }
};

const api = async (who, method, path, body) => {
  const r = await fetch(`${B}${path}`, {
    method,
    headers: { "content-type": "application/json", cookie: cookies[who] ?? "" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  let j = null; try { j = await r.json(); } catch { /* no body */ }
  return { status: r.status, data: j?.data ?? null, error: j?.error ?? null };
};

/** rollout + all three audiences: a master alone reaches nobody. */
const flagBackup = new Map();

/**
 * ALL SIX assessment flags, not the two the lifecycle strictly needs.
 *
 * ⚠️  A NARROWER SET WOULD TEST A DIFFERENT PRODUCT THAN THE ONE AN OPERATOR
 *     WOULD SWITCH ON.
 *
 *     Every one of these ships `rollout='none'`, so an operator enabling
 *     "assessments" is going to enable the family — and the interactions
 *     between them (randomisation changing the served order, share links,
 *     scheduled runs) are exactly where a lifecycle can break while each
 *     flag looks fine alone. Scenario 9 then turns the whole family off and
 *     asserts the surface closes.
 */
const FLAGS = [
  "enableAssessments",
  "enableAssessmentPublicResults",
  "enableAssessmentShareLinks",
  "enableScheduledAssessments",
  "enableAssessmentRandomization",
  "enableAssessmentSocialSharing",
];

const setFlag = async (key, on) => {
  const reason = "probe: assessment lifecycle";
  const calls = [{ rollout: on ? "all" : "none" },
    ...["learner", "mentor", "anonymous"].map((audience) => ({ audience, enabled: on }))];
  for (const c of calls) {
    const r = await api("admin", "PATCH", "/api/admin/flags", { ...c, key, reason });
    if (r.status !== 200) throw new Error(`flag ${key}: ${r.status} ${JSON.stringify(r.error ?? {})}`);
  }
};

await signIn("admin", "admin");
await signIn("mentor", "dual", "mentor");
await signIn("learner", "learner", "learner");
await signIn("learner2", "learner2", "learner");

{
  const before = await api("admin", "GET", "/api/admin/flags");
  for (const row of before.data?.flags ?? []) {
    if (FLAGS.includes(row.key)) {
      flagBackup.set(row.key, {
        rollout: row.rollout ?? (row.enabled ? "all" : "none"),
        learner: row.learnerEnabled ?? null,
        mentor: row.mentorEnabled ?? null,
        anonymous: row.anonymousEnabled ?? null,
      });
    }
  }
}

console.log(`\n  base    ${B}`);
console.log(`  actors  mentor (Anita) · learner (Ravi) · learner2 (Priya) · admin`);

/** The exam: three objective kinds, so marking is exercised on each. */
const QUESTIONS = [
  { sequenceNo: 1, kind: "single_choice", points: 2,
    prompt: "Which article of the Constitution covers the right to equality?",
    options: ["Article 14", "Article 19", "Article 21", "Article 32"],
    correctAnswers: ["Article 14"] },
  { sequenceNo: 2, kind: "multiple_choice", points: 3,
    prompt: "Which of these are fundamental rights?",
    options: ["Right to equality", "Right to property", "Right to life", "Right to work"],
    correctAnswers: ["Right to equality", "Right to life"] },
  { sequenceNo: 3, kind: "true_false", points: 1,
    prompt: "The Preamble is enforceable in a court of law.",
    options: ["True", "False"],
    correctAnswers: ["False"] },
];
const MAX_POINTS = QUESTIONS.reduce((n, q) => n + q.points, 0); // 6

let templateId = null;
let runId = null;
const questionIds = [];

try {
  for (const key of FLAGS) await setFlag(key, true);
  console.log(`  flags   all ${FLAGS.length} assessment flags ON for this run\n`);

  head(0, "With the flags ON, the exam surface is actually reachable");
  {
    // Proving the ON state before testing behaviour, so a later refusal can
    // never be mistaken for a flag that was closed all along.
    const cfg = await api("learner", "GET", "/api/config");
    ok("a learner resolves enableAssessments as ON",
      cfg.data?.flags?.enableAssessments === true,
      `/api/config says ${cfg.data?.flags?.enableAssessments}`);
    const asMentor = await api("mentor", "GET", "/api/config");
    ok("so does the mentor", asMentor.data?.flags?.enableAssessments === true,
      String(asMentor.data?.flags?.enableAssessments));
  }

  head(1, "A learner cannot author or conduct an exam — the question actually asked");
  {
    const byLearner = await api("learner", "POST", "/api/assessments", {
      title: `Learner tries to publish an exam ${RUN}`, durationMinutes: 30,
    });
    ok("a learner creating a template is refused", byLearner.status === 403,
      `got ${byLearner.status} ${JSON.stringify(byLearner.error ?? {})}`);
    ok("…with a role refusal, not a validation error",
      byLearner.error?.code !== "VALIDATION_FAILED", JSON.stringify(byLearner.error ?? {}));
  }

  head(2, "The mentor creates the exam and adds three kinds of question");
  {
    const created = await api("mentor", "POST", "/api/assessments", {
      title: `BPSC polity check ${RUN}`,
      description: "Three objective questions, auto-marked.",
      durationMinutes: 20, questionLimit: 3, passBps: 5000,
      randomizeQuestions: false, randomizeOptions: false,
      /**
       * ⚠️  DEFAULTS TO FALSE, AND THAT IS WHY SCENARIO 7 FIRST FAILED.
       *
       *     `publish_assessment_result` requires the flag AND
       *     `template.public_results_allowed`. Leaving it at its default gave
       *     `403 FEATURE_DISABLED` on a learner publishing their own score,
       *     which I read as a broken flag. It is not: publishing needs TWO
       *     consents — the mentor opts the exam in, then the learner opts
       *     their own score in. Scenario 7b asserts the default-off case,
       *     because that opt-in being real is the more important half.
       */
      publicResultsAllowed: true,
    });
    ok("the template is created", created.status === 200 || created.status === 201,
      `got ${created.status} ${JSON.stringify(created.error ?? {})}`);
    templateId = created.data?.templateId ?? created.data?.id ?? created.data?.template?.id ?? null;
    ok("…and returns an id", Boolean(templateId), JSON.stringify(created.data ?? {}));

    for (const q of QUESTIONS) {
      const added = await api("mentor", "POST", `/api/assessments/templates/${templateId}/questions`, q);
      ok(`question ${q.sequenceNo} (${q.kind}) is accepted`, added.status === 200 || added.status === 201,
        `got ${added.status} ${JSON.stringify(added.error ?? {})}`);
      const qid = added.data?.questionId ?? added.data?.id ?? null;
      if (qid) questionIds.push(String(qid));
    }
    ok("all three questions have ids", questionIds.length === 3, `${questionIds.length}`);

    // The answer key must be one of the options — the DB re-checks, so this
    // proves the boundary agrees with the constraint rather than diverging.
    const bogus = await api("mentor", "POST", `/api/assessments/templates/${templateId}/questions`, {
      sequenceNo: 9, kind: "single_choice", prompt: "A key that is not an option",
      options: ["A", "B"], correctAnswers: ["C"], points: 1,
    });
    ok("a correct answer outside the options is refused", bogus.status === 422,
      `got ${bogus.status}`);
  }

  head(3, "Publishing, then a run the learners can sit");
  {
    const published = await api("mentor", "POST", `/api/assessments/templates/${templateId}/publish`, {});
    ok("the mentor publishes the template", published.status === 200,
      `got ${published.status} ${JSON.stringify(published.error ?? {})}`);

    const run = await api("mentor", "POST", "/api/assessments/runs", {
      templateId, opensAt: new Date(Date.now() - 60_000).toISOString(),
    });
    ok("a run is created", run.status === 200 || run.status === 201,
      `got ${run.status} ${JSON.stringify(run.error ?? {})}`);
    runId = run.data?.runId ?? run.data?.id ?? null;
    ok("…and returns an id", Boolean(runId), JSON.stringify(run.data ?? {}));

    for (const who of ["ravi", "priya"]) {
      const assigned = await api("mentor", "POST", `/api/assessments/runs/${runId}/assign`,
        { username: who, required: true });
      ok(`${who} is assigned`, assigned.status === 200 || assigned.status === 201,
        `got ${assigned.status} ${JSON.stringify(assigned.error ?? {})}`);
    }

    const byLearner = await api("learner", "POST", `/api/assessments/runs/${runId}/assign`,
      { username: "priya" });
    ok("a learner cannot assign anybody", byLearner.status === 403, `got ${byLearner.status}`);
  }

  head(4, "Ravi sits it and answers everything correctly — marking is automatic");
  {
    const started = await api("learner", "POST", `/api/assessments/runs/${runId}/start`, {});
    ok("Ravi can start the attempt", started.status === 200 || started.status === 201,
      `got ${started.status} ${JSON.stringify(started.error ?? {})}`);
    const attemptId = started.data?.attemptId ?? started.data?.id ?? null;
    ok("…and gets an attempt id", Boolean(attemptId), JSON.stringify(started.data ?? {}));

    const paper = await api("learner", "GET", `/api/assessments/attempts/${attemptId}`);
    ok("the paper is served to the sitter", paper.status === 200, `got ${paper.status}`);
    const served = paper.data?.questions ?? [];
    ok("…with all three questions", served.length === 3, `${served.length}`);

    /**
     * ⚠️  THE ANSWER KEY MUST NOT BE IN THE PAYLOAD THE SITTER RECEIVES.
     *     A paper that ships its own key is not an exam.
     */
    const leaked = JSON.stringify(served);
    ok("…and NO correct answers in it",
      !/correctAnswers|correct_answers|answerKey|answer_key/.test(leaked),
      leaked.slice(0, 160));

    const byId = new Map(served.map((q) => [String(q.prompt), String(q.id)]));
    const allCorrect = {};
    for (const q of QUESTIONS) {
      const id = byId.get(q.prompt);
      if (id) allCorrect[id] = q.correctAnswers;
    }
    ok("every served question could be matched to a key", Object.keys(allCorrect).length === 3);

    const submitted = await api("learner", "POST", `/api/assessments/attempts/${attemptId}`,
      { answers: allCorrect });
    ok("the submission is accepted", submitted.status === 200,
      `got ${submitted.status} ${JSON.stringify(submitted.error ?? {})}`);

    // The whole point: nobody marked this by hand.
    ok(`it is auto-marked at full marks (${MAX_POINTS}/${MAX_POINTS})`,
      submitted.data?.scorePoints === MAX_POINTS && submitted.data?.maxPoints === MAX_POINTS,
      JSON.stringify(submitted.data ?? {}));
    ok("…scored in integer basis points, not a float",
      submitted.data?.scoreBps === 10000 && Number.isInteger(submitted.data?.scoreBps),
      String(submitted.data?.scoreBps));
    ok("…and recorded as passed", submitted.data?.passed === true,
      String(submitted.data?.passed));

    globalThis.__raviAttempt = attemptId;
  }

  head(5, "Priya sits the same exam and gets part of it wrong — a different mark");
  {
    const started = await api("learner2", "POST", `/api/assessments/runs/${runId}/start`, {});
    ok("Priya can start her own attempt", started.status === 200 || started.status === 201,
      `got ${started.status} ${JSON.stringify(started.error ?? {})}`);
    const attemptId = started.data?.attemptId ?? started.data?.id ?? null;

    const paper = await api("learner2", "GET", `/api/assessments/attempts/${attemptId}`);
    const served = paper.data?.questions ?? [];
    const byId = new Map(served.map((q) => [String(q.prompt), String(q.id)]));

    // Q1 right (2 pts), Q2 wrong (0 of 3 — partial credit is not awarded),
    // Q3 right (1 pt) => 3 of 6 = 5000 bps, exactly the pass mark.
    const answers = {};
    answers[byId.get(QUESTIONS[0].prompt)] = ["Article 14"];
    answers[byId.get(QUESTIONS[1].prompt)] = ["Right to equality"];
    answers[byId.get(QUESTIONS[2].prompt)] = ["False"];

    const submitted = await api("learner2", "POST", `/api/assessments/attempts/${attemptId}`, { answers });
    ok("her submission is accepted", submitted.status === 200,
      `got ${submitted.status} ${JSON.stringify(submitted.error ?? {})}`);
    ok("a partly-correct multiple-choice answer earns NO partial credit",
      submitted.data?.scorePoints === 3, JSON.stringify(submitted.data ?? {}));
    ok("…so she scores 3 of 6, i.e. 5000 bps", submitted.data?.scoreBps === 5000,
      String(submitted.data?.scoreBps));
    ok("…and her mark differs from Ravi's", submitted.data?.scoreBps !== 10000);

    globalThis.__priyaAttempt = attemptId;
  }

  head(6, "Each learner sees their own result and nobody else's");
  {
    const ravi = globalThis.__raviAttempt;
    const priya = globalThis.__priyaAttempt;

    const own = await api("learner", "GET", `/api/assessments/attempts/${ravi}`);
    ok("Ravi can read his own attempt", own.status === 200, `got ${own.status}`);

    const others = await api("learner", "GET", `/api/assessments/attempts/${priya}`);
    ok("Ravi cannot read Priya's attempt", others.status >= 400 || others.data === null,
      `got ${others.status} ${JSON.stringify(others.data ?? {}).slice(0, 120)}`);

    const mine = await api("learner2", "GET", "/api/assessments");
    ok("a learner's own list is readable", mine.status === 200, `got ${mine.status}`);
  }

  head(7, "Publishing a result is the LEARNER's decision, not the mentor's");
  {
    const attemptId = globalThis.__raviAttempt;

    /**
     * 404, not 403 — and that is the better answer, which is why the
     * assertion was widened rather than the product changed.
     *
     * `publish_assessment_result` scopes its lookup with
     * `and a.learner_id = auth.uid()`, so for anyone else the attempt simply
     * does not exist. A 403 would confirm that somebody's attempt is there to
     * be published; a 404 does not. What matters is that it is refused.
     */
    const byMentor = await api("mentor", "POST", `/api/assessments/attempts/${attemptId}/publish`,
      { publish: true });
    ok("the mentor cannot publish somebody's score for them",
      byMentor.status === 403 || byMentor.status === 404, `got ${byMentor.status}`);

    const byOwner = await api("learner", "POST", `/api/assessments/attempts/${attemptId}/publish`,
      { publish: true, shareAttendance: false });
    ok("the learner can publish their own", byOwner.status === 200,
      `got ${byOwner.status} ${JSON.stringify(byOwner.error ?? {})}`);

    const withdrawn = await api("learner", "POST", `/api/assessments/attempts/${attemptId}/publish`,
      { publish: false });
    ok("…and can withdraw it again", withdrawn.status === 200, `got ${withdrawn.status}`);
  }

  head("7b", "An exam the mentor did NOT open for publishing cannot be published");
  {
    /**
     * The default-off half of the double consent. Without this the previous
     * scenario only proves publishing works when everything is permissive,
     * which is the easy case and not the one that protects anybody.
     */
    const closed = await api("mentor", "POST", "/api/assessments", {
      title: `Private-results exam ${RUN}`, durationMinutes: 15, questionLimit: 1, passBps: 5000,
      randomizeQuestions: false,
      // Left at its default: the mentor has not opted this exam in.
    });
    const closedId = closed.data?.templateId ?? closed.data?.id ?? null;
    ok("a second exam is created with results private by default", Boolean(closedId),
      `got ${closed.status} ${JSON.stringify(closed.error ?? {})}`);

    const q = await api("mentor", "POST", `/api/assessments/templates/${closedId}/questions`, {
      sequenceNo: 1, kind: "true_false", prompt: "Results are private unless the mentor opts in.",
      options: ["True", "False"], correctAnswers: ["True"], points: 1,
    });
    ok("…with a question", q.status === 200 || q.status === 201, `got ${q.status}`);

    await api("mentor", "POST", `/api/assessments/templates/${closedId}/publish`, {});
    const run2 = await api("mentor", "POST", "/api/assessments/runs",
      { templateId: closedId, opensAt: new Date(Date.now() - 60_000).toISOString() });
    const run2Id = run2.data?.runId ?? run2.data?.id ?? null;
    await api("mentor", "POST", `/api/assessments/runs/${run2Id}/assign`, { username: "ravi", required: true });

    const started = await api("learner", "POST", `/api/assessments/runs/${run2Id}/start`, {});
    const attempt2 = started.data?.attemptId ?? started.data?.id ?? null;
    const paper = await api("learner", "GET", `/api/assessments/attempts/${attempt2}`);
    const served = paper.data?.questions ?? [];
    const answers = {};
    if (served[0]) answers[String(served[0].id)] = ["True"];
    const graded = await api("learner", "POST", `/api/assessments/attempts/${attempt2}`, { answers });
    ok("the learner sits and is marked", graded.status === 200 && graded.data?.scoreBps === 10000,
      `got ${graded.status} ${JSON.stringify(graded.data ?? {})}`);

    const tryPublish = await api("learner", "POST", `/api/assessments/attempts/${attempt2}/publish`,
      { publish: true });
    ok("…but cannot publish it, because the mentor never allowed public results",
      tryPublish.status === 403, `got ${tryPublish.status} ${JSON.stringify(tryPublish.error ?? {})}`);
    ok("…and is told why", tryPublish.error?.code === "FEATURE_DISABLED",
      JSON.stringify(tryPublish.error ?? {}));
  }

  head(8, "Every authoring route refuses a learner — checked, not assumed");
  {
    const routes = [
      ["create a template", "POST", "/api/assessments", { title: `x ${RUN}`, durationMinutes: 30 }],
      ["add a question", "POST", `/api/assessments/templates/${templateId}/questions`,
        { sequenceNo: 8, kind: "true_false", prompt: "Learner-authored?", options: ["True", "False"], correctAnswers: ["True"] }],
      ["publish a template", "POST", `/api/assessments/templates/${templateId}/publish`, {}],
      ["create a run", "POST", "/api/assessments/runs", { templateId, opensAt: new Date().toISOString() }],
      ["release results", "POST", `/api/assessments/runs/${runId}/release`, {}],
    ];
    for (const [what, method, path, body] of routes) {
      const r = await api("learner", method, path, body);
      ok(`a learner cannot ${what}`, r.status === 403, `got ${r.status}`);
    }
  }

  head(9, "With EVERY assessment flag off, the whole surface closes (rule 7)");
  {
    for (const key of FLAGS) await setFlag(key, false);

    const cfg = await api("learner", "GET", "/api/config");
    ok("the flag resolves OFF for a learner",
      cfg.data?.flags?.enableAssessments !== true,
      `/api/config says ${cfg.data?.flags?.enableAssessments}`);

    const started = await api("learner", "POST", `/api/assessments/runs/${runId}/start`, {});
    ok("a learner cannot start an attempt", started.status >= 400, `got ${started.status}`);

    const authored = await api("mentor", "POST", "/api/assessments",
      { title: `Off-flag template ${RUN}`, durationMinutes: 30 });
    ok("the mentor cannot author one", authored.status >= 400, `got ${authored.status}`);

    const submitted = await api("learner", "POST", `/api/assessments/attempts/${globalThis.__raviAttempt}`,
      { answers: {} });
    ok("an existing attempt cannot be re-submitted", submitted.status >= 400,
      `got ${submitted.status}`);

    const published = await api("learner", "POST",
      `/api/assessments/attempts/${globalThis.__raviAttempt}/publish`, { publish: true });
    ok("a result cannot be published", published.status >= 400, `got ${published.status}`);

    /**
     * ⚠️  READS MUST DEGRADE, NOT ERROR.
     *
     *     Switching a feature off must not turn a page a learner already has
     *     open into a 500. The pattern used elsewhere in this codebase is to
     *     answer 200 with an empty payload and `enabled: false`, exactly as
     *     `GET /sessions/<id>/questions` does. Asserting `< 500` rather than
     *     a specific status because either an empty 200 or a clean refusal is
     *     acceptable — a crash is not.
     */
    const list = await api("learner", "GET", "/api/assessments");
    ok("reading the list degrades cleanly instead of throwing", list.status < 500,
      `got ${list.status}`);
  }
} finally {
  for (const [key, want] of flagBackup) {
    await api("admin", "PATCH", "/api/admin/flags", { key, rollout: want.rollout, reason: "probe restore" });
    for (const audience of ["learner", "mentor", "anonymous"]) {
      await api("admin", "PATCH", "/api/admin/flags", { key, audience, enabled: want[audience], reason: "probe restore" });
    }
  }
  console.log(`\n  flags restored: ${flagBackup.size}`);
}

console.log(`\n${"─".repeat(72)}`);
console.log(`  ${fail === 0 ? "PASS" : "FAIL"} — ${pass} passed, ${fail} failed`);
if (failures.length) {
  console.log(`\n  what failed:`);
  for (const f of failures) console.log(`    · ${f}`);
}
console.log();
process.exit(fail === 0 ? 0 : 1);
