/**
 * 122 — hold results until you choose, and give a report worth reading.
 *
 * 078 graded on submit and handed the score straight back. Fine for a practice
 * quiz; wrong for an exam with a day-long window, where the first finisher
 * tells everyone what came up. And it told a candidate only their total, which
 * is a mark rather than feedback — for a mock test, the per-question breakdown
 * IS the product.
 *
 * The rule with two gates: a MARK may be immediate, an ANSWER KEY may not.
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

function seed(opts: { resultRelease?: "immediate" | "on_release" } = {}): void {
  store = new MockStore();
  const flag = store.rows("feature_flags").find((r) => r.key === "enableAssessments");
  if (flag) flag.enabled = true;
  else store.rows("feature_flags").push({ key: "enableAssessments", enabled: true } satisfies Row);

  store.rows("profiles").push(
    { id: MENTOR, full_name: "Anita Qualifier" },
    { id: L1, full_name: "Ravi Learner" },
    { id: L2, full_name: "Sita Learner" }
  );
  for (const id of [L1, L2]) {
    store.rows("role_memberships").push({ user_id: id, role: "learner", status: "active" } satisfies Row);
  }
  store.rows("assessment_templates").push({
    id: TEMPLATE, creator_id: MENTOR, session_id: null, cohort_id: null,
    title: "BPSC mock test", description: null, vertical_key: "bpsc", language: "en",
    cadence: "manual", next_run_at: null, cadence_timezone: "Asia/Kolkata",
    window_minutes: 1440, duration_minutes: 30, question_limit: 2,
    randomize_questions: false, randomize_options: false, unannounced: false,
    pass_bps: 5000, max_attempts: 1, status: "published",
    public_results_allowed: false, attendance_share_allowed: false,
    result_release: opts.resultRelease ?? "immediate",
  } satisfies Row);
  for (let i = 1; i <= 2; i++) {
    const qid = `bbbb0001-bbbb-4bbb-8bbb-0000000000${String(i).padStart(2, "0")}`;
    store.rows("assessment_questions").push({
      id: qid, template_id: TEMPLATE, sequence_no: i, kind: "single_choice",
      prompt: `Question ${i}?`, options: ["a", "b"], points: 1, active: true,
      explanation: `Because of reason ${i}.`,
    } satisfies Row);
    store.rows("assessment_answer_keys").push({ question_id: qid, correct_answers: ["a"] } satisfies Row);
  }
}

/** One learner sits it: first answer right, second wrong. */
async function sit(learner: string, runId: string, allCorrect = false): Promise<string> {
  const started = (await rpc("start_assessment_attempt", { p_run_id: runId }, learner)).data as { attempt_id: string };
  const payload = (await rpc("assessment_attempt_payload", { p_attempt_id: started.attempt_id }, learner)).data as
    { questions: { id: string }[] };
  const answers: Record<string, string[]> = {};
  payload.questions.forEach((q, i) => { answers[q.id] = (allCorrect || i === 0) ? ["a"] : ["b"]; });
  await rpc("submit_assessment_attempt", { p_attempt_id: started.attempt_id, p_answers: answers }, learner);
  return started.attempt_id;
}

async function openRun(): Promise<string> {
  const created = await rpc("create_assessment_run",
    { p_template_id: TEMPLATE, p_opens_at: new Date(Date.now() - 60_000).toISOString(), p_source: "manual" }, MENTOR);
  const runId = String(created.data);
  for (const learner of [L1, L2]) {
    store.rows("assessment_assignments").push({
      run_id: runId, learner_id: learner, required: false, assigned_by: MENTOR,
      status: "assigned", created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    } satisfies Row);
  }
  return runId;
}

beforeEach(() => seed());

