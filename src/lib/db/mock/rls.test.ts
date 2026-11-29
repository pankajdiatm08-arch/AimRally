import { describe, expect, it } from "vitest";
import { applyRls, contextFor, insertRefused, SERVICE_CONTEXT, type RlsContext } from "./rls";
import { MockStore } from "./store";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE RLS SIMULATION ITSELF
 * ═══════════════════════════════════════════════════════════════════════
 *  This engine decides whether a row is visible, so a bug in it is either a
 *  false alarm that gets the whole simulation switched off, or — far worse —
 *  a false clean bill of health on a real leak.
 *
 *  The rules being asserted are Postgres's, not ours, and three of them are
 *  counter-intuitive enough to be worth pinning explicitly:
 *
 *    · a denied SELECT returns no rows and NO error
 *    · a denied INSERT raises
 *    · a table with a SELECT policy and no UPDATE policy permits NOBODY to
 *      update it — no policy for a command means denied, not allowed
 */

const LEARNER = "00000000-0000-0000-0000-0000000000f1";
const OTHER = "00000000-0000-0000-0000-0000000000f2";
const STAFF = "00000000-0000-0000-0000-0000000000f3";
const FINANCE = "00000000-0000-0000-0000-0000000000f4";

const ctx = (uid: string | null, over: Partial<RlsContext> = {}): RlsContext => ({
  uid, isAdmin: false, scopes: [], serviceRole: false, ...over,
});

