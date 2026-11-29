import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./rpc";
import { MockStore } from "./store";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  EDITING A COHORT (153) AND WHO IS ALLOWED TO (154)
 * ═══════════════════════════════════════════════════════════════════════
 *  154 is a PERMISSION NARROWING, which is the kind of change that is
 *  dangerous in both directions: too loose and every coordinator runs every
 *  batch, too tight and the people already doing the work are locked out
 *  overnight. Both directions are asserted below.
 *
 *  ⚠️  WHAT THESE CANNOT PROVE. `can_admin_cohort` is consulted by RLS
 *      policies as well as by these functions, and the mock has no RLS. What
 *      is provable here is that the application refuses the right people;
 *      that a policy ALSO refuses them belongs in the cucumber suite against
 *      real Postgres, where no migration has yet run.
 */

const OWNER = "00000000-0000-0000-0000-0000000000a1";
const COORD_A = "00000000-0000-0000-0000-0000000000a2";
const COORD_B = "00000000-0000-0000-0000-0000000000a3";
const OUTSIDER = "00000000-0000-0000-0000-0000000000a4";
const LEARNER = "00000000-0000-0000-0000-0000000000c1";

const INSTITUTION = "aaaa0000-aaaa-4aaa-8aaa-000000000001";
const BATCH_A = "bbbb0000-bbbb-4bbb-8bbb-00000000000a";
const BATCH_B = "bbbb0000-bbbb-4bbb-8bbb-00000000000b";

let store: MockStore;

beforeEach(() => {
  store = new MockStore();

  store.rows("profiles").push(
    { id: OWNER, full_name: "Registrar" },
    { id: COORD_A, full_name: "Coordinator A" },
    { id: COORD_B, full_name: "Coordinator B" },
    { id: OUTSIDER, full_name: "Somebody Else" },
    { id: LEARNER, full_name: "Ravi Learner" },
  );
  store.rows("verticals").push(
    { key: "bpsc", label: "BPSC", category: "exam", enabled: true, sort_order: 1 }
  );
  store.rows("institutions").push(
    { id: INSTITUTION, name: "Patna Prep Centre", kind: "coaching_centre", verified: true }
  );
  store.rows("institution_admins").push(
    { institution_id: INSTITUTION, user_id: OWNER, admin_role: "owner" },
    { institution_id: INSTITUTION, user_id: COORD_A, admin_role: "staff" },
    { institution_id: INSTITUTION, user_id: COORD_B, admin_role: "staff" },
  );

  const batch = (id: string, name: string) => ({
    id, institution_id: INSTITUTION, name, description: null, vertical_key: "bpsc",
    starts_on: "2026-08-01", ends_on: "2026-12-20", status: "active",
    created_by: OWNER, created_at: "2026-08-01T00:00:00.000Z", updated_at: "2026-08-01T00:00:00.000Z",
  });
  store.rows("cohorts").push(batch(BATCH_A, "Morning batch"), batch(BATCH_B, "Evening batch"));

  // A is assigned to their own batch. B is assigned to theirs.
  store.rows("cohort_admins").push(
    { cohort_id: BATCH_A, user_id: COORD_A, assigned_by: OWNER, created_at: "2026-08-01T00:00:00.000Z" },
    { cohort_id: BATCH_B, user_id: COORD_B, assigned_by: OWNER, created_at: "2026-08-01T00:00:00.000Z" },
  );
});

const nameOf = (id: string) => String(store.rows("cohorts").find((c) => c.id === id)?.name);
const statusOf = (id: string) => String(store.rows("cohorts").find((c) => c.id === id)?.status);