describe("holding the mark", () => {
  it("hands it over immediately when that is the setting — unchanged behaviour", async () => {
    const runId = await openRun();
    const attemptId = await sit(L1, runId);

    const result = (await rpc("assessment_attempt_result_for_current_user",
      { p_attempt_id: attemptId }, L1)).data as Record<string, unknown>;
    expect(result.status).toBe("graded");
    expect(result.score_points).toBe(1);
  });

  it("withholds it on 'on_release' until the creator releases", async () => {
    seed({ resultRelease: "on_release" });
    const runId = await openRun();
    const attemptId = await sit(L1, runId);

    const held = (await rpc("assessment_attempt_result_for_current_user",
      { p_attempt_id: attemptId }, L1)).data as Record<string, unknown>;
    expect(held.status).toBe("withheld");
    // The mark itself must not travel in the withheld payload.
    expect(held.score_points).toBeUndefined();
    expect(held.score_bps).toBeUndefined();

    const report = (await rpc("assessment_attempt_report", { p_attempt_id: attemptId }, L1)).data as Record<string, unknown>;
    expect(report.status).toBe("withheld");
    expect(report.questions).toBeUndefined();

    await rpc("release_assessment_results", { p_run_id: runId }, MENTOR);

    const released = (await rpc("assessment_attempt_result_for_current_user",
      { p_attempt_id: attemptId }, L1)).data as Record<string, unknown>;
    expect(released.status).toBe("graded");
    expect(released.score_points).toBe(1);
  });

  it("lets only the creator release, once, and audits it", async () => {
    seed({ resultRelease: "on_release" });
    const runId = await openRun();
    await sit(L1, runId);

    expect((await rpc("release_assessment_results", { p_run_id: runId }, L1)).error?.message).toBe("FORBIDDEN");
    expect((await rpc("release_assessment_results", { p_run_id: runId }, MENTOR)).error).toBeNull();
    // Irreversible on purpose: a mark somebody has read cannot be unpublished.
    expect((await rpc("release_assessment_results", { p_run_id: runId }, MENTOR)).error?.message)
      .toBe("ALREADY_RELEASED");
    expect(store.rows("audit_log").some((r) => r.action === "assessment.results_released")).toBe(true);
  });

  it("shows the creator their own candidates' marks regardless of the release schedule", async () => {
    seed({ resultRelease: "on_release" });
    const runId = await openRun();
    const attemptId = await sit(L1, runId);

    const asCreator = (await rpc("assessment_attempt_report", { p_attempt_id: attemptId }, MENTOR)).data as
      Record<string, unknown>;
    expect(asCreator.status).toBe("graded");
    expect(asCreator.score_points).toBe(1);
  });
});

describe("the answer key is a stricter gate than the mark", () => {
  it("withholds the key while the window is still open, even with an immediate mark", async () => {
    const runId = await openRun();
    const attemptId = await sit(L1, runId);

    const report = (await rpc("assessment_attempt_report", { p_attempt_id: attemptId }, L1)).data as
      { answers_visible: boolean; questions: Record<string, unknown>[] };

    // The total mark is there…
    expect(report.questions).toHaveLength(2);
    // …but per-question right/wrong is the key by elimination on a two-option
    // question, so it travels with the KEY gate, not the mark — null, not
    // false, because L2 has not sat it yet and false would still leak it.
    expect(report.questions[0]!.correct).toBeNull();
    expect(report.questions[1]!.correct).toBeNull();
    expect(report.answers_visible).toBe(false);
    expect(report.questions[0]!.correct_answers).toBeNull();
    expect(report.questions[0]!.explanation).toBeNull();
  });

  it("reveals per-question correctness alongside the key once the run has closed", async () => {
    const runId = await openRun();
    const attemptId = await sit(L1, runId);
    store.rows("assessment_runs").find((r) => r.id === runId)!.closes_at =
      new Date(Date.now() - 1000).toISOString();

    const report = (await rpc("assessment_attempt_report", { p_attempt_id: attemptId }, L1)).data as
      { answers_visible: boolean; questions: Record<string, unknown>[] };
    expect(report.answers_visible).toBe(true);
    expect(report.questions[0]!.correct).toBe(true);
    expect(report.questions[1]!.correct).toBe(false);
    expect(report.questions[0]!.correct_answers).toEqual(["a"]);
    expect(report.questions[0]!.explanation).toBe("Because of reason 1.");
  });

  it("reveals it on an explicit release too — that is the creator's decision to make", async () => {
    seed({ resultRelease: "on_release" });
    const runId = await openRun();
    const attemptId = await sit(L1, runId);
    await rpc("release_assessment_results", { p_run_id: runId }, MENTOR);

    const report = (await rpc("assessment_attempt_report", { p_attempt_id: attemptId }, L1)).data as
      { answers_visible: boolean };
    expect(report.answers_visible).toBe(true);
  });

  it("never shows one candidate another's report", async () => {
    const runId = await openRun();
    const attemptId = await sit(L1, runId);
    expect((await rpc("assessment_attempt_report", { p_attempt_id: attemptId }, L2)).error?.message)
      .toBe("FORBIDDEN");
  });
});

