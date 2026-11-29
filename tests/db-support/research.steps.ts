/**
 * Steps for the two research scenarios in `tests/features/v13-expertise-modes.feature`
 * (091, 094, 095, 277), on either target.
 *
 * Every door is the RPC the app calls: `create_research_study`,
 * `add_research_question`, `submit_research_study`, `review_research_study`,
 * `join_research_study`, and — for the researcher's view of who volunteered —
 * `research_participants_for_study` (277), which is what the workspace reads.
 *
 * ⚠️  277 IS WHAT MAKES THE SECOND SCENARIO PASS. Before it, a NULL study
 *     consent was accepted (`if not p_consent` is NULL, so it never raised)
 *     and the researcher could SELECT `user_id` straight from
 *     `research_participation`. Both are asserted here. On a target without
 *     277 (QA until it is applied, or `DB_MIGRATIONS_TO=275`) that scenario fails.
 */
import { Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { askAsService, askAsUser, type DbWorld } from "./dbWorld";
import {
  actAs, assertRefused, assertSucceeded, attemptAll, flagOn, freshPerson, personNamed,
} from "./spec-helpers";

interface ResearchState {
  studyId?: string;
  requiredQuestionId?: string;
  participantCode?: string;
}
const states = new WeakMap<DbWorld, ResearchState>();
const rs = (w: DbWorld): ResearchState => {
  let s = states.get(w);
  if (!s) { s = {}; states.set(w, s); }
  return s;
};
const studyOf = (w: DbWorld): string => {
  const id = rs(w).studyId;
  if (!id) throw new Error("[research] no study in this scenario — a Given must make one first");
  return id;
};

const studyStatus = async (w: DbWorld): Promise<string> =>
  String((await askAsService(`select status from public.research_studies where id = $1`, [studyOf(w)]))[0]?.status);

/** What a learner with no part in the study can see of it: the row, and its questions. */
async function onlookerSees(w: DbWorld): Promise<{ study: number; questions: number }> {
  await actAs(w, "onlooker");
  const study = await askAsUser(`select id from public.research_studies where id = $1`, [studyOf(w)]);
  const questions = await askAsUser(`select id from public.research_questions_for_study($1)`, [studyOf(w)]);
  return { study: study.length, questions: questions.length };
}

const join = (w: DbWorld, answers: Record<string, unknown>, consent: boolean | null, recording: boolean | null) =>
  askAsUser(
    `select public.join_research_study($1::uuid, $2::jsonb, $3::boolean, $4::boolean) as code`,
    [studyOf(w), JSON.stringify(answers), consent, recording],
  );

const storedFor = async (w: DbWorld, who: string) =>
  askAsService(`select consented_at, recording_consented_at from public.research_participation where study_id = $1 and user_id = $2`,
    [studyOf(w), personNamed(w, who).id]);

/* ── Research recruitment remains private until reviewed ─────────────── */

Given("research studies are enabled", async function (this: DbWorld) {
  await flagOn(this, "enableResearchStudies");
});

When("a researcher creates a study and adds questionnaire items", async function (this: DbWorld) {
  await freshPerson(this, "researcher", "learner", { name: "Dr Research" });
  await freshPerson(this, "onlooker", "learner");
  await actAs(this, "researcher");
  await this.attempt(() => askAsUser(
    `select public.create_research_study($1, $2, $3, 'survey', $4, $5, 40, 20) as id`,
    ["How aspirants revise for a state exam", "Test University",
     "Understanding how BPSC aspirants plan revision in the final month.",
     "Preparing for BPSC this year",
     "A twenty-minute survey. Answers are stored against a code, never a name."],
  ));
  assertSucceeded(this);
  rs(this).studyId = String(this.lastRows[0]?.id);
  for (const [prompt, stage] of [["Which exam are you preparing for?", "screening"], ["How many hours a day do you revise?", "survey"]]) {
    await this.attempt(() => askAsUser(
      `select public.add_research_question($1, $2, $3, 'text', '[]'::jsonb, true, 0) as id`, [studyOf(this), prompt, stage]));
    assertSucceeded(this);
  }
});

Then("the study remains draft until explicitly submitted", async function (this: DbWorld) {
  assert.equal(await studyStatus(this), "draft");
  assert.deepEqual(await onlookerSees(this), { study: 0, questions: 0 }, "a draft study is visible to a learner with no part in it");

  await actAs(this, "researcher");
  await this.attempt(() => askAsUser(`select public.submit_research_study($1)`, [studyOf(this)]));
  assertSucceeded(this);
  assert.equal(await studyStatus(this), "pending_review");
  assert.deepEqual(await onlookerSees(this), { study: 0, questions: 0 }, "a study awaiting review is visible to the public");
});

Then("public recruitment begins only after verification-scope review", async function (this: DbWorld) {
  const review = `select public.review_research_study($1, true, 'Consent text and recruitment boundaries are clear.')`;

  await actAs(this, "researcher");
  await this.attempt(() => askAsUser(review, [studyOf(this)]));
  assertRefused(this, "FORBIDDEN");

  await freshPerson(this, "safety admin", "admin", { scopes: ["safety"] });
  await actAs(this, "safety admin");
  await this.attempt(() => askAsUser(review, [studyOf(this)]));
  assertRefused(this, "SCOPE_REQUIRED");
  assert.equal(await studyStatus(this), "pending_review");
  assert.deepEqual(await onlookerSees(this), { study: 0, questions: 0 });

  await freshPerson(this, "verification admin", "admin", { scopes: ["verification"] });
  await actAs(this, "verification admin");
  await this.attempt(() => askAsUser(review, [studyOf(this)]));
  assertSucceeded(this);
  assert.equal(await studyStatus(this), "recruiting");
  assert.deepEqual(await onlookerSees(this), { study: 1, questions: 2 }, "an approved study is not visible to the public");

  const audit = await askAsService(
    `select actor_id from public.audit_log where action = 'research.study_reviewed' and entity_id = $1`, [studyOf(this)]);
  assert.deepEqual(audit.map((r) => r.actor_id), [personNamed(this, "verification admin").id]);
});

/* ── Research participation requires explicit consent ────────────────── */

Given("an approved research study is recruiting", async function (this: DbWorld) {
  await flagOn(this, "enableResearchStudies");
  const researcher = await freshPerson(this, "researcher", "learner", { name: "Dr Research" });
  const [study] = await askAsService(
    `insert into public.research_studies
       (researcher_id, title, institution_name, purpose, study_mode, eligibility_text, participant_information,
        target_participants, duration_minutes, recording_policy, status)
     values ($1, 'Interview: preparing for CUET', 'Test University',
             'How CUET aspirants choose their subjects and plan mock tests.', 'interview',
             'Preparing for CUET', 'A thirty-minute interview. Recording is optional and asked for separately.',
             20, 30, 'optional', 'recruiting') returning id`,
    [researcher.id],
  );
  rs(this).studyId = String(study!.id);
  const [required] = await askAsService(
    `with q as (
       insert into public.research_screening_questions (study_id, prompt, response_type, required, sort_order)
       values ($1, 'Which CUET domain subjects are you taking?', 'text', true, 0),
              ($1, 'Anything else we should know?', 'text', false, 1)
       returning id, required)
     select id from q where required`,
    [rs(this).studyId],
  );
  rs(this).requiredQuestionId = String(required!.id);
});

When("a learner volunteers", async function (this: DbWorld) {
  await freshPerson(this, "volunteer", "learner", { name: "Willing Volunteer" });
  await actAs(this, "volunteer");
  await this.attempt(() => join(this, { [rs(this).requiredQuestionId!]: "History, Political Science" }, true, false));
  assertSucceeded(this);
  rs(this).participantCode = String(this.lastRows[0]?.code);
});

Then("required screening questions must be answered", async function (this: DbWorld) {
  await freshPerson(this, "hasty volunteer", "learner");
  await actAs(this, "hasty volunteer");
  await this.attempt(() => join(this, { "unrelated": "an answer to nothing asked" }, true, false));
  assertRefused(this, "VALIDATION_FAILED");
  assert.deepEqual(await storedFor(this, "hasty volunteer"), [], "a refused volunteer was stored anyway");
});

Then("recording consent is separate from study consent", async function (this: DbWorld) {
  // Study consent alone joins an optional-recording study, recording unconsented.
  const [row] = await storedFor(this, "volunteer");
  assert.ok(row?.consented_at, "the volunteer's study consent was not recorded");
  assert.equal(row?.recording_consented_at, null, "recording consent was recorded though it was never given");

  // Recording consent is not study consent — NOR IS A MISSING ANSWER (277).
  const answers = { [rs(this).requiredQuestionId!]: "Economics" };
  await freshPerson(this, "unsure volunteer", "learner");
  await actAs(this, "unsure volunteer");
  await attemptAll(this, [
    { label: "study consent false", run: () => join(this, answers, false, true) },
    { label: "study consent NULL", run: () => join(this, answers, null, true) },
  ]);
  assertRefused(this, "CONSENT_REQUIRED");
  assert.deepEqual(await storedFor(this, "unsure volunteer"), [], "a volunteer who never consented was stored");

  // And where recording is required, study consent alone is not enough.
  await askAsService(`update public.research_studies set recording_policy = 'required' where id = $1`, [studyOf(this)]);
  await freshPerson(this, "camera-shy volunteer", "learner");
  await actAs(this, "camera-shy volunteer");
  await attemptAll(this, [
    { label: "recording consent false", run: () => join(this, answers, true, false) },
    { label: "recording consent NULL", run: () => join(this, answers, true, null) },
  ]);
  assertRefused(this, "RECORDING_CONSENT_REQUIRED");
  assert.deepEqual(await storedFor(this, "camera-shy volunteer"), []);
});

Then("the researcher sees a pseudonymous participant code", async function (this: DbWorld) {
  const volunteer = personNamed(this, "volunteer");
  await actAs(this, "researcher");

  // The table itself no longer answers the researcher (277) — and the read worked.
  await this.attempt(() => askAsUser(`select user_id from public.research_participation where study_id = $1`, [studyOf(this)]));
  assertSucceeded(this);
  // `.length`, not deepEqual([]): an assertion signature would narrow lastRows to never[] below.
  assert.equal(this.lastRows.length, 0, "the researcher can read participants' user_id from the table");

  // What the workspace reads: a code, never a person.
  await this.attempt(() => askAsUser(`select * from public.research_participants_for_study($1)`, [studyOf(this)]));
  assertSucceeded(this);
  assert.deepEqual(this.lastRows.map((r) => r.participant_code), [rs(this).participantCode]);
  const [seen] = this.lastRows;
  assert.match(String(seen!.participant_code), /^P-[0-9A-F]{10}$/);
  assert.deepEqual(Object.keys(seen!).sort(),
    ["consented_at", "participant_code", "recording_consented", "screening_answers", "status"]);
  const text = JSON.stringify(this.lastRows);
  assert.ok(!text.includes(volunteer.id), "the researcher's view carries the volunteer's user id");
  assert.ok(!text.includes(volunteer.name), "the researcher's view carries the volunteer's name");
});
