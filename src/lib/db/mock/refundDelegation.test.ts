import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./rpc";
import { MockStore, type Row } from "./store";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WHO CONTROLS A REFUND, AND WHOSE TERMS GOVERN (158)
 * ═══════════════════════════════════════════════════════════════════════
 *  Two questions, and the second is the one that needed a real answer:
 *
 *    · staff can withhold or delegate refund capability at platform,
 *      mentor, mentor-group, institution and institution-group
 *
 *    · whose terms govern a class shown to a college's students — which
 *      depends on whether the teacher is the college's own or an invited
 *      guest, and for a guest the platform does NOT pick a winner
 *
 *  ⚠️  `agreement_required` IS AN ASSERTED OUTCOME HERE, NOT AN ABSENCE. An
 *      earlier draft made the institution win, or fell back to "the stricter
 *      of the two" — both are the platform deciding a commercial
 *      disagreement between parties who each have a legitimate say.
 */

const OWNER = "00000000-0000-0000-0000-0000000000a1";
const OTHER_OWNER = "00000000-0000-0000-0000-0000000000a2";
const FINANCE = "00000000-0000-0000-0000-0000000000a3";
const OWN_TEACHER = "00000000-0000-0000-0000-0000000000b1";
const GUEST = "00000000-0000-0000-0000-0000000000b2";
const UNVERIFIED = "00000000-0000-0000-0000-0000000000b3";

const INSTITUTION = "aaaa0000-aaaa-4aaa-8aaa-000000000001";
const OTHER_INSTITUTION = "aaaa0000-aaaa-4aaa-8aaa-000000000002";
const COHORT = "bbbb0000-bbbb-4bbb-8bbb-00000000000a";
const OWN_CLASS = "11111111-1111-4111-8111-00000000000a";
const GUEST_CLASS = "11111111-1111-4111-8111-00000000000b";

let store: MockStore;

const affiliate = async (mentor: string) => {
  await callRpc(store, "invite_institution_mentor",
    { p_institution_id: INSTITUTION, p_user_id: mentor }, OWNER);
  return callRpc(store, "respond_institution_mentor",
    { p_institution_id: INSTITUTION, p_accept: true }, mentor);
};

const termsOwner = async (sessionId: string) => {
  const r = await callRpc(store, "refund_terms_owner",
    { p_session_id: sessionId, p_cohort_id: COHORT }, OWNER);
  return (r.data as Row[])[0]!;
};

const capability = async (kind: string, id: string, as = FINANCE) => {
  const r = await callRpc(store, "refund_capability",
    { p_subject_kind: kind, p_subject_id: id }, as);
  return (r.data as Row[])[0]!;
};

beforeEach(() => {
  store = new MockStore();
  store.rows("profiles").push(
    { id: OWNER, full_name: "Registrar", is_internal: false },
    { id: OTHER_OWNER, full_name: "Other Registrar", is_internal: false },
    { id: FINANCE, full_name: "Finance Staff", is_internal: true },
    { id: OWN_TEACHER, full_name: "College Teacher" },
    { id: GUEST, full_name: "Independent Partner" },
    { id: UNVERIFIED, full_name: "Not Verified Yet" },
  );
  store.rows("admin_profiles").push({ user_id: FINANCE, scopes: ["finance", "platform"] });
  store.rows("role_memberships").push(
    { user_id: FINANCE, role: "admin", status: "active" },
    { user_id: OWN_TEACHER, role: "mentor", status: "active" },
    { user_id: GUEST, role: "mentor", status: "active" },
    { user_id: UNVERIFIED, role: "mentor", status: "active" },
  );
  // Verified means a title on the profile — UNVERIFIED deliberately has none.
  store.rows("mentor_profiles").push(
    { user_id: OWN_TEACHER, verified_title: "FDE 2025", domain: "fde" },
    { user_id: GUEST, verified_title: "BPSC 2024 Mains Qualifier", domain: "bpsc" },
    { user_id: UNVERIFIED, verified_title: null, domain: "fde" },
  );
  store.rows("institutions").push(
    { id: INSTITUTION, name: "Durgapur Institute", kind: "college" },
    { id: OTHER_INSTITUTION, name: "Elsewhere", kind: "college" },
  );
  store.rows("institution_admins").push(
    { institution_id: INSTITUTION, user_id: OWNER, admin_role: "owner" },
    { institution_id: OTHER_INSTITUTION, user_id: OTHER_OWNER, admin_role: "owner" },
  );
  store.rows("cohorts").push({
    id: COHORT, institution_id: INSTITUTION, name: "2026 batch",
    vertical_key: "fde", status: "active", created_by: OWNER,
  });
  for (const [id, mentor] of [[OWN_CLASS, OWN_TEACHER], [GUEST_CLASS, GUEST]] as const) {
    store.rows("sessions").push({
      id, mentor_id: mentor, title: "A class", vertical_key: "fde",
      price_paise: 50000, status: "scheduled", capacity: 10, floor_learners: 2,
      scheduled_at: new Date(Date.now() + 5 * 86400_000).toISOString(), timezone: "Asia/Kolkata",
    });
  }
  store.rows("feature_flags").push(
    { key: "enableRefunds", enabled: true, rollout: "all", description: "" }
  );
});