describe("a coordinator is scoped to their own batch", () => {
  it("can rename the batch they run", async () => {
    const r = await callRpc(store, "update_cohort",
      { p_cohort_id: BATCH_A, p_name: "Morning batch — mains focus" }, COORD_A);
    expect(r.error).toBeNull();
    expect(nameOf(BATCH_A)).toBe("Morning batch — mains focus");
  });

  it("CANNOT rename somebody else's batch", async () => {
    // The whole point of 154. Before it, this succeeded.
    const r = await callRpc(store, "update_cohort",
      { p_cohort_id: BATCH_B, p_name: "Renamed by the wrong person" }, COORD_A);
    expect(r.error?.message).toContain("FORBIDDEN");
    expect(nameOf(BATCH_B)).toBe("Evening batch");
  });

  it("CANNOT remove a learner from somebody else's batch", async () => {
    // Same rule reached through a different function, because
    // `can_admin_cohort` is consulted in several places and a fix that only
    // covered the one I happened to be editing would be worse than none.
    store.rows("cohort_members").push(
      { cohort_id: BATCH_B, user_id: LEARNER, member_role: "learner", status: "active" }
    );
    const r = await callRpc(store, "remove_cohort_member",
      { p_cohort_id: BATCH_B, p_user_id: LEARNER }, COORD_A);
    expect(r.error?.message).toContain("FORBIDDEN");
    const membership = store.rows("cohort_members").find((m) => m.user_id === LEARNER);
    expect(String(membership?.status)).toBe("active");
  });

  it("loses access when removed from the institution, assignment or not", async () => {
    // An assignment row must not outlive the institution membership behind
    // it, or removing somebody from the college would leave them running a
    // batch.
    const admins = store.rows("institution_admins");
    admins.splice(admins.findIndex((a) => a.user_id === COORD_A), 1);

    const r = await callRpc(store, "update_cohort",
      { p_cohort_id: BATCH_A, p_name: "Still here?" }, COORD_A);
    expect(r.error?.message).toContain("FORBIDDEN");
  });
});

describe("an owner", () => {
  it("runs every batch without being assigned to any", async () => {
    // Somebody has to be able to take over a batch whose coordinator left.
    expect(store.rows("cohort_admins").some((a) => a.user_id === OWNER)).toBe(false);
    for (const batch of [BATCH_A, BATCH_B]) {
      const r = await callRpc(store, "update_cohort", { p_cohort_id: batch, p_status: "archived" }, OWNER);
      expect(r.error).toBeNull();
    }
    expect(statusOf(BATCH_A)).toBe("archived");
    expect(statusOf(BATCH_B)).toBe("archived");
  });

  it("can assign and unassign a coordinator", async () => {
    const assigned = await callRpc(store, "assign_cohort_admin",
      { p_cohort_id: BATCH_B, p_user_id: COORD_A }, OWNER);
    expect(assigned.error).toBeNull();

    const nowAllowed = await callRpc(store, "update_cohort",
      { p_cohort_id: BATCH_B, p_name: "Evening batch (A covering)" }, COORD_A);
    expect(nowAllowed.error).toBeNull();

    const removed = await callRpc(store, "remove_cohort_admin",
      { p_cohort_id: BATCH_B, p_user_id: COORD_A }, OWNER);
    expect(removed.error).toBeNull();

    const refusedAgain = await callRpc(store, "update_cohort",
      { p_cohort_id: BATCH_B, p_name: "Back to meddling" }, COORD_A);
    expect(refusedAgain.error?.message).toContain("FORBIDDEN");
  });

  it("REFUSES to assign somebody who does not work at the institution", async () => {
    // Otherwise this is a second, quieter way to grant institution access.
    //
    // Its OWN code, not the generic one: driving this in a browser showed
    // the owner "Request could not be completed", which tells them nothing.
    // What they need to do is one step — add the person as staff first — so
    // the refusal says that.
    const r = await callRpc(store, "assign_cohort_admin",
      { p_cohort_id: BATCH_A, p_user_id: OUTSIDER }, OWNER);
    expect(r.error?.message).toContain("NOT_INSTITUTION_STAFF");
  });

  it("writes an audit row for an assignment", async () => {
    await callRpc(store, "assign_cohort_admin", { p_cohort_id: BATCH_B, p_user_id: COORD_A }, OWNER);
    const entry = store.rows("audit_log").find((a) => a.action === "cohort.admin_assigned");
    expect(entry?.metadata).toMatchObject({ userId: COORD_A, institutionId: INSTITUTION });
  });
});

