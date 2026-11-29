import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./rpc";
import { MockStore, type Row } from "./store";

const ADMIN = "10000000-0000-4000-8000-000000000001";
const PARTNER = "10000000-0000-4000-8000-000000000002";
const L1 = "10000000-0000-4000-8000-000000000003";
const L2 = "10000000-0000-4000-8000-000000000004";
const L3 = "10000000-0000-4000-8000-000000000005";
const DUAL = "10000000-0000-4000-8000-000000000006";
const SESSION = "20000000-0000-4000-8000-000000000001";
const ADVISORY = "30000000-0000-4000-8000-000000000001";

let store: MockStore;
const future = () => new Date(Date.now() + 7 * 86_400_000).toISOString();

function push(table: string, rows: Row[]): void {
  store.rows(table).push(...rows);
}

function seed(): void {
  store = new MockStore();
  push("profiles", [
    { id: ADMIN, full_name: "Platform Admin", email: "admin@mock-staff.local", active_role: "admin", is_internal: true },
    { id: PARTNER, full_name: "Asha Partner", email: "asha@example.test", active_role: "mentor" },
    { id: L1, full_name: "Learner One", email: "one@example.test", active_role: "learner" },
    { id: L2, full_name: "Learner Two", email: "two@example.test", active_role: "learner" },
    { id: L3, full_name: "Learner Three", email: "three@example.test", active_role: "learner" },
    { id: DUAL, full_name: "Dual Account", email: "dual@example.test", active_role: "learner" },
  ]);
  push("role_memberships", [
    { user_id: ADMIN, role: "admin", status: "active" },
    { user_id: PARTNER, role: "mentor", status: "active" },
    { user_id: L1, role: "learner", status: "active" },
    { user_id: L2, role: "learner", status: "active" },
    { user_id: L3, role: "learner", status: "active" },
    { user_id: DUAL, role: "learner", status: "active" },
    { user_id: DUAL, role: "mentor", status: "active" },
  ]);
  push("admin_profiles", [{ user_id: ADMIN, scopes: ["platform", "safety", "finance", "verification"] }]);
  push("mentor_profiles", [
    { user_id: PARTNER, verified_title: "Verified industry practitioner", kyc_status: "verified" },
    { user_id: DUAL, verified_title: "Verified dual-role practitioner", kyc_status: "verified" },
  ]);
  push("feature_flags", [
    { key: "enableSessionQuestions", enabled: true, learner_enabled: null, mentor_enabled: null, anonymous_enabled: true },
    { key: "enablePreJoinQuestions", enabled: true, learner_enabled: null, mentor_enabled: null, anonymous_enabled: true },
    { key: "enableLearningCircles", enabled: true, learner_enabled: null, mentor_enabled: false, anonymous_enabled: false },
    { key: "enableCareerAdvisory", enabled: true, learner_enabled: null, mentor_enabled: null, anonymous_enabled: false },
    { key: "enableVocationalLearning", enabled: false, learner_enabled: null, mentor_enabled: null, anonymous_enabled: false },
  ]);
  push("verticals", [
    { key: "general", label: "Anything else", category: "research", enabled: true },
    { key: "solar_technician", label: "Solar technician readiness", category: "vocational", enabled: false },
    { key: "industrial_fitter", label: "Industrial fitter readiness", category: "vocational", enabled: false },
    { key: "field_service", label: "Field service technician readiness", category: "vocational", enabled: false },
    { key: "gig_worker_readiness", label: "Gig-worker readiness", category: "vocational", enabled: false },
  ]);
  push("topics", [
    { slug: "sql-interview", label: "SQL interview", status: "active" },
    { slug: "solar-safety", label: "Solar safety", status: "active" },
    { slug: "customer-service", label: "Customer service", status: "active" },
  ]);
  push("sessions", [{
    id: SESSION, mentor_id: PARTNER, title: "SQL troubleshooting clinic", vertical_key: "general",
    status: "scheduled", scheduled_at: future(), timezone: "Asia/Kolkata", price_paise: 69900,
    capacity: 12, floor_learners: 5, language: "en", mode: "video",
  }]);
}

beforeEach(seed);

