import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./mock/rpc";
import { MockStore, type Row } from "./mock/store";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  INSTITUTIONS AND COHORTS (037)
 * ═══════════════════════════════════════════════════════════════════════
 *  A college or coaching centre running its own students as a group.
 *
 *  ⚠️  WHAT THESE CANNOT PROVE: RLS. The membership checks in the mock are a
 *      TypeScript restatement of `is_institution_admin`, `can_admin_cohort`
 *      and `is_cohort_member`, written by the same hand as the SQL on the
 *      same day. They prove the RULES — who may invite, what an invitation
 *      does and does not do, and that a dormant vertical is unreachable.
 *      The access-control half belongs in the cucumber suite against real
 *      Postgres.
 *
 *  The two rules worth reading the file for:
 *
 *    · a cohort NEVER commits a student to a payment
 *    · being added to a roster requires an answer, because a roster
 *      discloses your name to everybody else on it
 * ═══════════════════════════════════════════════════════════════════════
 */

const REGISTRAR = "00000000-0000-0000-0000-0000000000f1";
const STAFF = "00000000-0000-0000-0000-0000000000f2";
const STUDENT = "00000000-0000-0000-0000-0000000000f3";
const STUDENT2 = "00000000-0000-0000-0000-0000000000f4";
const MENTOR = "00000000-0000-0000-0000-0000000000f5";
const OUTSIDER = "00000000-0000-0000-0000-0000000000f6";
const PLATFORM_ADMIN = "00000000-0000-0000-0000-0000000000f7";

const SESSION = "00000000-0000-0000-0000-0000000000d9";

let store: MockStore;

function seed(): void {
  store = new MockStore();
  const push = (table: string, rows: Row[]) => store.rows(table).push(...rows);

  push("profiles", [
    { id: REGISTRAR, full_name: "Meera Registrar", email: "meera@college.example", username: "meera" },
    { id: STAFF, full_name: "Ganesh Staff", email: "ganesh@college.example", username: "ganesh" },
    { id: STUDENT, full_name: "Ravi Student", email: "ravi@example.com", username: "ravi" },
    { id: STUDENT2, full_name: "Priya Student", email: "priya@example.com", username: "priya" },
    { id: MENTOR, full_name: "Anita Mentor", email: "anita@example.com", username: "anita" },
    { id: OUTSIDER, full_name: "Nobody", email: "nobody@example.com", username: "nobody" },
    { id: PLATFORM_ADMIN, full_name: "Staff Admin", email: "admin@staff.local", is_internal: true },
  ]);

  push("role_memberships", [
    { user_id: REGISTRAR, role: "learner", status: "active" },
    { user_id: STUDENT, role: "learner", status: "active" },
    { user_id: STUDENT2, role: "learner", status: "active" },
    { user_id: MENTOR, role: "mentor", status: "active" },
    { user_id: PLATFORM_ADMIN, role: "admin", status: "active" },
  ]);
  push("admin_profiles", [
    { user_id: PLATFORM_ADMIN, scopes: ["verification", "finance", "safety", "platform"] },
  ]);

  // `gate` is deliberately DORMANT — the dormant-vertical guarantee has to
  // hold for cohorts exactly as it does for campaigns.
  push("verticals", [
    { key: "bpsc", label: "BPSC", category: "exam", enabled: true, sort_order: 1 },
    { key: "cuet", label: "CUET", category: "exam", enabled: true, sort_order: 2 },
    { key: "gate", label: "GATE", category: "exam", enabled: false, sort_order: 3 },
  ]);

  push("sessions", [
    { id: SESSION, mentor_id: MENTOR, title: "BPSC mains clinic", vertical_key: "bpsc",
      price_paise: 60000, status: "scheduled", language: "en",
      scheduled_at: new Date(Date.now() + 86_400_000).toISOString(),
      duration_minutes: 60, timezone: "Asia/Kolkata", capacity: 40 },
  ]);
}

