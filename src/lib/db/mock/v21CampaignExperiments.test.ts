import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./rpc";
import { seededStore, type MockStore } from "./store";

const OWNER = "v21-owner";
const LEARNER = "v21-learner";
const OUTSIDER = "v21-outsider";
const MENTOR = "v21-mentor";
const CO_MENTOR = "v21-co-mentor";
const CAMPAIGN = "v21-campaign";
const SESSION = "v21-session";
const TEMPLATE = "v21-template";
const RUN = "v21-run";
const ATTEMPT = "v21-attempt";

let store: MockStore;

function flag(key: string, enabled: boolean) {
  const row = store.rows("feature_flags").find((r) => r.key === key);
  if (!row) throw new Error(`missing flag ${key}`);
  Object.assign(row, { enabled, rollout: enabled ? "all" : "none", learner_enabled: null, mentor_enabled: null });
}

function seedActorsAndCampaign() {
  store.rows("profiles").push(
    { id: OWNER, full_name: "Owner Learner" },
    { id: LEARNER, full_name: "Joined Learner" },
    { id: OUTSIDER, full_name: "Outside Learner" },
    { id: MENTOR, full_name: "Lead Expert" },
    { id: CO_MENTOR, full_name: "Co Expert" },
  );
  store.rows("role_memberships").push(
    { user_id: OWNER, role: "learner", status: "active" },
    { user_id: LEARNER, role: "learner", status: "active" },
    { user_id: OUTSIDER, role: "learner", status: "active" },
    { user_id: MENTOR, role: "mentor", status: "active" },
    { user_id: CO_MENTOR, role: "mentor", status: "active" },
  );
  store.rows("mentor_profiles").push(
    { user_id: MENTOR, verified_title: "Lead Engineer" },
    { user_id: CO_MENTOR, verified_title: "Staff Engineer" },
  );
  store.rows("campaigns").push({
    id: CAMPAIGN, originator_id: OWNER, mentor_id: MENTOR, title: "Deployment clinic",
    vertical_key: "tech", description: "Pooled architecture review", per_learner_paise: 39900,
    viability_paise: 997500, floor_learners: 25, status: "gathering_learners",
    expires_at: new Date(Date.now() + 7 * 86400_000).toISOString(), created_at: new Date().toISOString(),
  });
  store.rows("campaign_members").push(
    { campaign_id: CAMPAIGN, user_id: OWNER },
    { campaign_id: CAMPAIGN, user_id: LEARNER },
  );
}

function seedAssessment() {
  store.rows("sessions").push({
    id: SESSION, mentor_id: MENTOR, title: "Deployment Architecture", vertical_key: "tech",
    status: "completed", price_paise: 50000, capacity: 12, scheduled_at: new Date().toISOString(),
  });
  store.rows("session_co_mentors").push({ session_id: SESSION, mentor_id: CO_MENTOR, share_bps: 3000, accepted_at: new Date().toISOString() });
  store.rows("session_participants").push({ session_id: SESSION, user_id: LEARNER, seat_status: "confirmed", attended: true });
  store.rows("assessment_templates").push({ id: TEMPLATE, creator_id: MENTOR, session_id: SESSION, title: "Architecture assessment", pass_bps: 7000 });
  store.rows("assessment_runs").push({ id: RUN, template_id: TEMPLATE });
  store.rows("assessment_attempts").push({ id: ATTEMPT, run_id: RUN, learner_id: LEARNER, status: "graded", passed: true, score_bps: 8400 });
}

beforeEach(() => {
  store = seededStore();
  seedActorsAndCampaign();
  seedAssessment();
});

describe("V21 beta flags OFF", () => {
  /**
   * ⚠️  ESTABLISHED HERE, NOT INHERITED FROM THE SEED. This relied on
   *     `enableCampaignWaitingRoom` shipping `false` in the mock seed, so it
   *     inverted the day the waiting room was switched on for offline
   *     development. A suite named "flags OFF" must set the flags off.
   */
  beforeEach(() => {
    const flag = store.rows("feature_flags")
      .find((f) => f.key === "enableCampaignWaitingRoom");
    if (flag) Object.assign(flag, { enabled: false, rollout: "none" });
  });

  it("blocks waiting-room writes without changing the campaign", async () => {
    const before = JSON.stringify(store.rows("campaigns").find((c) => c.id === CAMPAIGN));
    const result = await callRpc(store, "submit_campaign_waiting_question", { p_campaign_id: CAMPAIGN, p_body: "Please cover deployment retries." }, LEARNER);
    expect(result.error?.message).toBe("FEATURE_DISABLED");
    expect(store.rows("campaign_waiting_questions")).toHaveLength(0);
    expect(JSON.stringify(store.rows("campaigns").find((c) => c.id === CAMPAIGN))).toBe(before);
  });

  it("blocks assessed-skill issuance but does not remove verification RPC", async () => {
    const result = await callRpc(store, "issue_skill_credential", {
      p_attempt_id: ATTEMPT, p_skill_name: "Deployment Architecture", p_project_title: "Retry-safe deploy",
      p_evidence_url: "https://example.test/project", p_criteria_text: "Passed the assessment and submitted project evidence.",
      p_mentor_endorsement: "Demonstrated safe rollback and deployment reasoning.",
    }, MENTOR);
    expect(result.error?.message).toBe("FEATURE_DISABLED");
    expect((await callRpc(store, "verify_skill_credential", { p_code: "missing" }, null)).error).toBeNull();
  });
});

