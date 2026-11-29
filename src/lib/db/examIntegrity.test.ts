/**
 * 120 — the three things in 078 that did not survive contact with an exam.
 *
 *   1. The shuffle was per RUN: `question_order` was computed once from
 *      `md5(id||opens_at)` and stored on the run, so two candidates side by
 *      side got the identical paper.
 *   2. `duration_minutes` was never enforced — submit checked only the run's
 *      `closes_at`, which defaults to a 1440-minute window, so a "30-minute
 *      test" could be taken over a day.
 *   3. Answers lived only in the browser until submit, so a crash lost the lot.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./mock/rpc";
import { MockStore, type Row } from "./mock/store";

const MENTOR = "00000000-0000-0000-0000-00000000mm01";
const L1 = "00000000-0000-0000-0000-00000000ll01";
const L2 = "00000000-0000-0000-0000-00000000ll02";
const TEMPLATE = "aaaa0001-aaaa-4aaa-8aaa-000000000001";

let store: MockStore;

const rpc = (name: string, params: Record<string, unknown>, uid: string | null) =>
  callRpc(store, name, params, uid);

/** Ten questions in the pool, and a paper of three drawn from it. */
function seed(opts: { questionLimit?: number; durationMinutes?: number; windowMinutes?: number; randomize?: boolean } = {}): void {
  store = new MockStore();
  for (const f of ["enableAssessments", "enableAssessmentRandomization"]) {
    const flag = store.rows("feature_flags").find((r) => r.key === f);
    if (flag) flag.enabled = true;
    else store.rows("feature_flags").push({ key: f, enabled: true } satisfies Row);
  }
  store.rows("profiles").push(
    { id: MENTOR, full_name: "Anita Qualifier" },
    { id: L1, full_name: "Ravi Learner", username: "ravi" },
    { id: L2, full_name: "Sita Learner", username: "sita" }
  );
  for (const id of [L1, L2]) {
    store.rows("role_memberships").push({ user_id: id, role: "learner", status: "active" } satisfies Row);
  }
  store.rows("assessment_templates").push({
    id: TEMPLATE, creator_id: MENTOR, session_id: null, cohort_id: null,
    title: "BPSC mock test", description: null, vertical_key: "bpsc", language: "en",
    cadence: "manual", next_run_at: null, cadence_timezone: "Asia/Kolkata",
    window_minutes: opts.windowMinutes ?? 1440,
    duration_minutes: opts.durationMinutes ?? 30,
    question_limit: opts.questionLimit ?? 3,
    randomize_questions: opts.randomize ?? true, randomize_options: false,
    unannounced: false, pass_bps: 4000, max_attempts: 1, status: "published",
    public_results_allowed: false, attendance_share_allowed: false,
  } satisfies Row);
  for (let i = 1; i <= 10; i++) {
    const qid = `bbbb0001-bbbb-4bbb-8bbb-0000000000${String(i).padStart(2, "0")}`;
    store.rows("assessment_questions").push({
      id: qid, template_id: TEMPLATE, sequence_no: i, kind: "single_choice",
      prompt: `Question ${i}?`, options: ["a", "b", "c", "d"], points: 1, active: true,
    } satisfies Row);
    store.rows("assessment_answer_keys").push({ question_id: qid, correct_answers: ["a"] } satisfies Row);
  }
}

async function openRun(): Promise<string> {
  const created = await rpc("create_assessment_run",
    { p_template_id: TEMPLATE, p_opens_at: new Date(Date.now() - 60_000).toISOString(), p_source: "manual" }, MENTOR);
  expect(created.error).toBeNull();
  const runId = String(created.data);
  // This template is scoped to neither a class nor a cohort, so eligibility
  // comes from an explicit assignment — the "mock test I sent to these people"
  // case rather than "everyone in my class".
  for (const learner of [L1, L2]) {
    store.rows("assessment_assignments").push({
      run_id: runId, learner_id: learner, required: false, assigned_by: MENTOR,
      status: "assigned", created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    } satisfies Row);
  }
  return runId;
}

const startFor = async (runId: string, learner: string) =>
  (await rpc("start_assessment_attempt", { p_run_id: runId }, learner)).data as
    { attempt_id: string; deadline_at: string; resumed: boolean };

const paperOf = async (attemptId: string, learner: string) => {
  const payload = (await rpc("assessment_attempt_payload", { p_attempt_id: attemptId }, learner)).data as
    { questions: { id: string }[]; deadline_at: string; saved_answers: Record<string, unknown> };
  return payload;
};

beforeEach(() => seed());