const rpc = (name: string, params: Record<string, unknown> = {}, uid: string | null = null) =>
  callRpc(store, name, params, uid);

/** An institution with a cohort, run by REGISTRAR. */
async function institutionWithCohort(verticalKey = "bpsc") {
  const inst = await rpc("create_institution", {
    p_name: "Patna Science College", p_kind: "college", p_city: "Patna",
  }, REGISTRAR);
  const institutionId = (inst.data as { institution_id: string }).institution_id;

  const cohort = await rpc("create_cohort", {
    p_institution_id: institutionId, p_name: "2026 BPSC batch", p_vertical_key: verticalKey,
  }, REGISTRAR);

  return {
    institutionId,
    cohortId: (cohort.data as { cohort_id: string } | null)?.cohort_id,
    cohortError: cohort.error,
  };
}

beforeEach(seed);

describe("registering an institution", () => {
  it("makes the creator its owner, and arrives UNVERIFIED", async () => {
    const result = await rpc("create_institution", {
      p_name: "Patna Science College", p_kind: "college",
    }, REGISTRAR);

    expect(result.error).toBeNull();
    const { institution_id, verified } = result.data as { institution_id: string; verified: boolean };

    // Self-registration confers the ability to organise your own people and
    // NO trust signal. An unverified institution appearing in a listing
    // would be an endorsement nobody earned.
    expect(verified).toBe(false);
    expect(store.rows("institutions").find((i) => i.id === institution_id)!.verified_at).toBeNull();

    const admins = store.rows("institution_admins").filter((a) => a.institution_id === institution_id);
    expect(admins).toHaveLength(1);
    expect(admins[0]!.user_id).toBe(REGISTRAR);
    expect(admins[0]!.admin_role).toBe("owner");
  });

  /**
   * 124 — self-registration is deliberately open (a college runs itself, staff
   * only verify), which makes it a public write path. Three a day: one real
   * registration, a second campus, and the typo on the first attempt. A limit
   * that punishes a typo is a limit that generates support mail.
   */
  it("is rate-limited, because anyone signed in can register one", async () => {
    for (let i = 1; i <= 3; i++) {
      const ok = await rpc("create_institution", { p_name: `College ${i}`, p_kind: "college" }, REGISTRAR);
      expect(ok.error).toBeNull();
    }

    const fourth = await rpc("create_institution", { p_name: "College 4", p_kind: "college" }, REGISTRAR);
    expect(fourth.error?.message).toContain("RATE_LIMITED");
    expect(store.rows("institutions")).toHaveLength(3);
  });

  it("limits per person, not globally — one registrar cannot block another", async () => {
    for (let i = 1; i <= 3; i++) {
      await rpc("create_institution", { p_name: `College ${i}`, p_kind: "college" }, REGISTRAR);
    }
    // A different person is unaffected: the subject of the limit is the user.
    const other = await rpc("create_institution", { p_name: "Another College", p_kind: "college" }, MENTOR);
    expect(other.error).toBeNull();
  });

  it("does not grant any platform role", async () => {
    // ⚠️  An institution admin is a MEMBERSHIP, not a fourth role. `admin`
    //     means internal staff, protected by three database conditions a
    //     college registrar must never satisfy.
    await rpc("create_institution", { p_name: "A College", p_kind: "college" }, REGISTRAR);

    const roles = store.rows("role_memberships").filter((r) => r.user_id === REGISTRAR);
    expect(roles.map((r) => r.role)).toEqual(["learner"]);
    expect(store.rows("admin_profiles").some((a) => a.user_id === REGISTRAR)).toBe(false);
  });

  it("refuses a nameless institution", async () => {
    const result = await rpc("create_institution", { p_name: "   ", p_kind: "college" }, REGISTRAR);
    expect(result.error?.message).toContain("VALIDATION_FAILED");
  });

  it("requires a session", async () => {
    const result = await rpc("create_institution", { p_name: "A College" }, null);
    expect(result.error?.message).toContain("UNAUTHENTICATED");
  });

  it("only an OWNER can add another administrator", async () => {
    const { institutionId } = await institutionWithCohort();

    await rpc("add_institution_admin", {
      p_institution_id: institutionId, p_user_id: STAFF, p_admin_role: "staff",
    }, REGISTRAR);

    // Staff can run cohorts but cannot recruit more administrators —
    // otherwise `staff` and `owner` are the same thing.
    const asStaff = await rpc("add_institution_admin", {
      p_institution_id: institutionId, p_user_id: OUTSIDER, p_admin_role: "staff",
    }, STAFF);

    expect(asStaff.error?.message).toContain("FORBIDDEN");
    expect(store.rows("institution_admins").filter((a) => a.institution_id === institutionId))
      .toHaveLength(2);
  });

  it("staff verification needs the platform scope and a reason", async () => {
    const { institutionId } = await institutionWithCohort();

    const noScope = await rpc("admin_verify_institution", {
      p_institution_id: institutionId, p_verified: true, p_reason: "Checked the AISHE code.",
    }, REGISTRAR);
    expect(noScope.error).not.toBeNull();

    const noReason = await rpc("admin_verify_institution", {
      p_institution_id: institutionId, p_verified: true, p_reason: "",
    }, PLATFORM_ADMIN);
    expect(noReason.error?.message).toContain("REASON_REQUIRED");

    const ok = await rpc("admin_verify_institution", {
      p_institution_id: institutionId, p_verified: true, p_reason: "Checked the AISHE code.",
    }, PLATFORM_ADMIN);
    expect(ok.error).toBeNull();
    expect(store.rows("institutions").find((i) => i.id === institutionId)!.verified_at).not.toBeNull();
  });
});