describe("pre-join questions", () => {
  it("keeps unanswered prospect questions private, publishes only answered Q&A, and hides identity", async () => {
    const asked = await callRpc(store, "ask_prejoin_question", {
      p_session_id: SESSION,
      p_body: "Will the class include query-plan troubleshooting examples?",
    }, L1);
    expect(asked.error).toBeNull();
    const id = String(asked.data);

    const publicBefore = await callRpc(store, "list_questions", { p_session_id: SESSION }, null);
    expect(publicBefore.data).toEqual([]);

    const mine = await callRpc(store, "list_questions", { p_session_id: SESSION }, L1);
    expect((mine.data as Row[])[0]).toMatchObject({
      id, question_kind: "pre_join", mine: true, anonymous: true, asker_id: L1,
    });

    const answered = await callRpc(store, "answer_question", {
      p_question_id: id,
      p_answer: "Yes. We will compare an index scan and a full scan using a reusable sample dataset.",
    }, PARTNER);
    expect(answered.error).toBeNull();

    const publicAfter = await callRpc(store, "list_questions", { p_session_id: SESSION }, null);
    expect(publicAfter.error).toBeNull();
    expect((publicAfter.data as Row[])[0]).toMatchObject({
      id, question_kind: "pre_join", anonymous: true, asker_id: null, asker_name: null,
    });
  });

  it("refuses contact details, duplicates, self-votes and excess open questions", async () => {
    const contact = await callRpc(store, "ask_prejoin_question", {
      p_session_id: SESSION,
      p_body: "Please call me on 9876543210 before I pay for the class.",
    }, L1);
    expect(contact.error?.message).toContain("QUESTION_CONTENT_NOT_ALLOWED");

    const first = await callRpc(store, "ask_prejoin_question", {
      p_session_id: SESSION,
      p_body: "Does the session include a practical SQL mock interview?",
    }, L1);
    expect(first.error).toBeNull();

    const duplicate = await callRpc(store, "ask_prejoin_question", {
      p_session_id: SESSION,
      p_body: "Does the session include a practical SQL mock interview?",
    }, L2);
    expect(duplicate.error?.message).toContain("DUPLICATE_QUESTION");

    const selfVote = await callRpc(store, "vote_question", { p_question_id: first.data }, L1);
    expect(selfVote.error?.message).toContain("SELF_VOTE_NOT_ALLOWED");

    store.rows("session_question_settings").push({
      session_id: SESSION, prejoin_enabled: true, max_open_per_learner: 1,
      updated_by: PARTNER, updated_at: new Date().toISOString(),
    });
    // Remove rate-limit rows so the assertion reaches the independent open-question guard.
    store.rows("rate_limit_hits").splice(0);
    const overLimit = await callRpc(store, "ask_prejoin_question", {
      p_session_id: SESSION,
      p_body: "Will I receive a checklist after the live walkthrough?",
    }, L1);
    expect(overLimit.error?.message).toContain("OPEN_QUESTION_LIMIT");
  });

  it("sets votes idempotently and hides pre-join Q&A when its release flag is off", async () => {
    const asked = await callRpc(store, "ask_prejoin_question", {
      p_session_id: SESSION,
      p_body: "Will the clinic include a reusable interview feedback rubric?",
    }, L1);
    expect(asked.error).toBeNull();
    await callRpc(store, "answer_question", {
      p_question_id: asked.data,
      p_answer: "Yes. The rubric is explained during the class and can be reused for practice.",
    }, PARTNER);

    const first = await callRpc(store, "vote_question", {
      p_question_id: asked.data, p_voted: true,
    }, L2);
    const retry = await callRpc(store, "vote_question", {
      p_question_id: asked.data, p_voted: true,
    }, L2);
    expect(first.data).toEqual({ voted: true });
    expect(retry.data).toEqual({ voted: true });
    expect(store.rows("question_votes").filter((row) => row.question_id === asked.data)).toHaveLength(1);

    const flag = store.rows("feature_flags").find((row) => row.key === "enablePreJoinQuestions")!;
    flag.enabled = false;
    const hidden = await callRpc(store, "list_questions", { p_session_id: SESSION }, null);
    expect(hidden.data).toEqual([]);
    const blockedVote = await callRpc(store, "vote_question", {
      p_question_id: asked.data, p_voted: false,
    }, L2);
    expect(blockedVote.error?.message).toContain("FEATURE_DISABLED");
  });

  it("lets the creator close and moderate the public Q&A with an audit trail", async () => {
    const asked = await callRpc(store, "ask_prejoin_question", {
      p_session_id: SESSION,
      p_body: "Which SQL version will be used for the demonstrations?",
    }, L1);
    expect(asked.error).toBeNull();
    const closed = await callRpc(store, "set_prejoin_questions", {
      p_session_id: SESSION, p_enabled: false,
    }, PARTNER);
    expect(closed.error).toBeNull();
    const refused = await callRpc(store, "ask_prejoin_question", {
      p_session_id: SESSION,
      p_body: "Does the class include a follow-up practice worksheet?",
    }, L2);
    expect(refused.error?.message).toContain("PREJOIN_QUESTIONS_CLOSED");

    const hidden = await callRpc(store, "moderate_session_question", {
      p_question_id: asked.data, p_hidden: true, p_reason: "Duplicate of the published agenda",
    }, PARTNER);
    expect(hidden.error).toBeNull();
    const mine = await callRpc(store, "list_questions", { p_session_id: SESSION }, L1);
    expect(mine.data).toEqual([]);
    expect(store.rows("audit_log").some((row) => row.action === "session.question_hidden")).toBe(true);
  });
});

