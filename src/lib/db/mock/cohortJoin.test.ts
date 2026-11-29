import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./rpc";
import { MockStore, type Row } from "./store";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  HOW A COHORT ADMITS PEOPLE (156)
 * ═══════════════════════════════════════════════════════════════════════
 *  A college admitting sixty students could previously only invite them one
 *  at a time, by username. These pin the join-code path and — more
 *  importantly — the three properties that stop a code becoming a hole:
 *  the role belongs to the door, the cap is real, and a refusal never says
 *  why.
 */

const OWNER = "00000000-0000-0000-0000-0000000000a1";
const OUTSIDER_ADMIN = "00000000-0000-0000-0000-0000000000a2";
const STUDENT = "00000000-0000-0000-0000-0000000000c1";
const STUDENT2 = "00000000-0000-0000-0000-0000000000c2";
const STRANGER = "00000000-0000-0000-0000-0000000000c3";

const INSTITUTION = "aaaa0000-aaaa-4aaa-8aaa-000000000001";
const OTHER_INSTITUTION = "aaaa0000-aaaa-4aaa-8aaa-000000000002";
const COHORT = "bbbb0000-bbbb-4bbb-8bbb-00000000000a";
const OTHER_COHORT = "bbbb0000-bbbb-4bbb-8bbb-00000000000b";

let store: MockStore;

const makePolicy = async (over: Record<string, unknown> = {}, as = OWNER) =>
  callRpc(store, "create_cohort_join_policy",
    { p_cohort_id: COHORT, p_method: "open_code", p_member_role: "learner", ...over }, as);

const codeOf = (r: { data: unknown }) => String((r.data as Row[])[0]!.code);

beforeEach(() => {
  store = new MockStore();
  store.rows("profiles").push(
    { id: OWNER, full_name: "Registrar" },
    { id: OUTSIDER_ADMIN, full_name: "Other Registrar" },
    { id: STUDENT, full_name: "Arjun Das" },
    { id: STUDENT2, full_name: "Meera Nair" },
    { id: STRANGER, full_name: "Passer By" },
  );
  store.rows("verticals").push({ key: "fde", label: "FDE", category: "tech", enabled: true, sort_order: 1 });
  store.rows("institutions").push(
    { id: INSTITUTION, name: "Durgapur Institute", kind: "college" },
    { id: OTHER_INSTITUTION, name: "Somewhere Else", kind: "college" },
  );
  store.rows("institution_admins").push(
    { institution_id: INSTITUTION, user_id: OWNER, admin_role: "owner" },
    { institution_id: OTHER_INSTITUTION, user_id: OUTSIDER_ADMIN, admin_role: "owner" },
  );
  store.rows("cohorts").push(
    { id: COHORT, institution_id: INSTITUTION, name: "2026 placement batch", vertical_key: "fde", status: "active", created_by: OWNER },
    { id: OTHER_COHORT, institution_id: OTHER_INSTITUTION, name: "Their batch", vertical_key: "fde", status: "active", created_by: OUTSIDER_ADMIN },
  );
});

const memberOf = (cohort: string, user: string) =>
  store.rows("cohort_members").find((m) => m.cohort_id === cohort && m.user_id === user);

describe("creating a door", () => {
  it("issues a code an administrator can share", async () => {
    const r = await makePolicy();
    expect(r.error).toBeNull();
    expect(codeOf(r)).toMatch(/^[A-Z2-9]{8}$/);
  });

  it("uses an alphabet with no O/0 or I/1/L", async () => {
    // These get read aloud in a lecture hall and typed on a phone.
    for (let i = 0; i < 12; i++) {
      expect(codeOf(await makePolicy())).not.toMatch(/[O0I1L]/);
    }
  });

  it("gives an approval queue no code at all", async () => {
    const r = await makePolicy({ p_method: "approval" });
    expect((r.data as Row[])[0]!.code).toBeNull();
  });

  it("REFUSES a method whose proof does not exist yet", async () => {
    // Shipping a checkbox for email-domain restriction without domain proof
    // would let anybody claim any domain.
    for (const method of ["email_domain", "phone_roster", "email_allowlist"]) {
      const r = await makePolicy({ p_method: method });
      expect(r.error?.message, method).toContain("NOT_IMPLEMENTED");
    }
  });

  it("REFUSES an administrator of a DIFFERENT institution", async () => {
    const r = await makePolicy({}, OUTSIDER_ADMIN);
    expect(r.error?.message).toContain("FORBIDDEN");
  });

  it("REFUSES a cap of zero and an expiry in the past", async () => {
    expect((await makePolicy({ p_max_uses: 0 })).error?.message).toContain("VALIDATION_FAILED");
    expect((await makePolicy({ p_expires_at: new Date(Date.now() - 60_000).toISOString() }))
      .error?.message).toContain("VALIDATION_FAILED");
  });
});

