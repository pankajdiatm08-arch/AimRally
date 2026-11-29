import { beforeEach, describe, expect, it } from "vitest";
import { MockStore } from "./mock/store";
import { callRpc } from "./mock/rpc";

/**
 * Regression coverage for the self-dealing bypass and missing audit row
 * an external review found in migration 052 — a person who holds both an
 * active learner membership and a verified mentor membership (the
 * documented identity model allows exactly this) could open their own
 * advisory request and accept it as themself, and declining a request
 * wrote no audit row at all. Both are fixed in the SQL and mirrored here;
 * these tests pin the mock side so the bug cannot silently return.
 */
const DUAL_ROLE = "00000000-0000-4000-8000-0000000000d1";
const OTHER_PARTNER = "00000000-0000-4000-8000-0000000000p1";

let store: MockStore;

beforeEach(() => {
  store = new MockStore();
  store.rows("profiles").push(
    { id: DUAL_ROLE, full_name: "Dual Role", is_internal: false },
    { id: OTHER_PARTNER, full_name: "Other Partner", is_internal: false }
  );
  store.rows("role_memberships").push(
    { user_id: DUAL_ROLE, role: "learner", status: "active" },
    { user_id: DUAL_ROLE, role: "mentor", status: "active" },
    { user_id: OTHER_PARTNER, role: "mentor", status: "active" }
  );
  /**
   * Both partners work in a technology track.
   *
   * ⚠️  THEY USED TO HAVE A TITLE AND NO FIELD, and that was fine until 152
   *     made advisory refuse partners whose field does not take career and
   *     workplace requests — an exam coach was being asked about employer
   *     onboarding. A fixture with no domain now fails closed, correctly.
   *
   *     Nothing below is testing the field rule; these tests are about
   *     self-dealing and audit rows. The domain is scaffolding that should
   *     always have been here, since "Verified Engineer" was already
   *     describing somebody with one.
   */
  store.rows("mentor_profiles").push(
    { user_id: DUAL_ROLE, verified_title: "Verified Engineer", domain: "sdet" },
    { user_id: OTHER_PARTNER, verified_title: "Verified Analyst", domain: "sdet" }
  );
  store.rows("verticals").push({
    key: "sdet", label: "SDET / test automation", category: "tech",
    enabled: true, sort_order: 36,
  });
  store.rows("feature_flags").push({
    key: "enableCareerAdvisory", enabled: true,
    learner_enabled: null, mentor_enabled: null, anonymous_enabled: null,
  });
});

async function createOpenRequest(learnerId: string) {
  const created = await callRpc(store, "create_advisory_request", {
    p_kind: "career_advisory",
    p_title: "Help preparing for a system design interview",
    p_goal: "I want to practice explaining trade-offs out loud before my interview next week.",
    p_context_summary: null,
    p_preferred_partner_id: null,
    p_joining_date: null,
    p_desired_start_at: null,
    p_timezone: "Asia/Kolkata",
    p_language: "en",
    p_mode: "video",
    p_duration_minutes: 45,
    p_budget_max_paise: 0,
    p_visibility: "verified_partners",
    p_confidentiality_ack: true,
  }, learnerId);
  expect(created.error).toBeNull();
  return String(created.data);
}

describe("advisory self-dealing guard", () => {
  it("refuses a verified partner accepting their own open request", async () => {
    const requestId = await createOpenRequest(DUAL_ROLE);

    const accepted = await callRpc(store, "accept_advisory_request", {
      p_request_id: requestId,
      p_scheduled_at: new Date(Date.now() + 60 * 60_000).toISOString(),
      p_price_paise: 0,
      p_partner_note: null,
    }, DUAL_ROLE);

    expect(accepted.error).not.toBeNull();
    expect(accepted.error?.message).toContain("FORBIDDEN");
    expect(store.rows("advisory_requests").find((r) => r.id === requestId)?.status).toBe("open");
    expect(store.rows("sessions")).toHaveLength(0);
  });

  it("still lets a genuinely different verified partner accept the same request", async () => {
    const requestId = await createOpenRequest(DUAL_ROLE);

    const accepted = await callRpc(store, "accept_advisory_request", {
      p_request_id: requestId,
      p_scheduled_at: new Date(Date.now() + 60 * 60_000).toISOString(),
      p_price_paise: 0,
      p_partner_note: null,
    }, OTHER_PARTNER);

    expect(accepted.error).toBeNull();
    expect(store.rows("advisory_requests").find((r) => r.id === requestId)?.status).toBe("scheduled");
  });
});

describe("advisory decline writes an audit row", () => {
  it("audits a decline the same way create and accept already do", async () => {
    // Decline only makes sense for a request DIRECTED at a specific
    // partner — declining an open marketplace request one was never
    // asked has nothing to decline, and the RPC itself refuses it the
    // same way the real migration does (`preferred_partner_id is
    // distinct from v_uid`).
    const created = await callRpc(store, "create_advisory_request", {
      p_kind: "career_advisory",
      p_title: "Portfolio review before I apply",
      p_goal: "Would like a second pair of eyes on my project write-ups before I submit applications.",
      p_context_summary: null,
      p_preferred_partner_id: OTHER_PARTNER,
      p_joining_date: null,
      p_desired_start_at: null,
      p_timezone: "Asia/Kolkata",
      p_language: "en",
      p_mode: "video",
      p_duration_minutes: 45,
      p_budget_max_paise: 0,
      p_visibility: "selected_partner",
      p_confidentiality_ack: true,
    }, DUAL_ROLE);
    expect(created.error).toBeNull();
    const requestId = String(created.data);

    const declined = await callRpc(store, "decline_advisory_request", {
      p_request_id: requestId, p_note: "Not my area this month.",
    }, OTHER_PARTNER);

    expect(declined.error).toBeNull();
    const audited = store.rows("audit_log").filter((row) => row.action === "advisory.declined");
    expect(audited).toHaveLength(1);
    expect(audited[0]?.entity_id).toBe(requestId);
  });
});

describe("advisory sensitive-content guard", () => {
  it("refuses a request whose goal contains a pasted credential", async () => {
    const flagged = await callRpc(store, "create_advisory_request", {
      p_kind: "career_advisory",
      p_title: "Help with a migration script",
      p_goal: "api_key: sk_live_abcdef1234567890 — need help rotating this safely.",
      p_context_summary: null,
      p_preferred_partner_id: null,
      p_joining_date: null,
      p_desired_start_at: null,
      p_timezone: "Asia/Kolkata",
      p_language: "en",
      p_mode: "video",
      p_duration_minutes: 45,
      p_budget_max_paise: 0,
      p_visibility: "verified_partners",
      p_confidentiality_ack: true,
    }, DUAL_ROLE);

    expect(flagged.error).not.toBeNull();
    expect(flagged.error?.message).toContain("SENSITIVE_CONTEXT");
    expect(store.rows("advisory_requests")).toHaveLength(0);
  });
});