describe("every candidate gets their own paper", () => {
  it("keeps the whole pool on the run, rather than pre-picking the paper", async () => {
    const runId = await openRun();
    const run = store.rows("assessment_runs").find((r) => r.id === runId)!;
    // 078 truncated this to question_limit, which is exactly what made every
    // candidate's paper identical.
    expect((run.question_order as string[]).length).toBe(10);
  });

  it("draws a DIFFERENT subset for two candidates from the same run", async () => {
    const runId = await openRun();
    const a = await startFor(runId, L1);
    const b = await startFor(runId, L2);

    const paperA = (await paperOf(a.attempt_id, L1)).questions.map((q) => q.id);
    const paperB = (await paperOf(b.attempt_id, L2)).questions.map((q) => q.id);

    expect(paperA).toHaveLength(3);
    expect(paperB).toHaveLength(3);
    // The whole point: side-by-side candidates are not looking at the same paper.
    expect(paperA).not.toEqual(paperB);
  });

  it("gives the SAME candidate the same paper on reload", async () => {
    const runId = await openRun();
    const a = await startFor(runId, L1);
    const first = (await paperOf(a.attempt_id, L1)).questions.map((q) => q.id);

    // Reload, and start again — which must resume, not re-draw.
    const again = await startFor(runId, L1);
    expect(again.resumed).toBe(true);
    expect(again.attempt_id).toBe(a.attempt_id);
    expect((await paperOf(a.attempt_id, L1)).questions.map((q) => q.id)).toEqual(first);
  });

  it("keeps the pool order when randomisation is off", async () => {
    seed({ randomize: false, questionLimit: 4 });
    const runId = await openRun();
    const a = await startFor(runId, L1);
    const paper = (await paperOf(a.attempt_id, L1)).questions.map((q) => q.id);
    const pool = (store.rows("assessment_runs").find((r) => r.id === runId)!.question_order as string[]);
    expect(paper).toEqual(pool.slice(0, 4));
  });
});

describe("the clock is real", () => {
  it("sets a deadline from the candidate's own duration, not the run window", async () => {
    seed({ durationMinutes: 30, windowMinutes: 1440 });
    const runId = await openRun();
    const a = await startFor(runId, L1);

    const minutes = (Date.parse(a.deadline_at) - Date.now()) / 60_000;
    // ~30 minutes, not ~1440. This is the bug: a 30-minute test inside a
    // one-day window used to be a one-day test.
    expect(minutes).toBeGreaterThan(28);
    expect(minutes).toBeLessThan(31);
  });

  it("never runs past the moment the run itself shuts", async () => {
    seed({ durationMinutes: 240, windowMinutes: 10 });
    const runId = await openRun();
    const a = await startFor(runId, L1);
    const run = store.rows("assessment_runs").find((r) => r.id === runId)!;
    expect(Date.parse(a.deadline_at)).toBeLessThanOrEqual(Date.parse(String(run.closes_at)));
  });

  it("refuses a save and a submit after the deadline", async () => {
    const runId = await openRun();
    const a = await startFor(runId, L1);
    const paper = (await paperOf(a.attempt_id, L1)).questions.map((q) => q.id);
    // The clock ran out.
    store.rows("assessment_attempts").find((r) => r.id === a.attempt_id)!.deadline_at =
      new Date(Date.now() - 1000).toISOString();

    expect((await rpc("save_assessment_answer",
      { p_attempt_id: a.attempt_id, p_question_id: paper[0], p_answers: ["a"] }, L1)).error?.message)
      .toBe("ATTEMPT_EXPIRED");
    expect((await rpc("submit_assessment_attempt",
      { p_attempt_id: a.attempt_id, p_answers: {} }, L1)).error?.message)
      .toBe("ATTEMPT_EXPIRED");
  });

  it("grades an expired attempt on what was saved, instead of leaving it in_progress forever", async () => {
    const runId = await openRun();
    const a = await startFor(runId, L1);
    const paper = (await paperOf(a.attempt_id, L1)).questions.map((q) => q.id);
    await rpc("save_assessment_answer", { p_attempt_id: a.attempt_id, p_question_id: paper[0], p_answers: ["a"] }, L1);
    store.rows("assessment_attempts").find((r) => r.id === a.attempt_id)!.deadline_at =
      new Date(Date.now() - 1000).toISOString();

    const swept = await rpc("expire_assessment_attempts", {}, null);
    expect(swept.data).toBe(1);

    const attempt = store.rows("assessment_attempts").find((r) => r.id === a.attempt_id)!;
    expect(attempt.status).toBe("graded");
    // One of three right.
    expect(attempt.score_points).toBe(1);
    expect(attempt.max_points).toBe(3);
  });

  it("is service-role only", async () => {
    expect((await rpc("expire_assessment_attempts", {}, L1)).error?.message).toBe("FORBIDDEN");
  });
});