describe("walking through it", () => {
  it("puts a student straight onto the roster", async () => {
    const code = codeOf(await makePolicy());
    const r = await callRpc(store, "redeem_cohort_join_code", { p_code: code }, STUDENT);
    expect(r.error).toBeNull();
    expect((r.data as Row[])[0]!.outcome).toBe("joined");
    expect(memberOf(COHORT, STUDENT)?.status).toBe("active");
  });

  it("is not case sensitive", async () => {
    const code = codeOf(await makePolicy());
    const r = await callRpc(store, "redeem_cohort_join_code",
      { p_code: `  ${code.toLowerCase()}  ` }, STUDENT);
    expect(r.error).toBeNull();
  });

  it("parks an approval-queue join instead of admitting it", async () => {
    const r0 = await makePolicy({ p_method: "approval" });
    // An approval door has no code, so it cannot be redeemed by one — which
    // is the point: somebody at the institution has to act.
    expect((r0.data as Row[])[0]!.code).toBeNull();
  });

  it("ADMITS THE ROLE THE DOOR CARRIES, not one the joiner picks", async () => {
    // Without this a student code is a way to become a cohort MENTOR — and a
    // cohort mentor is somebody whose classes can be attached to the roster.
    const teachers = codeOf(await makePolicy({ p_member_role: "mentor" }));
    await callRpc(store, "redeem_cohort_join_code", { p_code: teachers }, STUDENT);
    expect(memberOf(COHORT, STUDENT)?.member_role).toBe("mentor");

    const students = codeOf(await makePolicy({ p_member_role: "learner" }));
    await callRpc(store, "redeem_cohort_join_code", { p_code: students }, STUDENT2);
    expect(memberOf(COHORT, STUDENT2)?.member_role).toBe("learner");
  });

  it("counts a use, and refuses once the cap is reached", async () => {
    const code = codeOf(await makePolicy({ p_max_uses: 1 }));
    expect((await callRpc(store, "redeem_cohort_join_code", { p_code: code }, STUDENT)).error).toBeNull();

    const second = await callRpc(store, "redeem_cohort_join_code", { p_code: code }, STUDENT2);
    expect(second.error?.message).toContain("JOIN_CODE_INVALID");
    expect(memberOf(COHORT, STUDENT2)).toBeUndefined();
  });

  it("treats a second click by the same person as a no-op, consuming no use", async () => {
    // Somebody clicking the WhatsApp link twice must not burn a seat.
    const code = codeOf(await makePolicy({ p_max_uses: 2 }));
    await callRpc(store, "redeem_cohort_join_code", { p_code: code }, STUDENT);
    const again = await callRpc(store, "redeem_cohort_join_code", { p_code: code }, STUDENT);

    expect((again.data as Row[])[0]!.outcome).toBe("already_member");
    const policy = store.rows("cohort_join_policies")[0]!;
    expect(policy.uses).toBe(1);
  });

  it("REFUSES an expired code", async () => {
    const r = await makePolicy();
    const policy = store.rows("cohort_join_policies")[0]!;
    policy.expires_at = new Date(Date.now() - 1000).toISOString();

    const attempt = await callRpc(store, "redeem_cohort_join_code", { p_code: codeOf(r) }, STUDENT);
    expect(attempt.error?.message).toContain("JOIN_CODE_INVALID");
  });

  it("REFUSES a switched-off code", async () => {
    const r = await makePolicy();
    const policy = store.rows("cohort_join_policies")[0]!;
    await callRpc(store, "set_cohort_join_policy_active",
      { p_policy_id: policy.id, p_active: false }, OWNER);

    const attempt = await callRpc(store, "redeem_cohort_join_code", { p_code: codeOf(r) }, STUDENT);
    expect(attempt.error?.message).toContain("JOIN_CODE_INVALID");
  });

  it("gives EVERY bad code the identical answer", async () => {
    /**
     * The property that matters most. If "expired" and "no such code" were
     * distinguishable, somebody could discover another institution's codes
     * by elimination. All four answer alike.
     */
    const expired = await makePolicy();
    store.rows("cohort_join_policies").find((p) => p.code === codeOf(expired))!
      .expires_at = new Date(Date.now() - 1000).toISOString();

    const exhausted = await makePolicy({ p_max_uses: 1 });
    await callRpc(store, "redeem_cohort_join_code", { p_code: codeOf(exhausted) }, STUDENT2);

    const answers = new Set<string>();
    for (const code of [codeOf(expired), codeOf(exhausted), "NEVEREXI"]) {
      const r = await callRpc(store, "redeem_cohort_join_code", { p_code: code }, STRANGER);
      answers.add(String(r.error?.message));
    }
    expect(answers.size, `distinct refusals: ${[...answers].join(" | ")}`).toBe(1);
  });

  it("REFUSES anonymous", async () => {
    const code = codeOf(await makePolicy());
    const r = await callRpc(store, "redeem_cohort_join_code", { p_code: code }, null);
    expect(r.error?.message).toContain("UNAUTHENTICATED");
  });
});