describe("creating a cohort", () => {
  it("refuses a DORMANT vertical", async () => {
    // ⚠️  The whole dormant-vertical guarantee: GATE cannot be reached by
    //     crafting a request, and a cohort must not become the way in.
    const { cohortError } = await institutionWithCohort("gate");

    expect(cohortError?.message).toContain("VERTICAL_DORMANT");
    expect(store.rows("cohorts")).toHaveLength(0);
  });

  it("refuses somebody who does not administer the institution", async () => {
    const { institutionId } = await institutionWithCohort();

    const result = await rpc("create_cohort", {
      p_institution_id: institutionId, p_name: "Sneaky batch", p_vertical_key: "bpsc",
    }, OUTSIDER);

    expect(result.error?.message).toContain("FORBIDDEN");
  });
});

describe("the roster", () => {
  it("an invitation is NOT membership until it is answered", async () => {
    const { cohortId } = await institutionWithCohort();

    const invited = await rpc("invite_to_cohort", {
      p_cohort_id: cohortId, p_user_id: STUDENT, p_member_role: "learner",
    }, REGISTRAR);

    expect(invited.error).toBeNull();
    expect((invited.data as { status: string }).status).toBe("invited");

    // ⚠️  A roster discloses your name to everybody else on it, so being
    //     placed on one is a disclosure somebody else made about you.
    //     Another student must not see them yet.
    await rpc("invite_to_cohort", { p_cohort_id: cohortId, p_user_id: STUDENT2 }, REGISTRAR);
    await rpc("respond_to_cohort_invite", { p_cohort_id: cohortId, p_accept: true }, STUDENT2);

    const asPeer = await rpc("cohort_roster", { p_cohort_id: cohortId }, STUDENT2);
    const peerRows = asPeer.data as Array<Record<string, unknown>>;
    expect(peerRows.map((r) => r.user_id)).toEqual([STUDENT2]);

    // The administrator DOES see the unanswered one — "we asked and they
    // have not replied" is the institution's business.
    const asAdmin = await rpc("cohort_roster", { p_cohort_id: cohortId }, REGISTRAR);
    const adminRows = asAdmin.data as Array<Record<string, unknown>>;
    expect(adminRows.map((r) => r.user_id).sort()).toEqual([STUDENT, STUDENT2].sort());
  });

  it("accepting joins, declining does not", async () => {
    const { cohortId } = await institutionWithCohort();
    await rpc("invite_to_cohort", { p_cohort_id: cohortId, p_user_id: STUDENT }, REGISTRAR);

    const declined = await rpc("respond_to_cohort_invite", {
      p_cohort_id: cohortId, p_accept: false,
    }, STUDENT);

    expect((declined.data as { status: string }).status).toBe("declined");
    const row = store.rows("cohort_members")[0]!;
    expect(row.joined_at).toBeNull();
  });

  it("re-inviting an active member is a no-op rather than an error", async () => {
    // An admin double-clicking a roster of forty should not see a failure.
    const { cohortId } = await institutionWithCohort();
    await rpc("invite_to_cohort", { p_cohort_id: cohortId, p_user_id: STUDENT }, REGISTRAR);
    await rpc("respond_to_cohort_invite", { p_cohort_id: cohortId, p_accept: true }, STUDENT);

    const again = await rpc("invite_to_cohort", {
      p_cohort_id: cohortId, p_user_id: STUDENT,
    }, REGISTRAR);

    expect(again.error).toBeNull();
    expect((again.data as { changed: boolean }).changed).toBe(false);
    expect(store.rows("cohort_members")).toHaveLength(1);
  });

  it("only an administrator can invite", async () => {
    const { cohortId } = await institutionWithCohort();

    const result = await rpc("invite_to_cohort", {
      p_cohort_id: cohortId, p_user_id: OUTSIDER,
    }, STUDENT);

    expect(result.error?.message).toContain("FORBIDDEN");
  });

  it("a member can leave, and an admin can remove — the row is KEPT as removed", async () => {
    const { cohortId } = await institutionWithCohort();
    await rpc("invite_to_cohort", { p_cohort_id: cohortId, p_user_id: STUDENT }, REGISTRAR);
    await rpc("respond_to_cohort_invite", { p_cohort_id: cohortId, p_accept: true }, STUDENT);

    const left = await rpc("remove_cohort_member", {
      p_cohort_id: cohortId, p_user_id: STUDENT,
    }, STUDENT);

    expect(left.error).toBeNull();
    // Not deleted: the roster is evidence of who could see what, and
    // deleting the row loses the fact that they were once there.
    expect(store.rows("cohort_members")).toHaveLength(1);
    expect(store.rows("cohort_members")[0]!.status).toBe("removed");
  });

  it("a removed person cannot walk back in on the old invitation", async () => {
    const { cohortId } = await institutionWithCohort();
    await rpc("invite_to_cohort", { p_cohort_id: cohortId, p_user_id: STUDENT }, REGISTRAR);
    await rpc("remove_cohort_member", { p_cohort_id: cohortId, p_user_id: STUDENT }, REGISTRAR);

    const result = await rpc("respond_to_cohort_invite", {
      p_cohort_id: cohortId, p_accept: true,
    }, STUDENT);

    expect(result.error?.message).toContain("CONFLICT");
  });

  it("a stranger cannot read the roster at all", async () => {
    const { cohortId } = await institutionWithCohort();
    await rpc("invite_to_cohort", { p_cohort_id: cohortId, p_user_id: STUDENT }, REGISTRAR);
    await rpc("respond_to_cohort_invite", { p_cohort_id: cohortId, p_accept: true }, STUDENT);

    const result = await rpc("cohort_roster", { p_cohort_id: cohortId }, OUTSIDER);
    expect(result.data as unknown[]).toEqual([]);
  });
});

