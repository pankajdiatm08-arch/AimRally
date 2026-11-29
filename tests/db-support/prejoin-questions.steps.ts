/**
 * Steps for `tests/features/prejoin-questions.feature` (065, 146, 170, 201),
 * on either target.
 *
 * Every door is the RPC the app calls — `ask_prejoin_question`,
 * `answer_question`, `vote_question`, and `list_questions` for every read
 * (the class page renders the questions panel from it; there is no direct
 * table read, `questions_no_direct_access` is `using (false)`).
 *
 * "The public class page" is `list_questions` as a signed-out visitor and as
 * a signed-in learner with no seat — the two kinds of public reader.
 *
 * ⚠️  ANONYMITY IS A SWITCH SINCE 201. `enableAnonymousQuestions` ships ON
 *     and these scenarios set it on explicitly, so "neither name nor id" is
 *     asserted for the shipped configuration. With it OFF a pre-join asker
 *     IS named publicly, by design — `npm run probe:anonymous-questions`
 *     covers that side.
 *
 * ⚠️  RATE LIMITS ARE REAL. `ask_prejoin_question` allows ONE question a
 *     minute per learner (065:220), checked before the open-question cap and
 *     the duplicate check. So every asker here is a fresh person who asks
 *     once, and "already has the allowed number of open questions" is
 *     arranged by writing those rows as the owner, not by asking twice.
 */
import { Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { askAsAnon, askAsService, askAsUser, becomeUser, type DbWorld, type Rows } from "./dbWorld";
import {
  actAs, actAsMe, assertRefused, assertSucceeded, attemptAll, classId, flagOff, flagOn, freshPerson,
  iAm, makeClass, me, personNamed, questionFingerprint,
} from "./spec-helpers";

const QUESTION = "Which NCERT chapters should I revise before the first class?";
const ANSWER = "Start with the polity chapters; we build on them in week one.";

interface PrejoinState { questionId?: string }
const states = new WeakMap<DbWorld, PrejoinState>();
const pj = (w: DbWorld): PrejoinState => {
  let s = states.get(w);
  if (!s) { s = {}; states.set(w, s); }
  return s;
};

/** The feature on, as shipped: questions, pre-join questions, anonymity. */
async function questionsOpen(world: DbWorld): Promise<void> {
  await flagOn(world, "enablePreJoinQuestions"); // and its parent, enableSessionQuestions
  await flagOn(world, "enableAnonymousQuestions");
}

/** A priced class three days out, taught by a fresh Learning Partner. */
async function aClass(world: DbWorld): Promise<string> {
  return makeClass(world, { pricePaise: 49900 });
}

async function ask(world: DbWorld, who: string, body: string): Promise<void> {
  await actAs(world, who);
  await world.attempt(() => askAsUser(`select public.ask_prejoin_question($1, $2) as id`, [classId(world), body]));
}

/** Ask, and insist it worked — this is arrangement, not the thing under test. */
async function askOk(world: DbWorld, who: string, body: string): Promise<string> {
  await ask(world, who, body);
  assertSucceeded(world);
  return String(world.lastRows[0]?.id);
}

/** `list_questions` as `who` (a person key), or signed out when null. Asserts the read itself worked. */
async function listAs(world: DbWorld, who: string | null): Promise<Rows> {
  const sql = `select id, body, answer, asker_name, asker_id, anonymous, mine from public.list_questions($1)`;
  if (who === null) {
    await becomeUser(null);
    return askAsAnon(sql, [classId(world)]);
  }
  await actAs(world, who);
  return askAsUser(sql, [classId(world)]);
}

const has = (rows: Rows, id: string) => rows.find((r) => String(r.id) === id);

/** An answered pre-join question, written as the owner (no flag, no rate limit in the way). */
async function answeredQuestionRow(world: DbWorld, askerKey: string): Promise<string> {
  const asker = await freshPerson(world, askerKey, "learner");
  const [row] = await askAsService(
    `insert into public.session_questions
       (session_id, asked_by, body, anonymous, question_kind, body_fingerprint, answer, answered_at)
     values ($1, $2, $3, true, 'pre_join', $4, $5, now()) returning id`,
    [classId(world), asker.id, QUESTION, questionFingerprint(QUESTION), ANSWER],
  );
  return String(row!.id);
}

/* ── Only an answered pre-join question becomes public ──────────────────── */

Given("a learner asks a pre-join question", async function (this: DbWorld) {
  await questionsOpen(this);
  await aClass(this);
  await freshPerson(this, "asker", "learner", { name: "Prospective Asker" });
  pj(this).questionId = await askOk(this, "asker", QUESTION);
});

Then("the unanswered question is visible only to that learner and the class creator", async function (this: DbWorld) {
  const id = pj(this).questionId!;
  const asker = has(await listAs(this, "asker"), id);
  assert.ok(asker, "the learner who asked cannot see their own question");
  assert.equal(asker.mine, true);
  assert.ok(has(await listAs(this, "partner"), id), "the class creator cannot see the question");

  await freshPerson(this, "onlooker", "learner");
  assert.equal(has(await listAs(this, "onlooker"), id), undefined, "another learner can see an UNANSWERED pre-join question");
  assert.equal(has(await listAs(this, null), id), undefined, "a signed-out visitor can see an UNANSWERED pre-join question");
});

When("the Learning Partner answers it", async function (this: DbWorld) {
  await actAs(this, "partner");
  await this.attempt(() => askAsUser(`select public.answer_question($1, $2)`, [pj(this).questionId, ANSWER]));
  assertSucceeded(this);
});

Then("the public class page shows the question and answer", async function (this: DbWorld) {
  const id = pj(this).questionId!;
  await personOrOnlooker(this);
  for (const [reader, rows] of [["a signed-out visitor", await listAs(this, null)], ["a learner with no seat", await listAs(this, "onlooker")]] as const) {
    const row = has(rows, id);
    assert.ok(row, `${reader} cannot see the answered pre-join question`);
    assert.equal(row.body, QUESTION, `${reader} sees the wrong question text`);
    assert.equal(row.answer, ANSWER, `${reader} sees the wrong answer`);
  }
});

Then("the public projection shows neither learner name nor learner id", async function (this: DbWorld) {
  const id = pj(this).questionId!;
  await personOrOnlooker(this);
  const asker = personNamed(this, "asker");
  for (const [reader, rows] of [["a signed-out visitor", await listAs(this, null)], ["a learner with no seat", await listAs(this, "onlooker")]] as const) {
    const row = has(rows, id);
    assert.ok(row, `${reader} cannot see the question at all — nothing to judge`);
    assert.equal(row.asker_name, null, `${reader} is shown the asker's name (${String(row.asker_name)})`);
    assert.equal(row.asker_id, null, `${reader} is shown the asker's id`);
    assert.ok(!JSON.stringify(row).includes(asker.id), `${reader}'s row carries the asker's id somewhere`);
  }
});

/** The onlooker exists once the earlier Then made them; make them if a scenario skipped it. */
async function personOrOnlooker(world: DbWorld): Promise<void> {
  try { personNamed(world, "onlooker"); } catch { await freshPerson(world, "onlooker", "learner"); }
}

/* ── Contact details and duplicate questions are refused ────────────────── */

Given("pre-join questions are open", async function (this: DbWorld) {
  await questionsOpen(this);
  await aClass(this);
});

When("a learner posts a phone number or off-platform handle", async function (this: DbWorld) {
  await freshPerson(this, "contact poster", "learner");
  await actAs(this, "contact poster");
  const cls = classId(this);
  // Both must be refused, for the same reason; `attemptAll` reports either breaking ranks.
  await attemptAll(this, [
    { label: "a phone number", run: () => askAsUser(`select public.ask_prejoin_question($1, $2) as id`, [cls, "Please send the notes to 9876543210 before the class starts"]) },
    { label: "a messaging handle", run: () => askAsUser(`select public.ask_prejoin_question($1, $2) as id`, [cls, "Can you add me on telegram so we can discuss the syllabus?"]) },
  ]);
});

When("another learner repeats an existing question", async function (this: DbWorld) {
  const existing = "How many mock tests will we attempt during this course?";
  await freshPerson(this, "first asker", "learner");
  await askOk(this, "first asker", existing);
  await freshPerson(this, "repeater", "learner");
  // The same question, typed differently — the fingerprint is case- and space-blind.
  await ask(this, "repeater", "how many mock tests will we attempt   during this course?");
});

/* ── Learner attention is bounded ───────────────────────────────────────── */

Given("a learner has the allowed number of unanswered pre-join questions", async function (this: DbWorld) {
  await questionsOpen(this);
  const cls = await aClass(this);
  const asker = await freshPerson(this, "asker", "learner");
  const [settings] = await askAsService(`select public.question_settings($1) as r`, [cls]);
  const r = typeof settings?.r === "string" ? JSON.parse(settings.r) : settings?.r as Record<string, unknown>;
  const allowed = Number(r?.max_open_per_learner);
  assert.ok(allowed >= 1, `could not read the open-question allowance: ${JSON.stringify(r)}`);
  for (let i = 1; i <= allowed; i++) {
    const body = `Open question number ${i} about the first week's reading list?`;
    await askAsService(
      `insert into public.session_questions (session_id, asked_by, body, anonymous, question_kind, body_fingerprint)
       values ($1, $2, $3, true, 'pre_join', $4)`,
      [cls, asker.id, body, questionFingerprint(body)],
    );
  }
});

When("they ask another one", async function (this: DbWorld) {
  await ask(this, "asker", "Will the recordings stay available after the course ends?");
});

/* ── A retried vote is idempotent ───────────────────────────────────────── */

Given("an answered pre-join question I did not ask", async function (this: DbWorld) {
  await questionsOpen(this);
  await aClass(this);
  await freshPerson(this, "asker", "learner");
  const id = await askOk(this, "asker", QUESTION);
  pj(this).questionId = id;
  await actAs(this, "partner");
  await this.attempt(() => askAsUser(`select public.answer_question($1, $2)`, [id, ANSWER]));
  assertSucceeded(this);
  await iAm(this, "learner");
});

When("I set my vote to {word} twice", async function (this: DbWorld, state: string) {
  assert.ok(state === "on" || state === "off", `a vote is set "on" or "off", not "${state}"`);
  await actAsMe(this);
  const vote = () => askAsUser(`select public.vote_question($1, $2) as r`, [pj(this).questionId, state === "on"]);
  await attemptAll(this, [{ label: "the first click", run: vote }, { label: "the retry", run: vote }]);
});

async function myVotes(world: DbWorld): Promise<number> {
  const rows = await askAsService(
    `select 1 from public.question_votes where question_id = $1 and user_id = $2`,
    [pj(world).questionId, me(world).id],
  );
  return rows.length;
}

Then("exactly one vote exists", async function (this: DbWorld) {
  assertSucceeded(this);
  assert.equal(await myVotes(this), 1);
});

Then("no vote exists", async function (this: DbWorld) {
  assertSucceeded(this);
  assert.equal(await myVotes(this), 0);
});

/* ── The release switch closes the entire feature ───────────────────────── */

Then("public pre-join answers are hidden", async function (this: DbWorld) {
  // The parent stays ON, so an absence below is the leaf switch's doing and
  // not the whole questions feature being off.
  await flagOn(this, "enableSessionQuestions");
  await aClass(this);
  const id = await answeredQuestionRow(this, "asker");
  pj(this).questionId = id;
  await freshPerson(this, "onlooker", "learner");

  assert.equal(has(await listAs(this, null), id), undefined, "a signed-out visitor still sees a pre-join answer");
  assert.equal(has(await listAs(this, "onlooker"), id), undefined, "a learner still sees a pre-join answer");

  // The control: the same reader sees it the moment the switch is on, so the
  // absence above was the switch and not an empty or unreadable class.
  await flagOn(this, "enablePreJoinQuestions");
  assert.ok(has(await listAs(this, null), id), "control failed: with the switch ON the answer is still hidden");
  await flagOff(this, "enablePreJoinQuestions");
});

Then("asking or voting is refused with code {string}", async function (this: DbWorld, code: string) {
  const cls = classId(this);
  await freshPerson(this, "would-be asker", "learner");
  await actAs(this, "would-be asker");
  await attemptAll(this, [
    { label: "asking", run: () => askAsUser(`select public.ask_prejoin_question($1, $2) as id`, [cls, "Is there homework between the weekly classes?"]) },
    { label: "voting", run: () => askAsUser(`select public.vote_question($1, true) as r`, [pj(this).questionId]) },
  ]);
  assertRefused(this, code);
});
