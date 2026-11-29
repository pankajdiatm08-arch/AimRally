/**
 * 254 — `referral_inviter_preview` on the mock driver.
 *
 * The SQL twin is proven inside migration 254 itself (three `do` blocks, all
 * rolled back). This holds the mock to the same answers, because the mock is
 * the default driver and a projection that names people more readily here
 * than in Postgres would make every screenshot and journey lie about what a
 * visitor sees.
 *
 * What matters most is what is NOT returned: a surname, an email, a phone, or
 * any name at all while either switch is off.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { MockStore } from "./mock/store";
import { callRpc } from "./mock/rpc";

const SHARER = "00000000-0000-0000-0000-000000254a01";
const VIEWER = "00000000-0000-0000-0000-000000254b02";
const CODE = "A1B2C3D4";

let store: MockStore;

/** Both switches, shaped as 101 and 254 seed them; rollout is the switch. */
function setSwitches(parent: "none" | "all", leaf: "none" | "all") {
  const flags = store.rows("feature_flags");
  flags.length = 0;
  flags.push(
    {
      key: "enableReferralDeepLinks", rollout: parent, enabled: parent === "all",
      learner_enabled: null, mentor_enabled: null, anonymous_enabled: true, parent_key: null,
    },
    {
      key: "enableReferralInviterName", rollout: leaf, enabled: leaf === "all",
      // As 254 seeds it: every audience inherits (see the migration's note).
      learner_enabled: null, mentor_enabled: null, anonymous_enabled: null,
      parent_key: "enableReferralDeepLinks",
    },
  );
}

async function preview(code: unknown, uid: string | null = null) {
  const result = await callRpc(store, "referral_inviter_preview", { p_code: code }, uid);
  // Every refusal is a NULL answer, never an error a caller could tell apart.
  expect(result.error).toBeNull();
  return result.data;
}

beforeEach(() => {
  // Ephemeral: nothing here is persisted to disk.
  store = new MockStore(false, true);
  store.rows("profiles").push(
    {
      id: SHARER, full_name: "  Asha   Verma Kumari ", username: "asha_v",
      email: "asha.verma@example.test", phone: "+919876543210", active_role: "learner",
    },
    { id: VIEWER, full_name: "Viewer Person", email: "viewer@example.test", active_role: "learner" },
  );
  store.rows("role_memberships").push(
    { user_id: SHARER, role: "learner", status: "active" },
    { user_id: VIEWER, role: "learner", status: "active" },
  );
  store.rows("referral_codes").push({ user_id: SHARER, code: CODE, created_at: "2026-10-01T00:00:00.000Z" });
  setSwitches("all", "all");
});

describe("referral_inviter_preview (mock)", () => {
  it("names the sharer by first name only", async () => {
    const name = await preview(CODE);
    expect(name).toBe("Asha");
    // Nothing else about the person rides along.
    for (const leaked of ["Verma", "Kumari", "asha_v", "example.test", "98765", SHARER]) {
      expect(String(name)).not.toContain(leaked);
    }
  });

  it("normalises the code the way claim_referral does", async () => {
    expect(await preview(`  ${CODE.toLowerCase()} `)).toBe("Asha");
  });

  it("answers null for an unknown code, without an error", async () => {
    expect(await preview("FFFFFFFF")).toBeNull();
  });

  it("answers null for a code that is not eight hex characters, even one in the table", async () => {
    store.rows("referral_codes").push({ user_id: VIEWER, code: "ZQ254ZQX", created_at: "2026-10-01T00:00:00.000Z" });
    for (const code of ["ZQ254ZQX", "", "   ", "ABC", "A1B2C3D", "A1B2C3D4E", "A1B2-C3D", null, undefined, 12345678]) {
      expect(await preview(code), `code ${String(code)}`).toBeNull();
    }
  });

  it("answers null while the leaf switch is off (as shipped)", async () => {
    setSwitches("all", "none");
    expect(await preview(CODE)).toBeNull();
  });

  it("answers null while referral deep links are off, whatever the leaf says", async () => {
    setSwitches("none", "all");
    expect(await preview(CODE)).toBeNull();
  });

  it("gives a signed-in caller exactly what a signed-out one gets — a first name, nothing more", async () => {
    // The audiences inherit so /referrals can tell the SHARER they will be
    // named; the banner itself is mounted for signed-out visitors only.
    expect(await preview(CODE, VIEWER)).toBe("Asha");
  });

  it("answers null to a signed-in caller when the leaf is off for learners", async () => {
    store.rows("feature_flags").find((f) => f.key === "enableReferralInviterName")!.learner_enabled = false;
    expect(await preview(CODE, VIEWER)).toBeNull();
  });

  it("answers null for a suspended sharer", async () => {
    store.rows("role_memberships").find((m) => m.user_id === SHARER)!.status = "suspended";
    expect(await preview(CODE)).toBeNull();
  });

  it("answers null when ANY of the sharer's roles is revoked, not only the learner one", async () => {
    store.rows("role_memberships").push({ user_id: SHARER, role: "mentor", status: "revoked" });
    expect(await preview(CODE)).toBeNull();
  });

  it("still names a sharer whose other application is merely pending", async () => {
    store.rows("role_memberships").push({ user_id: SHARER, role: "mentor", status: "pending" });
    expect(await preview(CODE)).toBe("Asha");
  });

  it("answers null when the sharer has no active role at all", async () => {
    store.rows("role_memberships").find((m) => m.user_id === SHARER)!.status = "pending";
    expect(await preview(CODE)).toBeNull();
  });

  it("answers null for a sharer who asked to be deleted, and not once they cancelled", async () => {
    const request = { id: "d-254", user_id: SHARER, status: "queued", completed_at: null };
    store.rows("deletion_requests").push(request);
    expect(await preview(CODE)).toBeNull();
    request.status = "cancelled";
    expect(await preview(CODE)).toBe("Asha");
  });

  it("never shows an email address or a phone number as a first name", async () => {
    const profile = store.rows("profiles").find((p) => p.id === SHARER)!;
    for (const fullName of ["asha.verma@example.test Verma", "+91 98765 43210", "9876543210", "   ", "", null]) {
      profile.full_name = fullName;
      expect(await preview(CODE), `full_name ${JSON.stringify(fullName)}`).toBeNull();
    }
  });

  it("splits on a no-break space, so the surname cannot ride along", async () => {
    store.rows("profiles").find((p) => p.id === SHARER)!.full_name = "Asha Verma";
    expect(await preview(CODE)).toBe("Asha");
  });

  it("cuts a long first word to 40 characters", async () => {
    const word = "Abcdefghij".repeat(6);
    store.rows("profiles").find((p) => p.id === SHARER)!.full_name = `${word} Verma`;
    const name = await preview(CODE);
    expect(name).toBe(word.slice(0, 40));
    expect(String(name)).toHaveLength(40);
  });
});
