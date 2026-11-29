import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./rpc";
import { MockStore, type Row } from "./store";

/**
 * 298 â€” a verified profile phone is the boundary before somebody becomes a
 * pending or active mentor. These are deliberately small, isolated mirrors;
 * real Postgres coverage lives beside the bridge tests.
 */
const APPLICANT = "00000000-0000-0000-0000-000000000298";
const REVIEWER = "00000000-0000-0000-0000-000000000299";
const SUBMISSION = "11111111-1111-4111-8111-000000000298";

let store: MockStore;

const rpc = (name: string, params: Record<string, unknown>, uid: string | null) =>
  callRpc(store, name, params, uid);

function addLegacyPendingSubmission(): void {
  store.rows("role_memberships").push({
    user_id: APPLICANT, role: "mentor", status: "pending",
  } satisfies Row);
  store.rows("mentor_profiles").push({
    user_id: APPLICANT, verified_title: null, display_title: null, domain: "bpsc",
  } satisfies Row);
  store.rows("verification_submissions").push({
    id: SUBMISSION, user_id: APPLICANT, claimed_title: "BPSC 2026 Mains Qualifier",
    exam: "BPSC", stage: "Mains", vertical_key: "bpsc",
    service_status: "selected_not_joined", status: "pending",
  } satisfies Row);
}

beforeEach(() => {
  // Ephemeral: this focused test must never write shared mock CSV fixtures.
  store = new MockStore(false, true);
  store.rows("feature_flags").push({
    key: "enableMentorRoleSelfRequest", enabled: true, rollout: "all",
    learner_enabled: null, mentor_enabled: null, anonymous_enabled: null,
  } satisfies Row);
  store.rows("profiles").push(
    { id: APPLICANT, full_name: "Phone Applicant", phone_verified: false },
    { id: REVIEWER, full_name: "Verification Reviewer", is_internal: true },
  );
  store.rows("role_memberships").push(
    { user_id: APPLICANT, role: "learner", status: "active" },
    { user_id: REVIEWER, role: "admin", status: "active" },
  );
});

describe("298 · mentor application needs a verified phone", () => {
  it("refuses an unverified caller before creating either pending mentor record", async () => {
    const result = await rpc("request_mentor_role", {}, APPLICANT);

    expect(result.error?.message).toBe("PHONE_VERIFICATION_REQUIRED");
    expect(store.rows("role_memberships").some(
      (membership) => membership.user_id === APPLICANT && membership.role === "mentor",
    )).toBe(false);
    expect(store.rows("mentor_profiles").some((profile) => profile.user_id === APPLICANT)).toBe(false);
  });

  it("still creates the same pending application once the profile number is verified", async () => {
    const profile = store.rows("profiles").find((row) => row.id === APPLICANT)!;
    profile.phone_verified = true;

    const result = await rpc("request_mentor_role", {}, APPLICANT);

    expect(result).toMatchObject({ data: { role: "mentor", status: "pending" }, error: null });
    expect(store.rows("role_memberships")).toContainEqual(expect.objectContaining({
      user_id: APPLICANT, role: "mentor", status: "pending",
    }));
    expect(store.rows("mentor_profiles")).toContainEqual(expect.objectContaining({ user_id: APPLICANT }));
  });
});

describe("298 · legacy submissions cannot bypass the approval boundary", () => {
  it("keeps an unverified legacy submission pending instead of activating its mentor role", async () => {
    addLegacyPendingSubmission();

    const result = await rpc("admin_review_verification", {
      p_submission_id: SUBMISSION, p_decision: "approve", p_note: "Documents checked.",
    }, REVIEWER);

    expect(result.error?.message).toBe("PHONE_VERIFICATION_REQUIRED");
    expect(store.rows("verification_submissions").find((row) => row.id === SUBMISSION)?.status).toBe("pending");
    expect(store.rows("role_memberships")).toContainEqual(expect.objectContaining({
      user_id: APPLICANT, role: "mentor", status: "pending",
    }));
  });

  it("still lets a reviewer reject that legacy submission with a reason", async () => {
    addLegacyPendingSubmission();

    const result = await rpc("admin_review_verification", {
      p_submission_id: SUBMISSION, p_decision: "reject", p_note: "Please upload a clearer result document.",
    }, REVIEWER);

    expect(result).toMatchObject({ data: { status: "rejected" }, error: null });
    expect(store.rows("verification_submissions").find((row) => row.id === SUBMISSION)?.status).toBe("rejected");
  });
});