describe("a cohort never commits a student to a payment", () => {
  /**
   * ⚠️  THE LOAD-BEARING CONSTRAINT.
   *
   *     Any bulk-purchase path would put the platform between a payer and a
   *     beneficiary, which is the one thing the payments design exists to
   *     avoid — regulatory, not a preference. So membership grants
   *     VISIBILITY and never liability.
   */
  it("attaching a paid session to a cohort creates NO orders and NO participants", async () => {
    const { cohortId } = await institutionWithCohort();

    await rpc("invite_to_cohort", { p_cohort_id: cohortId, p_user_id: STUDENT }, REGISTRAR);
    await rpc("respond_to_cohort_invite", { p_cohort_id: cohortId, p_accept: true }, STUDENT);

    const attached = await rpc("attach_session_to_cohort", {
      p_cohort_id: cohortId, p_session_id: SESSION,
    }, MENTOR);

    expect(attached.error).toBeNull();

    // The session is now visible to the cohort...
    const list = await rpc("cohort_session_list", { p_cohort_id: cohortId }, STUDENT);
    expect((list.data as unknown[])).toHaveLength(1);

    // ...and not one rupee, order or seat was created for anybody.
    expect(store.rows("payment_orders")).toHaveLength(0);
    expect(store.rows("session_participants")).toHaveLength(0);
    expect(store.rows("payment_requests")).toHaveLength(0);
    expect(store.rows("order_beneficiaries")).toHaveLength(0);
  });

  it("an administrator cannot attach a session belonging to a mentor who is not on the roster", async () => {
    // Otherwise any institution could attach somebody else's session and
    // present another mentor's work as its own programme.
    const { cohortId } = await institutionWithCohort();

    const result = await rpc("attach_session_to_cohort", {
      p_cohort_id: cohortId, p_session_id: SESSION,
    }, REGISTRAR);

    expect(result.error?.message).toContain("FORBIDDEN");
    expect(store.rows("cohort_sessions")).toHaveLength(0);
  });

  it("an administrator CAN attach it once that mentor is an active mentor on the cohort", async () => {
    const { cohortId } = await institutionWithCohort();

    await rpc("invite_to_cohort", {
      p_cohort_id: cohortId, p_user_id: MENTOR, p_member_role: "mentor",
    }, REGISTRAR);
    await rpc("respond_to_cohort_invite", { p_cohort_id: cohortId, p_accept: true }, MENTOR);

    // Membership IS the consent.
    const result = await rpc("attach_session_to_cohort", {
      p_cohort_id: cohortId, p_session_id: SESSION,
    }, REGISTRAR);

    expect(result.error).toBeNull();
    expect(store.rows("cohort_sessions")).toHaveLength(1);
  });

  it("refuses a session from a different track", async () => {
    const { institutionId } = await institutionWithCohort();
    const other = await rpc("create_cohort", {
      p_institution_id: institutionId, p_name: "CUET batch", p_vertical_key: "cuet",
    }, REGISTRAR);
    const cuetCohort = (other.data as { cohort_id: string }).cohort_id;

    const result = await rpc("attach_session_to_cohort", {
      p_cohort_id: cuetCohort, p_session_id: SESSION,
    }, MENTOR);

    expect(result.error?.message).toContain("CONFLICT");
  });

  it("attaching twice does not duplicate the row", async () => {
    const { cohortId } = await institutionWithCohort();
    await rpc("attach_session_to_cohort", { p_cohort_id: cohortId, p_session_id: SESSION }, MENTOR);
    await rpc("attach_session_to_cohort", { p_cohort_id: cohortId, p_session_id: SESSION }, MENTOR);

    expect(store.rows("cohort_sessions")).toHaveLength(1);
  });

  it("the mentor can detach their own session", async () => {
    const { cohortId } = await institutionWithCohort();
    await rpc("attach_session_to_cohort", { p_cohort_id: cohortId, p_session_id: SESSION }, MENTOR);

    const result = await rpc("detach_session_from_cohort", {
      p_cohort_id: cohortId, p_session_id: SESSION,
    }, MENTOR);

    expect(result.error).toBeNull();
    expect(store.rows("cohort_sessions")).toHaveLength(0);
  });
});

