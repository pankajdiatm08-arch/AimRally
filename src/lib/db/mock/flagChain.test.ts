import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./rpc";
import { MockStore } from "./store";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE FLAG HIERARCHY, ON THE FUNCTION THE PRODUCT ACTUALLY READS (164)
 * ═══════════════════════════════════════════════════════════════════════
 *  160 added `parent_key`, wrote `flag_chain_on_for_user`, and stated in its
 *  own header that it made the chain effective. It did not: `flags.ts` reads
 *  `feature_flags_for_current_user` and nothing else, and that function
 *  resolved every flag on its own. `flag_chain_on_for_user` had no caller
 *  anywhere in `src/`.
 *
 *  So "meta refund flag off means every kind of refund is off" was written
 *  down, tested at the wrong entry point, and not in effect. These tests are
 *  pinned to the reader the application uses, which is the only place the
 *  guarantee means anything.
 *
 *  The invariant, in one line: a parent can only ever SUPPRESS.
 */

const LEARNER = "00000000-0000-0000-0000-0000000000e1";
const ADMIN = "00000000-0000-0000-0000-0000000000e2";

let store: MockStore;

const flag = (key: string, enabled: boolean, parent: string | null = null) => ({
  key, enabled, parent_key: parent, rollout: "all",
  learner_enabled: null, mentor_enabled: null, anonymous_enabled: null,
  description: key, label: key, category: "money", risk_level: "low",
  lifecycle: "core", is_guardrail: false, is_connected: true,
  updated_by: null, updated_at: "2026-08-01T00:00:00.000Z",
});

/** What the application would see. */
const resolve = async (as: string | null = LEARNER) => {
  const res = await callRpc(store, "feature_flags_for_current_user", { p_role: null }, as);
  const rows = res.data as { key: string; enabled: boolean; source: string }[];
  return new Map(rows.map((r) => [r.key, r]));
};

beforeEach(() => {
  store = new MockStore();
  store.rows("feature_flags").length = 0;
  store.rows("profiles").push(
    { id: LEARNER, full_name: "Ravi Learner" },
    { id: ADMIN, full_name: "Staff", is_internal: true },
  );
  store.rows("role_memberships").push(
    { user_id: LEARNER, role: "learner", status: "active" },
    { user_id: ADMIN, role: "admin", status: "active" },
  );
});