describe("V21 beta flags ON", () => {
  it("lets a participant ask/vote while hiding author identity from room projection", async () => {
    flag("enableCampaignWaitingRoom", true);
    const asked = await callRpc(store, "submit_campaign_waiting_question", { p_campaign_id: CAMPAIGN, p_body: "Can we review production rollback strategy?" }, LEARNER);
    expect(asked.error).toBeNull();
    const questionId = String(asked.data);
    expect((await callRpc(store, "vote_campaign_waiting_question", { p_question_id: questionId, p_voted: true }, OWNER)).error).toBeNull();
    const room = await callRpc(store, "campaign_waiting_room", { p_campaign_id: CAMPAIGN }, LEARNER);
    const question = (room.data as { questions: Record<string, unknown>[] }).questions[0]!;
    expect(question.votes).toBe(1);
    expect(question).not.toHaveProperty("askedBy");
    expect(question).not.toHaveProperty("asked_by");
  });

  it("lets organisers/mentor add resources and refuses an outsider", async () => {
    flag("enableCampaignWaitingRoom", true);
    expect((await callRpc(store, "add_campaign_waiting_resource", {
      p_campaign_id: CAMPAIGN, p_kind: "checklist", p_title: "Before the clinic", p_url: "/prep", p_note: "Bring one architecture diagram", p_sort_order: 10,
    }, MENTOR)).error).toBeNull();
    const denied = await callRpc(store, "submit_campaign_waiting_question", { p_campaign_id: CAMPAIGN, p_body: "I am not in this pool." }, OUTSIDER);
    expect(denied.error?.message).toBe("FORBIDDEN");
  });

  it("issues a passed, attended assessment credential idempotently and keeps it verifiable after kill-switch", async () => {
    flag("enableSkillCredentials", true);
    const args = {
      p_attempt_id: ATTEMPT, p_skill_name: "Deployment Architecture", p_project_title: "Retry-safe deploy",
      p_evidence_url: "https://example.test/project", p_criteria_text: "Passed the assessment and submitted project evidence.",
      p_mentor_endorsement: "Demonstrated safe rollback and deployment reasoning.",
    };
    const first = await callRpc(store, "issue_skill_credential", args, MENTOR);
    const second = await callRpc(store, "issue_skill_credential", args, MENTOR);
    expect(first.error).toBeNull();
    expect(second.data).toEqual(first.data);
    expect(store.rows("skill_credentials")).toHaveLength(1);
    flag("enableSkillCredentials", false);
    const code = String((first.data as { code: string }).code);
    const verified = await callRpc(store, "verify_skill_credential", { p_code: code }, null);
    expect((verified.data as Record<string, unknown>[])[0]!.valid).toBe(true);
  });

  it("allows an accepted co-teacher to issue and snapshots the actual endorser", async () => {
    flag("enableSkillCredentials", true);
    const result = await callRpc(store, "issue_skill_credential", {
      p_attempt_id: ATTEMPT, p_skill_name: "Deployment Architecture", p_project_title: "Retry-safe deploy",
      p_evidence_url: "https://example.test/project", p_criteria_text: "Passed the assessment and submitted project evidence.",
      p_mentor_endorsement: "Demonstrated strong architecture reasoning during the co-taught session.",
    }, CO_MENTOR);
    expect(result.error).toBeNull();
    const row = store.rows("skill_credentials")[0]!;
    expect(row.issued_by).toBe(CO_MENTOR);
    expect(row.mentor_name).toBe("Co Expert");
  });

  it("refuses issuance when session, attendance, or assessment proof is missing", async () => {
    flag("enableSkillCredentials", true);
    const args = {
      p_attempt_id: ATTEMPT, p_skill_name: "Deployment Architecture", p_project_title: "Retry-safe deploy",
      p_evidence_url: "https://example.test/project", p_criteria_text: "Passed the assessment and submitted project evidence.",
      p_mentor_endorsement: "Demonstrated safe rollback and deployment reasoning.",
    };
    store.rows("session_participants").find((p) => p.session_id === SESSION && p.user_id === LEARNER)!.attended = false;
    expect((await callRpc(store, "issue_skill_credential", args, MENTOR)).error?.message).toBe("ATTENDANCE_REQUIRED");
    store.rows("session_participants").find((p) => p.session_id === SESSION && p.user_id === LEARNER)!.attended = true;
    store.rows("assessment_attempts").find((a) => a.id === ATTEMPT)!.passed = false;
    expect((await callRpc(store, "issue_skill_credential", args, MENTOR)).error?.message).toBe("ASSESSMENT_NOT_PASSED");
  });
});