describe("my cohorts", () => {
  it("lists an unanswered invitation FIRST, because it is the only row needing an action", async () => {
    const { institutionId, cohortId } = await institutionWithCohort();

    const second = await rpc("create_cohort", {
      p_institution_id: institutionId, p_name: "CUET batch", p_vertical_key: "cuet",
    }, REGISTRAR);
    const cuetCohort = (second.data as { cohort_id: string }).cohort_id;

    // Accepted on one, unanswered on the other.
    await rpc("invite_to_cohort", { p_cohort_id: cohortId, p_user_id: STUDENT }, REGISTRAR);
    await rpc("respond_to_cohort_invite", { p_cohort_id: cohortId, p_accept: true }, STUDENT);
    await rpc("invite_to_cohort", { p_cohort_id: cuetCohort, p_user_id: STUDENT }, REGISTRAR);

    const mine = await rpc("my_cohorts", {}, STUDENT);
    const rows = mine.data as Array<Record<string, unknown>>;

    expect(rows).toHaveLength(2);
    expect(rows[0]!.member_status).toBe("invited");
    expect(rows[0]!.cohort_id).toBe(cuetCohort);
  });

  it("counts only ACTIVE members", async () => {
    const { cohortId } = await institutionWithCohort();
    await rpc("invite_to_cohort", { p_cohort_id: cohortId, p_user_id: STUDENT }, REGISTRAR);
    await rpc("respond_to_cohort_invite", { p_cohort_id: cohortId, p_accept: true }, STUDENT);
    // Invited, never answered — not a member.
    await rpc("invite_to_cohort", { p_cohort_id: cohortId, p_user_id: STUDENT2 }, REGISTRAR);

    const mine = await rpc("my_cohorts", {}, REGISTRAR);
    const rows = mine.data as Array<Record<string, unknown>>;

    expect(Number(rows[0]!.member_count)).toBe(1);
  });

  it("shows an administrator their cohort even when they are not on the roster", async () => {
    const { cohortId } = await institutionWithCohort();

    const mine = await rpc("my_cohorts", {}, REGISTRAR);
    const rows = mine.data as Array<Record<string, unknown>>;

    expect(rows).toHaveLength(1);
    expect(rows[0]!.cohort_id).toBe(cohortId);
    expect(rows[0]!.is_admin).toBe(true);
    expect(rows[0]!.member_status).toBe("admin");
  });

  it("shows a stranger nothing", async () => {
    await institutionWithCohort();
    const mine = await rpc("my_cohorts", {}, OUTSIDER);
    expect(mine.data as unknown[]).toEqual([]);
  });
});

describe("finding somebody to invite", () => {
  it("resolves a username to an id and a display name, case-insensitively", async () => {
    const result = await rpc("find_profile_by_username", { p_username: "  RaVi " });
    const rows = result.data as Array<Record<string, unknown>>;

    expect(rows).toHaveLength(1);
    expect(rows[0]!.user_id).toBe(STUDENT);
    expect(rows[0]!.full_name).toBe("Ravi Student");
  });

  it("NEVER returns an email or a phone number", async () => {
    // ⚠️  Reachable by anybody who can guess a username. RLS grants whole
    //     rows and cannot blank a column, which is why this is a projection
    //     rather than a widened policy.
    const result = await rpc("find_profile_by_username", { p_username: "ravi" });
    const row = (result.data as Array<Record<string, unknown>>)[0]!;

    expect(Object.keys(row).sort()).toEqual(["full_name", "user_id"]);
  });

  it("returns nothing for an unknown username", async () => {
    const result = await rpc("find_profile_by_username", { p_username: "nobodyatall" });
    expect(result.data as unknown[]).toEqual([]);
  });
});