describe("RLS simulation", () => {
  describe("payment_orders — the policy migration 162 exists because of", () => {
    // learner_id = auth.uid() or mentor_id = auth.uid() or public.is_admin()
    const orders = [
      { id: "o1", learner_id: LEARNER, mentor_id: OTHER, amount_paise: 99900 },
      { id: "o2", learner_id: OTHER, mentor_id: OTHER, amount_paise: 50000 },
    ];

    it("shows a learner only their own order", () => {
      const d = applyRls("payment_orders", "select", orders, ctx(LEARNER));
      expect(d.allowed.map((r) => r.id)).toEqual(["o1"]);
      expect(d.dropped).toBe(1);
    });

    it("shows the class's partner both, because they are a party to both", () => {
      const d = applyRls("payment_orders", "select", orders, ctx(OTHER));
      expect(d.allowed).toHaveLength(2);
    });

    it("shows a signed-in stranger NOTHING — the 162 bug", () => {
      /**
       * ⚠️  THE ENTIRE POINT. A cohort administrator is authenticated. They
       *     are simply not a party to the order. A table-level "is this
       *     caller allowed to read payment_orders" check would have let this
       *     through, which is why the engine evaluates per row.
       */
      const d = applyRls("payment_orders", "select", orders, ctx(STAFF));
      expect(d.allowed).toEqual([]);
      expect(d.dropped).toBe(2);
    });

    it("returns no error with the rows — silence is what made it invisible", () => {
      const d = applyRls("payment_orders", "select", orders, ctx(STAFF));
      expect(d.allowed).toEqual([]);
      // There is no error field to check: a denied select is not an error in
      // Postgres, and reproducing that faithfully is the whole exercise.
      expect(d.unmodelled).toBe(false);
    });

    it("shows staff everything", () => {
      const d = applyRls("payment_orders", "select", orders, ctx(STAFF, { isAdmin: true }));
      expect(d.allowed).toHaveLength(2);
    });

    it("lets the service role past without consulting a policy", () => {
      const d = applyRls("payment_orders", "select", orders, SERVICE_CONTEXT);
      expect(d.allowed).toHaveLength(2);
      expect(d.reason).toMatch(/service role/);
    });
  });

  describe("profiles — the policy that hid learner names (167)", () => {
    const rows = [{ id: LEARNER, full_name: "Ravi" }, { id: OTHER, full_name: "Priya" }];

    it("a partner reading a learner's profile gets nothing", () => {
      expect(applyRls("profiles", "select", rows, ctx(OTHER)).allowed.map((r) => r.id))
        .toEqual([OTHER]);
    });

    it("which is why every name on the manage page rendered as the fallback", () => {
      // One lookup per roster row, each returning null. The page had no way
      // to tell "no such person" from "not allowed to know".
      expect(applyRls("profiles", "select", [rows[0]!], ctx(OTHER)).allowed).toEqual([]);
    });
  });

  describe("scopes", () => {
    // learner_credit_ledger: user_id = auth.uid() or has_scope('finance')
    //                        or has_scope('platform')
    const ledger = [{ user_id: LEARNER, delta_paise: 30000 }];

    it("a scope grants nothing without the admin role", () => {
      // `has_scope` is is_admin() AND the scope. A scope alone is not a role.
      expect(applyRls("learner_credit_ledger", "select", ledger,
        ctx(FINANCE, { scopes: ["finance"] })).allowed).toEqual([]);
    });

    it("but does with it", () => {
      expect(applyRls("learner_credit_ledger", "select", ledger,
        ctx(FINANCE, { isAdmin: true, scopes: ["finance"] })).allowed).toHaveLength(1);
    });

    it("and the wrong scope still gets nothing", () => {
      expect(applyRls("learner_credit_ledger", "select", ledger,
        ctx(FINANCE, { isAdmin: true, scopes: ["verification"] })).allowed).toEqual([]);
    });
  });

  describe("the counter-intuitive rules", () => {
    it("an anonymous caller matches no owner column", () => {
      /**
       * ⚠️  `null === null` WOULD ADMIT EVERY ORPHANED ROW. A row whose owner
        *     column is unset must not become visible to somebody with no
        *     identity — that is a leak, not an edge case.
       */
      const rows = [{ id: null, full_name: "Nobody" }, { id: LEARNER, full_name: "Ravi" }];
      expect(applyRls("profiles", "select", rows, ctx(null)).allowed).toEqual([]);
    });

    it("no policy for a command means DENIED, not allowed", () => {
      // profiles has select and update policies. A delete policy it does not
      // have, so nobody may delete a profile — including its owner.
      const d = applyRls("profiles", "delete", [{ id: LEARNER }], ctx(LEARNER));
      expect(d.allowed).toEqual([]);
      expect(d.reason).toMatch(/no delete policy/);
    });

    it("RLS enabled with no policy at all denies everything", () => {
      const d = applyRls("phone_signin_challenges", "select", [{ id: "x" }], ctx(LEARNER));
      expect(d.allowed).toEqual([]);
      expect(d.reason).toMatch(/no policy/);
    });

    it("a table with NO RLS is unrestricted — absent is not denied", () => {
      /**
       * The distinction that a naive implementation gets wrong: Postgres
       * leaves a table completely open unless RLS is explicitly enabled.
       * Treating "no entry in the model" as denial would break every
       * unrestricted table at once.
       */
      const d = applyRls("a_table_that_does_not_exist", "select", [{ id: "x" }], ctx(LEARNER));
      expect(d.allowed).toHaveLength(1);
      expect(d.reason).toMatch(/no RLS/);
    });

    it("an unmodelled predicate is allowed through and flagged, never denied", () => {
      // `refunds` uses `exists (select ... from payment_orders ...)`, which
      // needs a planner. Erring permissive keeps the tool usable; erring
      // strict would have it switched off and then it catches nothing.
      const d = applyRls("refunds", "select", [{ id: "r1", order_id: "o1" }], ctx(STAFF));
      expect(d.unmodelled).toBe(true);
      expect(d.allowed).toHaveLength(1);
    });
  });

  describe("writes", () => {
    it("a refused INSERT raises, unlike a refused SELECT", () => {
      // verification_submissions insert: user_id = auth.uid() and status =
      // 'pending' — an `and`, so it is unmodelled and permissive. profiles
      // has no insert policy at all, which is exactly denied.
      expect(insertRefused("profiles", { id: OTHER }, ctx(LEARNER)))
        .toMatch(/violates row-level security policy/);
    });

    it("and permits what the policy allows", () => {
      expect(insertRefused("a_table_that_does_not_exist", { id: "x" }, ctx(LEARNER))).toBeNull();
    });
  });

  describe("contextFor", () => {
    it("reads admin and scopes the way is_admin() and has_scope() do", () => {
      const store = new MockStore();
      store.rows("role_memberships").push(
        { user_id: STAFF, role: "admin", status: "active" },
        { user_id: LEARNER, role: "learner", status: "active" },
      );
      store.rows("admin_profiles").push({ user_id: STAFF, scopes: ["finance", "platform"] });

      expect(contextFor(store, STAFF)).toMatchObject({
        isAdmin: true, scopes: ["finance", "platform"], serviceRole: false,
      });
      expect(contextFor(store, LEARNER)).toMatchObject({ isAdmin: false, scopes: [] });
      expect(contextFor(store, null)).toMatchObject({ uid: null, isAdmin: false });
    });

    it("ignores a suspended admin membership", () => {
      const store = new MockStore();
      store.rows("role_memberships").push({ user_id: STAFF, role: "admin", status: "suspended" });
      store.rows("admin_profiles").push({ user_id: STAFF, scopes: ["platform"] });
      expect(contextFor(store, STAFF).isAdmin).toBe(false);
      expect(contextFor(store, STAFF).scopes).toEqual([]);
    });
  });
});