describe("privacy-first learning circles", () => {
  const profile = (alias: string, city: string, topics: string[]) => ({
    p_display_alias: alias, p_city_code: city.toLowerCase(), p_city_label: city,
    p_area_label: "Central", p_radius_km: 10, p_online_ok: true, p_in_person_ok: false,
    p_languages: ["en", "hi"], p_topic_slugs: topics,
    p_availability_summary: "Weekday evenings", p_intro: "Looking for structured practice.",
    p_adult_confirmed: true, p_enabled: true,
  });

  it("requires adult opt-in and refuses off-platform contact", async () => {
    const minor = await callRpc(store, "upsert_learning_circle_profile", {
      ...profile("Learner One", "Patna", ["sql-interview"]), p_adult_confirmed: false,
    }, L1);
    expect(minor.error?.message).toContain("ADULT_CONFIRMATION_REQUIRED");
    const contact = await callRpc(store, "upsert_learning_circle_profile", {
      ...profile("Learner One", "Patna", ["sql-interview"]), p_intro: "WhatsApp me on 9876543210",
    }, L1);
    expect(contact.error?.message).toContain("OFFPLATFORM_CONTACT_NOT_ALLOWED");
  });

  it("shows compatible peers, keeps one-sided interest private, and creates a mutual match", async () => {
    expect((await callRpc(store, "upsert_learning_circle_profile", profile("Query One", "Patna", ["sql-interview"]), L1)).error).toBeNull();
    expect((await callRpc(store, "upsert_learning_circle_profile", profile("Query Two", "Patna", ["sql-interview"]), L2)).error).toBeNull();
    expect((await callRpc(store, "upsert_learning_circle_profile", profile("Solar Three", "Pune", ["solar-safety"]), L3)).error).toBeNull();

    const candidates = await callRpc(store, "list_learning_circle_candidates", { p_limit: 20 }, L1);
    expect((candidates.data as Row[]).map((row) => row.peer_id)).toEqual([L2]);

    const arbitrary = await callRpc(store, "express_learning_circle_interest", { p_peer_id: L3 }, L1);
    expect(arbitrary.error?.message).toContain("CANDIDATE_NOT_AVAILABLE");

    const oneSided = await callRpc(store, "express_learning_circle_interest", { p_peer_id: L2 }, L1);
    expect(oneSided.data).toEqual({ matched: false });
    const l2Candidates = await callRpc(store, "list_learning_circle_candidates", { p_limit: 20 }, L2);
    expect((l2Candidates.data as Row[])[0]).not.toHaveProperty("interest_from_peer");

    const mutual = await callRpc(store, "express_learning_circle_interest", { p_peer_id: L1 }, L2);
    expect(mutual.data).toEqual({ matched: true });
    const matches = await callRpc(store, "list_learning_circle_matches", {}, L1);
    expect((matches.data as Row[])[0]).toMatchObject({ peer_id: L2, display_alias: "Query Two" });
  });

  it("honours a same-area-only preference without revealing the area text", async () => {
    await callRpc(store, "upsert_learning_circle_profile", {
      ...profile("Query One", "Patna", ["sql-interview"]),
      p_area_label: "Central", p_radius_km: 5,
    }, L1);
    await callRpc(store, "upsert_learning_circle_profile", {
      ...profile("Query Two", "Patna", ["sql-interview"]),
      p_area_label: "Central", p_radius_km: 50,
    }, L2);
    await callRpc(store, "upsert_learning_circle_profile", {
      ...profile("Query Three", "Patna", ["sql-interview"]),
      p_area_label: "West", p_radius_km: 50,
    }, L3);

    const candidates = await callRpc(store, "list_learning_circle_candidates", { p_limit: 20 }, L1);
    const rows = candidates.data as Row[];
    expect(rows.map((row) => row.peer_id)).toEqual([L2]);
    expect(rows[0]).not.toHaveProperty("area_label");
    expect(rows[0]).not.toHaveProperty("radius_km");
    expect(rows[0]?.distance_band).toBe("same area");
  });

  it("withdraws pending and matched relationships when a learner opts out", async () => {
    await callRpc(store, "upsert_learning_circle_profile", profile("Query One", "Patna", ["sql-interview"]), L1);
    await callRpc(store, "upsert_learning_circle_profile", profile("Query Two", "Patna", ["sql-interview"]), L2);
    await callRpc(store, "express_learning_circle_interest", { p_peer_id: L2 }, L1);
    await callRpc(store, "express_learning_circle_interest", { p_peer_id: L1 }, L2);

    await callRpc(store, "upsert_learning_circle_profile", {
      ...profile("Query One", "Patna", ["sql-interview"]), p_enabled: false,
    }, L1);
    expect(store.rows("learning_circle_interests").every((row) => row.status === "withdrawn")).toBe(true);
    const peerMatches = await callRpc(store, "list_learning_circle_matches", {}, L2);
    expect(peerMatches.data).toEqual([]);
  });
});