describe("nothing is lost when a browser dies", () => {
  it("saves one answer at a time and returns them with the payload", async () => {
    const runId = await openRun();
    const a = await startFor(runId, L1);
    const paper = (await paperOf(a.attempt_id, L1)).questions.map((q) => q.id);

    await rpc("save_assessment_answer", { p_attempt_id: a.attempt_id, p_question_id: paper[0], p_answers: ["a"] }, L1);
    await rpc("save_assessment_answer", { p_attempt_id: a.attempt_id, p_question_id: paper[1], p_answers: ["b"] }, L1);

    // A reload gets the answers back, which is what makes review possible.
    const reloaded = await paperOf(a.attempt_id, L1);
    expect(reloaded.saved_answers[paper[0]!]).toEqual(["a"]);
    expect(reloaded.saved_answers[paper[1]!]).toEqual(["b"]);
  });

  it("lets a candidate change an answer any number of times — last write wins", async () => {
    const runId = await openRun();
    const a = await startFor(runId, L1);
    const paper = (await paperOf(a.attempt_id, L1)).questions.map((q) => q.id);

    await rpc("save_assessment_answer", { p_attempt_id: a.attempt_id, p_question_id: paper[0], p_answers: ["b"] }, L1);
    await rpc("save_assessment_answer", { p_attempt_id: a.attempt_id, p_question_id: paper[0], p_answers: ["c"] }, L1);
    await rpc("save_assessment_answer", { p_attempt_id: a.attempt_id, p_question_id: paper[0], p_answers: ["a"] }, L1);

    expect((await paperOf(a.attempt_id, L1)).saved_answers[paper[0]!]).toEqual(["a"]);
  });

  it("refuses an answer to a question this candidate was never served", async () => {
    const runId = await openRun();
    const a = await startFor(runId, L1);
    const paper = (await paperOf(a.attempt_id, L1)).questions.map((q) => q.id);
    const notServed = (store.rows("assessment_questions").map((q) => String(q.id)))
      .find((id) => !paper.includes(id))!;

    expect((await rpc("save_assessment_answer",
      { p_attempt_id: a.attempt_id, p_question_id: notServed, p_answers: ["a"] }, L1)).error?.message)
      .toBe("QUESTION_NOT_IN_ATTEMPT");
  });

  it("a submit body does not wipe an answer it omits", async () => {
    const runId = await openRun();
    const a = await startFor(runId, L1);
    const paper = (await paperOf(a.attempt_id, L1)).questions.map((q) => q.id);
    await rpc("save_assessment_answer", { p_attempt_id: a.attempt_id, p_question_id: paper[0], p_answers: ["a"] }, L1);

    // Submits only the SECOND answer; the first was saved as they worked.
    await rpc("submit_assessment_attempt",
      { p_attempt_id: a.attempt_id, p_answers: { [paper[1]!]: ["a"] } }, L1);

    const attempt = store.rows("assessment_attempts").find((r) => r.id === a.attempt_id)!;
    expect(attempt.score_points).toBe(2);
  });

  it("scores only the questions this candidate was served", async () => {
    const runId = await openRun();
    const a = await startFor(runId, L1);
    await rpc("submit_assessment_attempt", { p_attempt_id: a.attempt_id, p_answers: {} }, L1);

    const attempt = store.rows("assessment_attempts").find((r) => r.id === a.attempt_id)!;
    // Three served, not the ten in the pool — scoring the pool would mark
    // someone against questions they never saw.
    expect(attempt.max_points).toBe(3);
  });
});

describe("integrity signals", () => {
  it("counts repeats rather than logging every flicker", async () => {
    const runId = await openRun();
    const a = await startFor(runId, L1);

    for (let i = 0; i < 3; i++) {
      await rpc("record_assessment_signal", { p_attempt_id: a.attempt_id, p_kind: "tab_hidden" }, L1);
    }
    await rpc("record_assessment_signal", { p_attempt_id: a.attempt_id, p_kind: "paste_blocked" }, L1);

    const rows = store.rows("assessment_attempt_signals").filter((r) => r.attempt_id === a.attempt_id);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.kind === "tab_hidden")?.occurrences).toBe(3);
  });

  it("refuses an unknown signal kind", async () => {
    const runId = await openRun();
    const a = await startFor(runId, L1);
    expect((await rpc("record_assessment_signal",
      { p_attempt_id: a.attempt_id, p_kind: "definitely_cheating" }, L1)).error?.message)
      .toBe("VALIDATION_FAILED");
  });

  it("never touches the score", async () => {
    const runId = await openRun();
    const a = await startFor(runId, L1);
    const paper = (await paperOf(a.attempt_id, L1)).questions.map((q) => q.id);
    for (const q of paper) {
      await rpc("save_assessment_answer", { p_attempt_id: a.attempt_id, p_question_id: q, p_answers: ["a"] }, L1);
    }
    for (let i = 0; i < 20; i++) {
      await rpc("record_assessment_signal", { p_attempt_id: a.attempt_id, p_kind: "tab_hidden" }, L1);
    }

    await rpc("submit_assessment_attempt", { p_attempt_id: a.attempt_id, p_answers: {} }, L1);
    const attempt = store.rows("assessment_attempts").find((r) => r.id === a.attempt_id)!;
    // Twenty tab switches, full marks. A signal is evidence for a human, not a
    // verdict — and certainly not a penalty applied by the platform.
    expect(attempt.score_bps).toBe(10000);
    expect(attempt.passed).toBe(true);
  });
});