describe("parent flags suppress children (164)", () => {
  it("a child reads false when its parent is off, however its own row reads", async () => {
    store.rows("feature_flags").push(
      flag("enableRefunds", false),
      flag("enableNonDeliveryRefunds", true, "enableRefunds"),
    );

    const flags = await resolve();
    expect(flags.get("enableNonDeliveryRefunds")?.enabled).toBe(false);
  });

  it("says the PARENT decided, not the master switch", async () => {
    /**
     * The console renders `source` verbatim. An admin looking at a row whose
     * own value is `true` and whose resolved value is `false` has to be told
     * a parent did it — `master_off` would send them to change the wrong
     * switch, and `master` would look like the console contradicting itself.
     */
    store.rows("feature_flags").push(
      flag("enableRefunds", false),
      flag("enableLearnerWithdrawalRefunds", true, "enableRefunds"),
    );

    expect((await resolve()).get("enableLearnerWithdrawalRefunds")?.source).toBe("parent_off");
  });

  it("a parent that is ON never promotes a child that is off", async () => {
    // Suppression only. If a parent could promote, switching a family on
    // would switch on every unfinished thing inside it.
    store.rows("feature_flags").push(
      flag("enableRefunds", true),
      flag("enableStoreCreditRail", false, "enableRefunds"),
    );

    const flags = await resolve();
    expect(flags.get("enableStoreCreditRail")?.enabled).toBe(false);
    expect(flags.get("enableStoreCreditRail")?.source).toBe("master");
  });

  it("suppresses a grandchild, not just a direct child", async () => {
    // The refund family is two deep in places, and a rule that stopped at
    // one level would leave the deepest features unreachable by the meta
    // switch — which is precisely the case somebody would rely on.
    store.rows("feature_flags").push(
      flag("enableCohorts", false),
      flag("enableCohortSpaces", true, "enableCohorts"),
      flag("enableCohortLeaderboard", true, "enableCohortSpaces"),
    );

    const flags = await resolve();
    expect(flags.get("enableCohortSpaces")?.enabled).toBe(false);
    expect(flags.get("enableCohortLeaderboard")?.enabled).toBe(false);
  });

  it("keeps the kill switch above the chain", async () => {
    // `rollout = 'none'` can only ever answer "off" and no other layer
    // survives it. A parent being on must not resurrect it.
    store.rows("feature_flags").push(
      flag("enableRefunds", true),
      { ...flag("enablePartnerInitiatedRefunds", true, "enableRefunds"), rollout: "none" },
    );

    const flags = await resolve();
    expect(flags.get("enablePartnerInitiatedRefunds")?.enabled).toBe(false);
    expect(flags.get("enablePartnerInitiatedRefunds")?.source).toBe("master_off");
  });

  it("applies to an admin too", async () => {
    /**
     * ⚠️  THE CASE THAT HID A DIFFERENT BUG FOR MONTHS. The mock resolver
     *     once returned a hardcoded `true` for staff, so every flag read as
     *     on for an admin and any test asserting "this is off" while signed
     *     in as staff passed for the wrong reason. The chain must not
     *     reintroduce an exemption.
     */
    store.rows("feature_flags").push(
      flag("enableRefunds", false),
      flag("enableInstitutionInitiatedRefunds", true, "enableRefunds"),
    );

    expect((await resolve(ADMIN)).get("enableInstitutionInitiatedRefunds")?.enabled).toBe(false);
  });

  it("applies to an anonymous caller", async () => {
    store.rows("feature_flags").push(
      flag("enableRefunds", false),
      flag("enableNonDeliveryRefunds", true, "enableRefunds"),
    );

    expect((await resolve(null)).get("enableNonDeliveryRefunds")?.enabled).toBe(false);
  });

  it("a cycle in parent_key refuses rather than hanging", async () => {
    /**
     * `feature_flags_parent_not_self` blocks A→A and nothing blocks A→B→A.
     * This function runs on the path of every request, so an unbounded walk
     * would take the whole application down — failing closed is the only
     * acceptable degradation.
     */
    store.rows("feature_flags").push(
      flag("cycleA", true, "cycleB"),
      flag("cycleB", true, "cycleA"),
    );

    const flags = await resolve();
    expect(flags.get("cycleA")?.enabled).toBe(false);
    expect(flags.get("cycleB")?.enabled).toBe(false);
  });

  it("treats an EMPTY STRING parent as no parent, not as a missing one", async () => {
    /**
     * ⚠️  THE SHAPE THE CSV DRIVER ACTUALLY PRODUCES. A blank cell reads back
     *     as `""`, never `null`, and `"" != null` is true — so a null check
     *     alone treats 166 parentless flags as having a parent named `""`,
     *     finds no such flag, and suppresses every single one. That is not
     *     failing closed, it is an outage with a plausible-looking cause.
     *
     *     The other tests in this file all pass `null`, because the helper
     *     does, so none of them could see this. It was caught by a probe
     *     against the running server, which is the only place the CSV shape
     *     exists.
     */
    store.rows("feature_flags").push(
      { ...flag("enablePayments", true), parent_key: "" },
      { ...flag("enableRefunds", true), parent_key: "   " },
    );

    const flags = await resolve();
    expect(flags.get("enablePayments")?.enabled).toBe(true);
    expect(flags.get("enableRefunds")?.enabled).toBe(true);
  });

  it("leaves a parentless flag exactly as it was", async () => {
    // The change must be invisible to the 166 flags with no parent.
    store.rows("feature_flags").push(
      flag("enablePayments", true),
      flag("enableSomethingOff", false),
    );

    const flags = await resolve();
    expect(flags.get("enablePayments")?.enabled).toBe(true);
    expect(flags.get("enablePayments")?.source).toBe("master");
    expect(flags.get("enableSomethingOff")?.enabled).toBe(false);
  });

  it("honours listed include and exclude overrides without letting an excluded user in", async () => {
    store.rows("feature_flags").push({ ...flag("enableCampaignOwnershipTransfer", false), rollout: "listed" });
    store.rows("feature_flag_user_overrides").push(
      { flag_key: "enableCampaignOwnershipTransfer", user_id: LEARNER, enabled: true, reason: "pilot" },
      { flag_key: "enableCampaignOwnershipTransfer", user_id: ADMIN, enabled: false, reason: "excluded" },
    );

    expect((await resolve(LEARNER)).get("enableCampaignOwnershipTransfer")?.enabled).toBe(true);
    expect((await resolve(ADMIN)).get("enableCampaignOwnershipTransfer")?.enabled).toBe(false);
    expect((await resolve(null)).get("enableCampaignOwnershipTransfer")?.enabled).toBe(false);
  });
});