describe("advisory hardening and vocational release controls", () => {
  it("refuses dual-role self-dealing and confidential context at both create and accept", async () => {
    const sensitive = await callRpc(store, "create_advisory_request", {
      p_kind: "onboarding_readiness", p_title: "Prepare for my new role",
      p_goal: "Review production credential password=supersecret", p_context_summary: "Public role context only",
      p_preferred_partner_id: PARTNER, p_joining_date: null, p_desired_start_at: future(),
      p_timezone: "Asia/Kolkata", p_language: "en", p_mode: "video",
      p_duration_minutes: 60, p_budget_max_paise: 150000, p_visibility: "selected_partner",
      p_confidentiality_ack: true,
    }, L1);
    expect(sensitive.error?.message).toContain("SENSITIVE_CONTEXT");

    push("advisory_requests", [{
      id: ADVISORY, learner_id: DUAL, preferred_partner_id: DUAL, accepted_by: null,
      session_id: null, kind: "career_advisory", title: "Joining readiness", goal: "Prepare questions",
      context_summary: "Public role description", joining_date: null, desired_start_at: future(),
      timezone: "Asia/Kolkata", language: "en", mode: "video", duration_minutes: 60,
      budget_max_paise: 100000, visibility: "selected_partner", partner_note: null,
      status: "open", created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    }]);
    const selfAccept = await callRpc(store, "accept_advisory_request", {
      p_request_id: ADVISORY, p_scheduled_at: future(), p_price_paise: 90000,
      p_partner_note: "General preparation only",
    }, DUAL);
    expect(selfAccept.error?.message).toContain("FORBIDDEN");
  });

  it("writes an audit row when a selected partner declines", async () => {
    push("advisory_requests", [{
      id: ADVISORY, learner_id: L1, preferred_partner_id: PARTNER, accepted_by: null,
      status: "open", created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    }]);
    const result = await callRpc(store, "decline_advisory_request", {
      p_request_id: ADVISORY, p_note: "Timing does not fit",
    }, PARTNER);
    expect(result.error).toBeNull();
    expect(store.rows("audit_log").some((row) =>
      row.action === "advisory.declined" && row.entity_id === ADVISORY)).toBe(true);
  });

  it("keeps vocational vertical visibility synchronized with the master flag", async () => {
    const on = await callRpc(store, "admin_set_flag", {
      p_scope: "flag", p_key: "enableVocationalLearning", p_enabled: true,
      p_reason: "Open reviewed practical-skills pilot",
    }, ADMIN);
    expect(on.error).toBeNull();
    expect(store.rows("verticals").filter((row) => row.category === "vocational")
      .every((row) => row.enabled === true)).toBe(true);

    await callRpc(store, "admin_set_flag", {
      p_scope: "flag", p_key: "enableVocationalLearning", p_enabled: false,
      p_reason: "Close pilot safely",
    }, ADMIN);
    expect(store.rows("verticals").filter((row) => row.category === "vocational")
      .every((row) => row.enabled === false)).toBe(true);
  });
});
