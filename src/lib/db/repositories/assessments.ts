/** Assessments, scheduled runs and learner-controlled public result links (078). */
import type {
  AssessmentAttemptPayload, AssessmentCadence, AssessmentQuestionKind,
  AssessmentPrivateResult, AssessmentResult, AssessmentRunSummary, AssessmentTemplateSummary,
  PublicAssessmentResult, AssessmentCreatorDetail,
  AssessmentAttemptReport, AssessmentRunReport,
} from "../types";
import { assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

function template(row: Record<string, unknown>): AssessmentTemplateSummary {
  return {
    id: String(row.id ?? ""), title: String(row.title ?? ""),
    description: row.description == null ? null : String(row.description),
    cadence: String(row.cadence ?? "manual") as AssessmentCadence,
    nextRunAt: row.next_run_at == null ? null : String(row.next_run_at),
    status: String(row.status ?? "draft") as AssessmentTemplateSummary["status"],
    questionCount: Number(row.question_count ?? 0), runCount: Number(row.run_count ?? 0),
    publicResultsAllowed: row.public_results_allowed === true,
    attendanceShareAllowed: row.attendance_share_allowed === true,
    createdAt: String(row.created_at ?? ""),
  };
}

function run(row: Record<string, unknown>): AssessmentRunSummary {
  return {
    runId: String(row.run_id ?? ""), templateId: String(row.template_id ?? ""), title: String(row.title ?? ""),
    description: row.description == null ? null : String(row.description),
    creatorName: row.creator_name == null ? null : String(row.creator_name),
    opensAt: String(row.opens_at ?? ""), closesAt: String(row.closes_at ?? ""),
    runStatus: String(row.run_status ?? "scheduled") as AssessmentRunSummary["runStatus"],
    attemptId: row.attempt_id == null ? null : String(row.attempt_id),
    attemptStatus: row.attempt_status == null ? null : String(row.attempt_status) as AssessmentRunSummary["attemptStatus"],
    scoreBps: row.score_bps == null ? null : Number(row.score_bps),
    passed: row.passed == null ? null : row.passed === true,
    publicCode: row.public_code == null ? null : String(row.public_code),
  };
}

export function assessmentsRepo(client: ClientGetter) {
  return {
    async listForLearner(): Promise<AssessmentRunSummary[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("assessments_for_current_user", {});
      assertOk(error);
      return ((data ?? []) as Record<string, unknown>[]).map(run);
    },

    async listForCreator(): Promise<AssessmentTemplateSummary[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("assessment_templates_for_creator", {});
      assertOk(error);
      return ((data ?? []) as Record<string, unknown>[]).map(template);
    },

    async detailForCreator(id: string): Promise<AssessmentCreatorDetail> {
      const sb = await client();
      const { data, error } = await sb.rpc("assessment_template_for_creator", { p_template_id: id });
      assertOk(error);
      const row = (data ?? {}) as Record<string, unknown>;
      return {
        id: String(row.id ?? id), title: String(row.title ?? ""), description: row.description == null ? null : String(row.description),
        sessionId: row.session_id == null ? null : String(row.session_id), cohortId: row.cohort_id == null ? null : String(row.cohort_id),
        verticalKey: row.vertical_key == null ? null : String(row.vertical_key), language: String(row.language ?? "en"),
        cadence: String(row.cadence ?? "manual") as AssessmentCreatorDetail["cadence"], nextRunAt: row.next_run_at == null ? null : String(row.next_run_at),
        cadenceTimezone: String(row.cadence_timezone ?? "Asia/Kolkata"), windowMinutes: Number(row.window_minutes ?? 1440),
        durationMinutes: Number(row.duration_minutes ?? 30), questionLimit: Number(row.question_limit ?? 10),
        randomizeQuestions: row.randomize_questions === true, randomizeOptions: row.randomize_options === true, unannounced: row.unannounced === true,
        passBps: Number(row.pass_bps ?? 4000), maxAttempts: Number(row.max_attempts ?? 1),
        status: String(row.status ?? "draft") as AssessmentCreatorDetail["status"], publicResultsAllowed: row.public_results_allowed === true,
        attendanceShareAllowed: row.attendance_share_allowed === true,
        // 123: defaults to the SQL default rather than null on an older row.
        resultRelease: row.result_release === "on_release" ? "on_release" : "immediate",
        questions: Array.isArray(row.questions) ? (row.questions as Record<string, unknown>[]).map((q) => ({
          id: String(q.id ?? ""), sequenceNo: Number(q.sequence_no ?? 0), kind: String(q.kind ?? "single_choice") as AssessmentCreatorDetail["questions"][number]["kind"],
          prompt: String(q.prompt ?? ""), options: Array.isArray(q.options) ? q.options.map(String) : [],
          correctAnswers: Array.isArray(q.correct_answers) ? q.correct_answers.map(String) : [], points: Number(q.points ?? 1),
          explanation: q.explanation == null ? null : String(q.explanation), active: q.active !== false,
        })) : [],
        runs: Array.isArray(row.runs) ? (row.runs as Record<string, unknown>[]).map((r) => ({
          id: String(r.id ?? ""), source: String(r.source ?? "manual") as "manual" | "scheduled", opensAt: String(r.opens_at ?? ""),
          closesAt: String(r.closes_at ?? ""), status: String(r.status ?? "scheduled") as AssessmentCreatorDetail["runs"][number]["status"],
          assignedCount: Number(r.assigned_count ?? 0), submittedCount: Number(r.submitted_count ?? 0),
        })) : [],
      };
    },

    async createTemplate(input: {
      sessionId: string | null; cohortId: string | null; title: string; description: string | null;
      verticalKey: string | null; language: string; cadence: AssessmentCadence; nextRunAt: string | null;
      cadenceTimezone: string; windowMinutes: number; durationMinutes: number; questionLimit: number;
      randomizeQuestions: boolean; randomizeOptions: boolean; unannounced: boolean; passBps: number;
      maxAttempts: number; publicResultsAllowed: boolean; attendanceShareAllowed: boolean;
    }): Promise<string> {
      const sb = await client();
      const { data, error } = await sb.rpc("create_assessment_template", {
        p_session_id: input.sessionId, p_cohort_id: input.cohortId, p_title: input.title,
        p_description: input.description, p_vertical_key: input.verticalKey, p_language: input.language,
        p_cadence: input.cadence, p_next_run_at: input.nextRunAt, p_cadence_timezone: input.cadenceTimezone,
        p_window_minutes: input.windowMinutes, p_duration_minutes: input.durationMinutes,
        p_question_limit: input.questionLimit, p_randomize_questions: input.randomizeQuestions,
        p_randomize_options: input.randomizeOptions, p_unannounced: input.unannounced,
        p_pass_bps: input.passBps, p_max_attempts: input.maxAttempts,
        p_public_results_allowed: input.publicResultsAllowed,
        p_attendance_share_allowed: input.attendanceShareAllowed,
      });
      assertOk(error); return String(data ?? "");
    },

    async upsertQuestion(input: {
      templateId: string; questionId: string | null; sequenceNo: number; kind: AssessmentQuestionKind;
      prompt: string; options: string[]; correctAnswers: string[]; points: number; explanation: string | null;
    }): Promise<string> {
      const sb = await client();
      const { data, error } = await sb.rpc("upsert_assessment_question", {
        p_template_id: input.templateId, p_question_id: input.questionId, p_sequence_no: input.sequenceNo,
        p_kind: input.kind, p_prompt: input.prompt, p_options: input.options,
        p_correct_answers: input.correctAnswers, p_points: input.points, p_explanation: input.explanation,
      });
      assertOk(error); return String(data ?? "");
    },

    async publishTemplate(id: string): Promise<void> {
      const sb = await client(); const { error } = await sb.rpc("publish_assessment_template", { p_template_id: id }); assertOk(error);
    },

    async createRun(templateId: string, opensAt: string): Promise<string> {
      const sb = await client(); const { data, error } = await sb.rpc("create_assessment_run", { p_template_id: templateId, p_opens_at: opensAt, p_source: "manual" }); assertOk(error); return String(data ?? "");
    },

    async assignLearner(runId: string, username: string, required: boolean): Promise<string> {
      const sb = await client(); const { data, error } = await sb.rpc("assign_assessment_learner", { p_run_id: runId, p_username: username, p_required: required }); assertOk(error); return String(data ?? "");
    },

    async start(runId: string): Promise<{ attemptId: string; attemptNo: number }> {
      const sb = await client(); const { data, error } = await sb.rpc("start_assessment_attempt", { p_run_id: runId }); assertOk(error);
      const row = (data ?? {}) as Record<string, unknown>; return { attemptId: String(row.attempt_id ?? ""), attemptNo: Number(row.attempt_no ?? 1) };
    },

    async payload(attemptId: string): Promise<AssessmentAttemptPayload> {
      const sb = await client(); const { data, error } = await sb.rpc("assessment_attempt_payload", { p_attempt_id: attemptId }); assertOk(error);
      const row = (data ?? {}) as Record<string, unknown>;
      return {
        attemptId: String(row.attempt_id ?? attemptId), attemptNo: Number(row.attempt_no ?? 1),
        status: String(row.status ?? "in_progress") as AssessmentAttemptPayload["status"], title: String(row.title ?? ""),
        description: row.description == null ? null : String(row.description), durationMinutes: Number(row.duration_minutes ?? 30),
        opensAt: String(row.opens_at ?? ""), closesAt: String(row.closes_at ?? ""), randomizeOptions: row.randomize_options === true,
        // 120: the clock that is actually enforced, and the answers already
        // saved — which is what makes a reload resume rather than restart.
        deadlineAt: row.deadline_at == null ? null : String(row.deadline_at),
        savedAnswers: (row.saved_answers ?? {}) as Record<string, string[]>,
        publicResultsAllowed: row.public_results_allowed === true, attendanceShareAllowed: row.attendance_share_allowed === true,
        questions: Array.isArray(row.questions) ? (row.questions as Record<string, unknown>[]).map((q) => ({
          id: String(q.id ?? ""), kind: String(q.kind ?? "single_choice") as AssessmentAttemptPayload["questions"][number]["kind"],
          prompt: String(q.prompt ?? ""), options: Array.isArray(q.options) ? q.options.map(String) : [], points: Number(q.points ?? 1),
        })) : [],
      };
    },

    /**
     * Save ONE answer as the candidate works (120). Last write wins, so this
     * is idempotent and safe to fire on every change.
     */
    async saveAnswer(attemptId: string, questionId: string, answers: string[]): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("save_assessment_answer", {
        p_attempt_id: attemptId, p_question_id: questionId, p_answers: answers,
      });
      assertOk(error);
    },

    /**
     * Record an integrity signal (120).
     *
     * ⚠️  ADVISORY, AND IT MUST NOT BLOCK THE EXAM. A failure here is
     *     swallowed by the caller: losing a tab-switch count is a nuisance,
     *     losing a candidate's answer because the counter was down is not.
     */
    async recordSignal(attemptId: string, kind: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("record_assessment_signal", {
        p_attempt_id: attemptId, p_kind: kind,
      });
      assertOk(error);
    },

    /**
     * The candidate's own detailed report (122) — or the creator reading one
     * candidate's paper. Returns a `withheld` shape when marks are held, and
     * the answer key stays null until the stricter gate opens.
     */
    async attemptReport(attemptId: string): Promise<AssessmentAttemptReport> {
      const sb = await client();
      const { data, error } = await sb.rpc("assessment_attempt_report", { p_attempt_id: attemptId });
      assertOk(error);
      const row = (data ?? {}) as Record<string, unknown>;
      if (String(row.status) !== "graded") {
        return {
          status: "withheld",
          attemptId: String(row.attempt_id ?? attemptId),
          title: String(row.title ?? ""),
          submittedAt: row.submitted_at == null ? null : String(row.submitted_at),
        };
      }
      return {
        status: "graded",
        attemptId: String(row.attempt_id ?? attemptId),
        title: String(row.title ?? ""),
        submittedAt: row.submitted_at == null ? null : String(row.submitted_at),
        scorePoints: Number(row.score_points ?? 0),
        maxPoints: Number(row.max_points ?? 0),
        scoreBps: Number(row.score_bps ?? 0),
        passed: row.passed === true,
        passBps: Number(row.pass_bps ?? 0),
        answersVisible: row.answers_visible === true,
        questions: Array.isArray(row.questions)
          ? (row.questions as Record<string, unknown>[]).map((q) => ({
              id: String(q.id ?? ""),
              prompt: String(q.prompt ?? ""),
              points: Number(q.points ?? 0),
              given: Array.isArray(q.given) ? q.given.map(String) : [],
              answered: q.answered === true,
              // Tri-state, not coerced to boolean: `null` means "not revealed
              // yet", same gate as `correctAnswers` — collapsing it to
              // `false` would render every unrevealed answer as "incorrect".
              correct: q.correct == null ? null : q.correct === true,
              correctAnswers: Array.isArray(q.correct_answers) ? q.correct_answers.map(String) : null,
              explanation: q.explanation == null ? null : String(q.explanation),
              options: Array.isArray(q.options) ? q.options.map(String) : null,
            }))
          : [],
      };
    },

    /** The creator's report for one run (122), including item analysis. */
    async runReport(runId: string): Promise<AssessmentRunReport> {
      const sb = await client();
      const { data, error } = await sb.rpc("assessment_run_report", { p_run_id: runId });
      assertOk(error);
      const row = (data ?? {}) as Record<string, unknown>;
      return {
        runId: String(row.run_id ?? runId),
        title: String(row.title ?? ""),
        opensAt: String(row.opens_at ?? ""),
        closesAt: String(row.closes_at ?? ""),
        status: String(row.status ?? ""),
        resultRelease: row.result_release === "on_release" ? "on_release" : "immediate",
        resultsReleasedAt: row.results_released_at == null ? null : String(row.results_released_at),
        passBps: Number(row.pass_bps ?? 0),
        assigned: Number(row.assigned ?? 0),
        started: Number(row.started ?? 0),
        graded: Number(row.graded ?? 0),
        inProgress: Number(row.in_progress ?? 0),
        passed: Number(row.passed ?? 0),
        averageBps: Number(row.average_bps ?? 0),
        candidates: Array.isArray(row.candidates)
          ? (row.candidates as Record<string, unknown>[]).map((c) => ({
              attemptId: String(c.attempt_id ?? ""),
              learnerId: String(c.learner_id ?? ""),
              name: c.name == null ? null : String(c.name),
              status: String(c.status ?? ""),
              scorePoints: c.score_points == null ? null : Number(c.score_points),
              maxPoints: c.max_points == null ? null : Number(c.max_points),
              scoreBps: c.score_bps == null ? null : Number(c.score_bps),
              passed: c.passed == null ? null : c.passed === true,
              submittedAt: c.submitted_at == null ? null : String(c.submitted_at),
              signals: (c.signals ?? {}) as Record<string, number>,
            }))
          : [],
        items: Array.isArray(row.items)
          ? (row.items as Record<string, unknown>[]).map((i) => ({
              id: String(i.id ?? ""),
              sequenceNo: Number(i.sequence_no ?? 0),
              prompt: String(i.prompt ?? ""),
              served: Number(i.served ?? 0),
              correct: Number(i.correct ?? 0),
              correctBps: i.correct_bps == null ? null : Number(i.correct_bps),
            }))
          : [],
      };
    },

    /**
     * Choose when marks appear for this test (123).
     *
     * Refused back to `immediate` while graded attempts are held — that would
     * be an unaudited release; `releaseResults` is the recorded path.
     */
    async setResultRelease(templateId: string, mode: "immediate" | "on_release"): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("set_assessment_result_release", {
        p_template_id: templateId, p_mode: mode,
      });
      assertOk(error);
    },

    /** Release marks for a run (122). Irreversible, and audited. */
    async releaseResults(runId: string): Promise<{ releasedAt: string; gradedAttempts: number }> {
      const sb = await client();
      const { data, error } = await sb.rpc("release_assessment_results", { p_run_id: runId });
      assertOk(error);
      const row = (data ?? {}) as Record<string, unknown>;
      return {
        releasedAt: String(row.released_at ?? ""),
        gradedAttempts: Number(row.graded_attempts ?? 0),
      };
    },

    async resultForAttempt(attemptId: string): Promise<AssessmentPrivateResult> {
      const sb = await client();
      const { data, error } = await sb.rpc("assessment_attempt_result_for_current_user", { p_attempt_id: attemptId });
      assertOk(error);
      const row = (data ?? {}) as Record<string, unknown>;
      return {
        attemptId: String(row.attempt_id ?? attemptId),
        scorePoints: Number(row.score_points ?? 0),
        maxPoints: Number(row.max_points ?? 0),
        scoreBps: Number(row.score_bps ?? 0),
        passed: row.passed === true,
        submittedAt: row.submitted_at == null ? null : String(row.submitted_at),
        publicEnabled: row.public_enabled === true,
        publicCode: row.public_code == null ? null : String(row.public_code),
        shareAttendance: row.share_attendance === true,
        disclosureText: row.disclosure_text == null ? null : String(row.disclosure_text),
        publicResultsAllowed: row.public_results_allowed === true,
        attendanceShareAllowed: row.attendance_share_allowed === true,
        attendanceConfirmed: row.attendance_confirmed == null ? null : row.attendance_confirmed === true,
      };
    },

    async submit(attemptId: string, answers: Record<string, string[]>): Promise<AssessmentResult> {
      const sb = await client(); const { data, error } = await sb.rpc("submit_assessment_attempt", { p_attempt_id: attemptId, p_answers: answers }); assertOk(error);
      const row = (data ?? {}) as Record<string, unknown>; return {
        attemptId: String(row.attempt_id ?? attemptId), scorePoints: Number(row.score_points ?? 0),
        maxPoints: Number(row.max_points ?? 0), scoreBps: Number(row.score_bps ?? 0), passed: row.passed === true,
      };
    },

    async publishResult(input: { attemptId: string; publish: boolean; shareAttendance: boolean; disclosureText: string | null }): Promise<string | null> {
      const sb = await client(); const { data, error } = await sb.rpc("publish_assessment_result", {
        p_attempt_id: input.attemptId, p_publish: input.publish, p_share_attendance: input.shareAttendance, p_disclosure_text: input.disclosureText,
      }); assertOk(error); return data == null ? null : String(data);
    },

    async publicResult(code: string): Promise<PublicAssessmentResult | null> {
      const sb = await client(); const { data, error } = await sb.rpc("public_assessment_result", { p_code: code }); assertOk(error);
      const row = ((data ?? []) as Record<string, unknown>[])[0]; if (!row) return null;
      return {
        code: String(row.code ?? code), learnerUsername: row.learner_username == null ? null : String(row.learner_username),
        learnerName: row.learner_name == null ? null : String(row.learner_name), title: String(row.title ?? ""),
        description: row.description == null ? null : String(row.description), creatorName: row.creator_name == null ? null : String(row.creator_name),
        scorePoints: Number(row.score_points ?? 0), maxPoints: Number(row.max_points ?? 0), scoreBps: Number(row.score_bps ?? 0),
        passed: row.passed === true, submittedAt: String(row.submitted_at ?? ""),
        attendanceConfirmed: row.attendance_confirmed == null ? null : row.attendance_confirmed === true,
        disclosureText: row.disclosure_text == null ? null : String(row.disclosure_text),
        verificationLabel: String(row.verification_label ?? "Platform assessment result"),
      };
    },

    async sweep(): Promise<{ runsCreated: number }> {
      const sb = await client(); const { data, error } = await sb.rpc("generate_due_assessment_runs", {}); assertOk(error);
      const row = (data ?? {}) as Record<string, unknown>; return { runsCreated: Number(row.runs_created ?? 0) };
    },
  };
}