describe("a coordinator cannot promote themselves", () => {
  it("REFUSES assignment by non-owner staff", async () => {
    // If scoped staff could assign each other, any one of them could take
    // every batch and the scoping would be decoration.
    const r = await callRpc(store, "assign_cohort_admin",
      { p_cohort_id: BATCH_B, p_user_id: COORD_A }, COORD_A);
    expect(r.error?.message).toContain("FORBIDDEN");
    expect(store.rows("cohort_admins").filter((a) => a.cohort_id === BATCH_B)).toHaveLength(1);
  });
});

describe("editing rules (153)", () => {
  it("leaves untouched fields alone", async () => {
    await callRpc(store, "update_cohort", { p_cohort_id: BATCH_A, p_name: "Renamed only" }, OWNER);
    const row = store.rows("cohorts").find((c) => c.id === BATCH_A)!;
    expect(row.starts_on).toBe("2026-08-01");
    expect(row.ends_on).toBe("2026-12-20");
    expect(row.status).toBe("active");
  });

  it("clears a description with an empty string but not with null", async () => {
    const row = store.rows("cohorts").find((c) => c.id === BATCH_A)!;
    row.description = "Typed by mistake";

    await callRpc(store, "update_cohort", { p_cohort_id: BATCH_A, p_name: "Morning batch" }, OWNER);
    expect(row.description).toBe("Typed by mistake");

    await callRpc(store, "update_cohort", { p_cohort_id: BATCH_A, p_description: "" }, OWNER);
    expect(row.description).toBeNull();
  });

  it("REFUSES an end date before the start date", async () => {
    const r = await callRpc(store, "update_cohort",
      { p_cohort_id: BATCH_A, p_starts_on: "2026-09-01", p_ends_on: "2026-08-01" }, OWNER);
    expect(r.error?.message).toContain("VALIDATION_FAILED");
  });

  it("REFUSES a status outside the three", async () => {
    const r = await callRpc(store, "update_cohort",
      { p_cohort_id: BATCH_A, p_status: "deleted" }, OWNER);
    expect(r.error?.message).toContain("VALIDATION_FAILED");
    expect(statusOf(BATCH_A)).toBe("active");
  });

  it("REFUSES a one-character name", async () => {
    const r = await callRpc(store, "update_cohort", { p_cohort_id: BATCH_A, p_name: "x" }, OWNER);
    expect(r.error?.message).toContain("VALIDATION_FAILED");
  });

  it("writes an audit row naming both ends of the change", async () => {
    await callRpc(store, "update_cohort",
      { p_cohort_id: BATCH_A, p_name: "Morning batch 2027", p_status: "archived" }, OWNER);
    const entry = store.rows("audit_log").find((a) => a.action === "cohort.updated");
    expect(entry?.metadata).toMatchObject({
      from: { name: "Morning batch", status: "active" },
      to: { name: "Morning batch 2027", status: "archived" },
    });
  });

  it("REFUSES a plain member of the batch", async () => {
    store.rows("cohort_members").push(
      { cohort_id: BATCH_A, user_id: LEARNER, member_role: "learner", status: "active" }
    );
    const r = await callRpc(store, "update_cohort",
      { p_cohort_id: BATCH_A, p_name: "Renamed by a student" }, LEARNER);
    expect(r.error?.message).toContain("FORBIDDEN");
  });

  it("REFUSES anonymous", async () => {
    const r = await callRpc(store, "update_cohort", { p_cohort_id: BATCH_A, p_name: "Nobody" }, null);
    expect(r.error?.message).toContain("UNAUTHENTICATED");
  });
});