describe("claiming a teacher as the institution's own", () => {
  it("needs the mentor to accept — a college cannot simply declare it", async () => {
    /**
     * The guard that matters. Affiliation moves refund rights, so a
     * one-sided claim would let a college invite a well-known independent
     * partner, mark them "ours", and take over their terms.
     */
    await callRpc(store, "invite_institution_mentor",
      { p_institution_id: INSTITUTION, p_user_id: GUEST }, OWNER);

    // Invited, not affiliated: their terms still govern.
    expect((await termsOwner(GUEST_CLASS)).owner).toBe("agreement_required");

    await callRpc(store, "respond_institution_mentor",
      { p_institution_id: INSTITUTION, p_accept: true }, GUEST);
    expect((await termsOwner(GUEST_CLASS)).owner).toBe("institution");
  });

  it("a declined invitation leaves them independent", async () => {
    await callRpc(store, "invite_institution_mentor",
      { p_institution_id: INSTITUTION, p_user_id: GUEST }, OWNER);
    await callRpc(store, "respond_institution_mentor",
      { p_institution_id: INSTITUTION, p_accept: false }, GUEST);
    expect((await termsOwner(GUEST_CLASS)).owner).toBe("agreement_required");
  });

  it("REFUSES to claim somebody the platform has not verified", async () => {
    // Otherwise affiliation is a back door around verification, which is
    // the whole moat.
    const r = await callRpc(store, "invite_institution_mentor",
      { p_institution_id: INSTITUTION, p_user_id: UNVERIFIED }, OWNER);
    expect(r.error?.message).toContain("VERIFICATION_PENDING");
  });

  it("REFUSES a non-owner", async () => {
    const r = await callRpc(store, "invite_institution_mentor",
      { p_institution_id: INSTITUTION, p_user_id: GUEST }, OTHER_OWNER);
    expect(r.error?.message).toContain("FORBIDDEN");
  });

  it("REFUSES a response with no open invitation", async () => {
    const r = await callRpc(store, "respond_institution_mentor",
      { p_institution_id: INSTITUTION, p_accept: true }, GUEST);
    expect(r.error?.message).toContain("NOT_FOUND");
  });
});

describe("whose terms govern", () => {
  it("the institution, for their own teacher, by default", async () => {
    await affiliate(OWN_TEACHER);
    const r = await termsOwner(OWN_CLASS);
    expect(r.owner).toBe("institution");
    expect(String(r.detail)).toContain("by default");
  });

  it("NEITHER, for an invited independent partner", async () => {
    /**
     * The correction that this whole migration exists for. Both sides may
     * set their own terms, so the platform does not choose — they agree, or
     * ask staff.
     */
    const r = await termsOwner(GUEST_CLASS);
    expect(r.owner).toBe("agreement_required");
    expect(String(r.detail)).toContain("both sides");
  });

  it("the mentor, for their own teacher WITH an approved delegation", async () => {
    await affiliate(OWN_TEACHER);
    store.rows("refund_grants").push({
      id: "g1", scope: "mentor", subject_id: OWN_TEACHER,
      can_initiate: true, can_set_policy: true, allowed_tiers: null,
      set_by: FINANCE, reason: "delegated at the institution request",
    });
    const r = await termsOwner(OWN_CLASS);
    expect(r.owner).toBe("mentor");
    expect(String(r.detail)).toContain("delegation");
  });

  it("the mentor, for a class not attached to any cohort", async () => {
    const r = await callRpc(store, "refund_terms_owner",
      { p_session_id: OWN_CLASS, p_cohort_id: "no-such-cohort" }, OWNER);
    expect((r.data as Row[])[0]!.owner).toBe("mentor");
  });
});