describe("the creator's run report", () => {
  it("counts what happened and averages the marks", async () => {
    const runId = await openRun();
    await sit(L1, runId);            // 1 of 2 → 5000 bps, passes (pass_bps 5000)
    await sit(L2, runId, true);      // 2 of 2 → 10000 bps

    const report = (await rpc("assessment_run_report", { p_run_id: runId }, MENTOR)).data as
      Record<string, unknown>;

    expect(report.assigned).toBe(2);
    expect(report.graded).toBe(2);
    expect(report.passed).toBe(2);
    expect(report.average_bps).toBe(7500);
    expect(report.pass_bps).toBe(5000);
  });

  it("lists candidates by score, with names and no contact details", async () => {
    const runId = await openRun();
    await sit(L1, runId);
    await sit(L2, runId, true);

    const report = (await rpc("assessment_run_report", { p_run_id: runId }, MENTOR)).data as
      { candidates: Record<string, unknown>[] };

    expect(report.candidates.map((c) => c.name)).toEqual(["Sita Learner", "Ravi Learner"]);
    // A report is not a route to somebody's email or phone.
    expect(JSON.stringify(report.candidates)).not.toMatch(/@|phone/i);
  });

  it("carries integrity signals as counts, labelled per candidate", async () => {
    const runId = await openRun();
    const started = (await rpc("start_assessment_attempt", { p_run_id: runId }, L1)).data as { attempt_id: string };
    await rpc("record_assessment_signal", { p_attempt_id: started.attempt_id, p_kind: "tab_hidden" }, L1);
    await rpc("record_assessment_signal", { p_attempt_id: started.attempt_id, p_kind: "tab_hidden" }, L1);
    await rpc("submit_assessment_attempt", { p_attempt_id: started.attempt_id, p_answers: {} }, L1);

    const report = (await rpc("assessment_run_report", { p_run_id: runId }, MENTOR)).data as
      { candidates: { signals: Record<string, number> }[] };
    expect(report.candidates[0]!.signals.tab_hidden).toBe(2);
  });

  it("does item analysis over who was SERVED each question, not everyone", async () => {
    const runId = await openRun();
    await sit(L1, runId);          // Q1 right, Q2 wrong
    await sit(L2, runId, true);    // both right

    const report = (await rpc("assessment_run_report", { p_run_id: runId }, MENTOR)).data as
      { items: { sequence_no: number; served: number; correct: number; correct_bps: number }[] };

    const q1 = report.items.find((i) => i.sequence_no === 1)!;
    const q2 = report.items.find((i) => i.sequence_no === 2)!;
    expect(q1.served).toBe(2);
    expect(q1.correct_bps).toBe(10000);
    // Half got Q2 — the number that tells a creator their own question needs work.
    expect(q2.served).toBe(2);
    expect(q2.correct_bps).toBe(5000);
  });

  it("is creator-only", async () => {
    const runId = await openRun();
    expect((await rpc("assessment_run_report", { p_run_id: runId }, L1)).error?.message).toBe("FORBIDDEN");
  });
});
