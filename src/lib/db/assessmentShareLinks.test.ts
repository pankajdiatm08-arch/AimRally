/**
 * 121 — sit a test from a link.
 *
 * 078 could scope an assessment to a class, a cohort, or learners named one at
 * a time by username. None of that is "here is the link, anyone can take it",
 * which is what a mock test is.
 *
 * The design rule under test: redeeming a link creates the SAME
 * `assessment_assignments` row a named invitation would, so every downstream
 * rule keeps working and there is no second eligibility path to audit.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./mock/rpc";
import { MockStore, type Row } from "./mock/store";

const MENTOR = "00000000-0000-0000-0000-00000000mm01";
const L1 = "00000000-0000-0000-0000-00000000ll01";
const L2 = "00000000-0000-0000-0000-00000000ll02";
const STRANGER = "00000000-0000-0000-0000-00000000ll03";
const TEMPLATE = "aaaa0001-aaaa-4aaa-8aaa-000000000001";

let store: MockStore;
const rpc = (name: string, params: Record<string, unknown>, uid: string | null) =>
  callRpc(store, name, params, uid);

function seed(): void {
  store = new MockStore();
  for (const key of ["enableAssessments", "enableAssessmentShareLinks"]) {
    const flag = store.rows("feature_flags").find((r) => r.key === key);
    if (flag) flag.enabled = true;
    else store.rows("feature_flags").push({ key, enabled: true } satisfies Row);
  }
  store.rows("profiles").push(
    { id: MENTOR, full_name: "Anita Qualifier" },
    { id: L1, full_name: "Ravi Learner" },
    { id: L2, full_name: "Sita Learner" },
    { id: STRANGER, full_name: "Random Visitor" }
  );
  for (const id of [L1, L2, STRANGER]) {
    store.rows("role_memberships").push({ user_id: id, role: "learner", status: "active" } satisfies Row);
  }
  store.rows("role_memberships").push({ user_id: MENTOR, role: "mentor", status: "active" } satisfies Row);
  store.rows("assessment_templates").push({
    id: TEMPLATE, creator_id: MENTOR, session_id: null, cohort_id: null,
    title: "BPSC free mock test", description: "Full-length, 3 questions.", vertical_key: "bpsc",
    language: "en", cadence: "manual", next_run_at: null, cadence_timezone: "Asia/Kolkata",
    window_minutes: 1440, duration_minutes: 30, question_limit: 3,
    randomize_questions: true, randomize_options: false, unannounced: false,
    pass_bps: 4000, max_attempts: 1, status: "published",
    public_results_allowed: false, attendance_share_allowed: false,
  } satisfies Row);
  for (let i = 1; i <= 5; i++) {
    const qid = `bbbb0001-bbbb-4bbb-8bbb-0000000000${String(i).padStart(2, "0")}`;
    store.rows("assessment_questions").push({
      id: qid, template_id: TEMPLATE, sequence_no: i, kind: "single_choice",
      prompt: `Question ${i}?`, options: ["a", "b"], points: 1, active: true,
    } satisfies Row);
    store.rows("assessment_answer_keys").push({ question_id: qid, correct_answers: ["a"] } satisfies Row);
  }
}

async function openRun(): Promise<string> {
  const created = await rpc("create_assessment_run",
    { p_template_id: TEMPLATE, p_opens_at: new Date(Date.now() - 60_000).toISOString(), p_source: "manual" }, MENTOR);
  expect(created.error).toBeNull();
  return String(created.data);
}

const issue = async (runId: string, opts: Record<string, unknown> = {}) =>
  (await rpc("create_assessment_share_link", { p_run_id: runId, ...opts }, MENTOR)).data as
    { id: string; token: string };

beforeEach(() => seed());

describe("issuing a link", () => {
  it("gives an unguessable token, and only to the creator", async () => {
    const runId = await openRun();
    const link = await issue(runId, { p_label: "Telegram batch" });

    expect(link.token).toMatch(/^[0-9a-f]{32}$/);
    expect((await rpc("create_assessment_share_link", { p_run_id: runId }, L1)).error?.message).toBe("FORBIDDEN");
  });

  it("is refused when the feature is off", async () => {
    const runId = await openRun();
    store.rows("feature_flags").find((r) => r.key === "enableAssessmentShareLinks")!.enabled = false;
    expect((await rpc("create_assessment_share_link", { p_run_id: runId }, MENTOR)).error?.message)
      .toBe("FEATURE_DISABLED");
  });

  it("refuses an expiry already in the past", async () => {
    const runId = await openRun();
    expect((await rpc("create_assessment_share_link",
      { p_run_id: runId, p_expires_at: new Date(Date.now() - 1000).toISOString() }, MENTOR)).error?.message)
      .toBe("VALIDATION_FAILED");
  });

  it("audits the issue, because a live link is a way into an exam", async () => {
    const runId = await openRun();
    await issue(runId);
    expect(store.rows("audit_log").some((r) => r.action === "assessment.share_link_created")).toBe(true);
  });
});

describe("the preview a visitor sees before signing in", () => {
  it("shows enough to decide, and not one question", async () => {
    const runId = await openRun();
    const link = await issue(runId);

    const preview = (await rpc("assessment_share_link_preview", { p_token: link.token }, null)).data as Record<string, unknown>;
    expect(preview.title).toBe("BPSC free mock test");
    expect(preview.duration_minutes).toBe(30);
    // The count they will FACE, not the size of the pool it is drawn from.
    expect(preview.question_count).toBe(3);
    expect(preview.open_now).toBe(true);
    // Nothing about the paper leaks through a public token.
    expect(JSON.stringify(preview)).not.toMatch(/Question \d\?/);
    expect(JSON.stringify(preview)).not.toMatch(/correct_answers|options/);
  });

  it("answers a bad, revoked or expired token identically — null, never a distinct error", async () => {
    const runId = await openRun();
    const link = await issue(runId);

    expect((await rpc("assessment_share_link_preview", { p_token: "not-a-real-token" }, null)).data).toBeNull();

    await rpc("set_assessment_share_link_enabled", { p_link_id: link.id, p_enabled: false }, MENTOR);
    // A distinct failure would confirm which tokens exist.
    expect((await rpc("assessment_share_link_preview", { p_token: link.token }, null)).data).toBeNull();
  });
});

describe("redeeming", () => {
  it("makes an ordinary assignment, so the existing attempt path just works", async () => {
    const runId = await openRun();
    const link = await issue(runId);

    const redeemed = await rpc("redeem_assessment_share_link", { p_token: link.token }, L1);
    expect(redeemed.error).toBeNull();

    // The whole design: eligibility comes from the same row a named invitation
    // creates, not from a parallel code path.
    expect(store.rows("assessment_assignments").some((r) => r.run_id === runId && r.learner_id === L1)).toBe(true);

    const started = await rpc("start_assessment_attempt", { p_run_id: runId }, L1);
    expect(started.error).toBeNull();
    const payload = (await rpc("assessment_attempt_payload",
      { p_attempt_id: (started.data as { attempt_id: string }).attempt_id }, L1)).data as { questions: unknown[] };
    expect(payload.questions).toHaveLength(3);
  });

  it("is idempotent — a refresh is not a second use", async () => {
    const runId = await openRun();
    const link = await issue(runId, { p_max_uses: 1 });

    const first = await rpc("redeem_assessment_share_link", { p_token: link.token }, L1);
    const second = await rpc("redeem_assessment_share_link", { p_token: link.token }, L1);

    expect((first.data as { already_redeemed: boolean }).already_redeemed).toBe(false);
    expect((second.data as { already_redeemed: boolean }).already_redeemed).toBe(true);
    // One person, one use — otherwise a refresh would burn a single-use link.
    expect(Number(store.rows("assessment_share_links")[0]!.uses)).toBe(1);
  });

  it("counts people against max_uses and then refuses", async () => {
    const runId = await openRun();
    const link = await issue(runId, { p_max_uses: 1 });

    expect((await rpc("redeem_assessment_share_link", { p_token: link.token }, L1)).error).toBeNull();
    expect((await rpc("redeem_assessment_share_link", { p_token: link.token }, L2)).error?.message)
      .toBe("LINK_EXHAUSTED");
    // And the exhausted link stops previewing, so nobody is invited to a dead end.
    expect((await rpc("assessment_share_link_preview", { p_token: link.token }, null)).data).toBeNull();
  });

  it("refuses a revoked link, an expired one, and a closed window", async () => {
    const runId = await openRun();
    const revoked = await issue(runId);
    await rpc("set_assessment_share_link_enabled", { p_link_id: revoked.id, p_enabled: false }, MENTOR);
    expect((await rpc("redeem_assessment_share_link", { p_token: revoked.token }, L1)).error?.message).toBe("NOT_FOUND");

    const live = await issue(runId);
    store.rows("assessment_share_links").find((r) => r.id === live.id)!.expires_at =
      new Date(Date.now() - 1000).toISOString();
    expect((await rpc("redeem_assessment_share_link", { p_token: live.token }, L1)).error?.message).toBe("LINK_EXPIRED");

    const third = await issue(runId);
    store.rows("assessment_runs").find((r) => r.id === runId)!.closes_at = new Date(Date.now() - 1000).toISOString();
    expect((await rpc("redeem_assessment_share_link", { p_token: third.token }, L2)).error?.message).toBe("WINDOW_CLOSED");
  });

  it("requires sign-in and the learner role", async () => {
    const runId = await openRun();
    const link = await issue(runId);

    expect((await rpc("redeem_assessment_share_link", { p_token: link.token }, null)).error?.message)
      .toBe("UNAUTHENTICATED");

    store.rows("role_memberships")
      .filter((r) => r.user_id === STRANGER)
      .forEach((r) => { r.status = "revoked"; });
    expect((await rpc("redeem_assessment_share_link", { p_token: link.token }, STRANGER)).error?.message)
      .toBe("ROLE_NOT_HELD");
  });

  it("refuses the creator sitting their own test", async () => {
    const runId = await openRun();
    const link = await issue(runId);
    // Their own attempt would pollute the result set they are reading.
    expect((await rpc("redeem_assessment_share_link", { p_token: link.token }, MENTOR)).error?.message)
      .toBe("CONFLICT");
  });

  it("rate-limits redemption, because a token is a public URL", async () => {
    const runId = await openRun();
    const link = await issue(runId);
    for (let i = 0; i < 20; i++) {
      await rpc("redeem_assessment_share_link", { p_token: link.token }, L1);
    }
    expect((await rpc("redeem_assessment_share_link", { p_token: link.token }, L1)).error?.message)
      .toBe("RATE_LIMITED");
  });

  it("does not let a link widen the per-candidate attempt limit", async () => {
    const runId = await openRun();
    const link = await issue(runId);
    await rpc("redeem_assessment_share_link", { p_token: link.token }, L1);

    const first = await rpc("start_assessment_attempt", { p_run_id: runId }, L1);
    await rpc("submit_assessment_attempt",
      { p_attempt_id: (first.data as { attempt_id: string }).attempt_id, p_answers: {} }, L1);

    // max_attempts is 1. Redeeming again must not buy another go.
    await rpc("redeem_assessment_share_link", { p_token: link.token }, L1);
    expect((await rpc("start_assessment_attempt", { p_run_id: runId }, L1)).error?.message)
      .toBe("ATTEMPT_LIMIT_REACHED");
  });
});

describe("the creator's view of their links", () => {
  it("lists usage, and shows nobody else's", async () => {
    const runId = await openRun();
    await issue(runId, { p_label: "Batch A" });
    await issue(runId, { p_label: "Batch B", p_max_uses: 5 });

    const mine = (await rpc("assessment_share_links_for_run", { p_run_id: runId }, MENTOR)).data as
      { label: string; uses: number }[];
    expect(mine).toHaveLength(2);
    expect(mine.map((l) => l.label).sort()).toEqual(["Batch A", "Batch B"]);

    expect((await rpc("assessment_share_links_for_run", { p_run_id: runId }, L1)).data).toEqual([]);
  });
});