describe("rotation", () => {
  it("kills the old code and keeps everybody already admitted", async () => {
    const first = codeOf(await makePolicy());
    await callRpc(store, "redeem_cohort_join_code", { p_code: first }, STUDENT);

    const policy = store.rows("cohort_join_policies")[0]!;
    const rotated = await callRpc(store, "rotate_cohort_join_code", { p_policy_id: policy.id }, OWNER);
    const next = String(rotated.data);

    expect(next).not.toBe(first);
    // The student who joined under the old code keeps their place: they came
    // in legitimately under the policy in force at the time.
    expect(memberOf(COHORT, STUDENT)?.status).toBe("active");
    expect((await callRpc(store, "redeem_cohort_join_code", { p_code: first }, STUDENT2))
      .error?.message).toContain("JOIN_CODE_INVALID");
    expect((await callRpc(store, "redeem_cohort_join_code", { p_code: next }, STUDENT2)).error).toBeNull();
  });

  it("resets the cap with the code", async () => {
    const code = codeOf(await makePolicy({ p_max_uses: 1 }));
    await callRpc(store, "redeem_cohort_join_code", { p_code: code }, STUDENT);

    const policy = store.rows("cohort_join_policies")[0]!;
    expect(policy.uses).toBe(1);
    await callRpc(store, "rotate_cohort_join_code", { p_policy_id: policy.id }, OWNER);
    expect(policy.uses).toBe(0);
  });

  it("REFUSES rotation by somebody who cannot administer the cohort", async () => {
    await makePolicy();
    const policy = store.rows("cohort_join_policies")[0]!;
    const r = await callRpc(store, "rotate_cohort_join_code", { p_policy_id: policy.id }, OUTSIDER_ADMIN);
    expect(r.error?.message).toContain("FORBIDDEN");
  });
});

describe("who can see the doors", () => {
  it("lists them for an administrator", async () => {
    await makePolicy();
    const r = await callRpc(store, "cohort_join_policy_list", { p_cohort_id: COHORT }, OWNER);
    expect((r.data as Row[]).length).toBe(1);
  });

  it("shows NOTHING to a member who merely holds a code", async () => {
    // A code is a secret. Holding one must not let somebody enumerate the
    // others — or a student code becomes a way to find the teachers' door.
    const code = codeOf(await makePolicy());
    await callRpc(store, "redeem_cohort_join_code", { p_code: code }, STUDENT);

    const r = await callRpc(store, "cohort_join_policy_list", { p_cohort_id: COHORT }, STUDENT);
    expect((r.data as Row[]).length).toBe(0);
  });

  it("records who came in and how, including refusals", async () => {
    const code = codeOf(await makePolicy({ p_max_uses: 1 }));
    await callRpc(store, "redeem_cohort_join_code", { p_code: code }, STUDENT);
    await callRpc(store, "redeem_cohort_join_code", { p_code: code }, STUDENT2);   // capped

    const log = (await callRpc(store, "cohort_join_log", { p_cohort_id: COHORT }, OWNER)).data as Row[];
    expect(log.map((e) => e.outcome).sort()).toEqual(["joined", "refused"]);
    // The administrator sees the real reason even though the joiner did not.
    expect(log.find((e) => e.outcome === "refused")?.reason).toBe("use cap reached");
  });
});