describe("the staff capability matrix", () => {
  const grant = (over: Record<string, unknown>) => {
    store.rows("refund_grants").push({
      id: `g-${Math.random()}`, scope: "platform", subject_id: null,
      can_initiate: true, can_set_policy: false, allowed_tiers: null,
      set_by: FINANCE, reason: "seeded for the test", ...over,
    });
  };

  it("falls back to the platform row", async () => {
    grant({ can_initiate: true, can_set_policy: false });
    const c = await capability("mentor", GUEST);
    expect([c.can_initiate, c.can_set_policy, c.decided_by]).toEqual([true, false, "platform"]);
  });

  it("a subject's own row beats the platform", async () => {
    grant({ can_initiate: true });
    grant({ scope: "mentor", subject_id: GUEST, can_initiate: false, can_set_policy: false });
    const c = await capability("mentor", GUEST);
    expect(c.can_initiate).toBe(false);
    expect(String(c.decided_by)).toContain("mentor:");
  });

  it("a group applies when the subject has no row of its own", async () => {
    grant({ can_initiate: true });
    store.rows("refund_subject_groups").push({
      id: "grp1", kind: "mentor", name: "Under review", created_by: FINANCE,
      reason: "partners with open complaints", created_at: "",
    });
    store.rows("refund_subject_group_members").push({
      group_id: "grp1", subject_id: GUEST, added_by: FINANCE, created_at: "",
    });
    grant({ scope: "mentor_group", subject_id: "grp1", can_initiate: false });

    const c = await capability("mentor", GUEST);
    expect(c.can_initiate).toBe(false);
    expect(String(c.decided_by)).toContain("group:");
  });

  it("in two groups, the STRICTER wins", async () => {
    /**
     * Being added to a restricting group must not be undone by also
     * belonging to a permissive one — otherwise a restriction is only as
     * good as nobody else's generosity.
     */
    grant({ can_initiate: true });
    for (const [id, canInitiate] of [["strict", false], ["loose", true]] as const) {
      store.rows("refund_subject_groups").push({
        id, kind: "mentor", name: id, created_by: FINANCE, reason: "seeded here", created_at: "",
      });
      store.rows("refund_subject_group_members").push({
        group_id: id, subject_id: GUEST, added_by: FINANCE, created_at: "",
      });
      grant({ scope: "mentor_group", subject_id: id, can_initiate: canInitiate });
    }
    expect((await capability("mentor", GUEST)).can_initiate).toBe(false);
  });

  it("returns WHICH ROW decided, so a screen can explain itself", async () => {
    // A button that merely vanishes leaves somebody asking support why.
    grant({ scope: "institution", subject_id: INSTITUTION, can_initiate: false });
    const c = await capability("institution", INSTITUTION);
    expect(String(c.decided_by)).toBe(`institution:${INSTITUTION}`);
  });

  it("the meta flag off beats every grant, and takes rule-setting with it", async () => {
    // A screen for setting rules that cannot be used is worse than no screen.
    store.rows("feature_flags").find((f) => f.key === "enableRefunds")!.enabled = false;
    grant({ scope: "mentor", subject_id: GUEST, can_initiate: true, can_set_policy: true });

    const c = await capability("mentor", GUEST);
    expect([c.can_initiate, c.can_set_policy, c.decided_by]).toEqual([false, false, "feature_off"]);
  });

  it("REFUSES a subject kind that is neither", async () => {
    const r = await callRpc(store, "refund_capability",
      { p_subject_kind: "learner", p_subject_id: GUEST }, FINANCE);
    expect(r.error?.message).toContain("VALIDATION_FAILED");
  });
});
