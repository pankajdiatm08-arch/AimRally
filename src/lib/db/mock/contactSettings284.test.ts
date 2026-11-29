import { beforeEach, describe, expect, it } from "vitest";
import { configRepo } from "../repositories/config";
import type { Client } from "../repositories/support";
import { MockQuery } from "./query";
import { callRpc } from "./rpc";
import { MockStore, type Row } from "./store";

/**
 * 284 — contact details are an admin setting, and an invoice remembers the
 * business model it was issued under.
 *
 * The mock half: the RPC mirror refuses what the SQL refuses, in the same
 * order, and writes one audit row with before and after; the repository
 * never throws; and `issue_invoice` stamps `business_model` from
 * `enableSellerModel` read platform-wide, without rewriting an earlier
 * invoice. Postgres is pinned by 284's own proof blocks.
 */
const ADMIN = "00000000-0000-0000-0000-0000000284a1";
const VERIFIER = "00000000-0000-0000-0000-0000000284a2";
const LEARNER = "00000000-0000-0000-0000-0000000284c1";

let store: MockStore;

beforeEach(() => {
  store = new MockStore(false, true);
  const push = (t: string, rows: Row[]) => store.rows(t).push(...rows);
  push("contact_settings", [{ id: true, support_email: null, support_phone: null, postal_address: null, updated_by: null, updated_at: "2026-01-01T00:00:00.000Z" }]);
  push("profiles", [
    { id: ADMIN, full_name: "Platform Admin", is_internal: true },
    { id: VERIFIER, full_name: "Queue Clearer", is_internal: true },
    { id: LEARNER, full_name: "Ravi Learner" },
  ]);
  push("role_memberships", [
    { user_id: ADMIN, role: "admin", status: "active" },
    { user_id: VERIFIER, role: "admin", status: "active" },
    { user_id: LEARNER, role: "learner", status: "active" },
  ]);
  push("admin_profiles", [
    { user_id: ADMIN, granted_by: VERIFIER, scopes: ["platform"] },
    { user_id: VERIFIER, granted_by: ADMIN, scopes: ["verification"] },
  ]);
});

const set = (email: string | null, phone: string | null, address: string | null, reason: string, uid: string | null) =>
  callRpc(store, "admin_set_contact_settings",
    { p_support_email: email, p_support_phone: phone, p_postal_address: address, p_reason: reason }, uid);

const repoAs = (uid: string | null) =>
  configRepo(async () => ({
    from: (t: string) => new MockQuery(store, t),
    rpc: (name: string, params: Record<string, unknown>) => callRpc(store, name, params, uid),
  }) as unknown as Client);

const row = () => store.rows("contact_settings")[0]!;
const audits = () => store.rows("audit_log").filter((a) => a.action === "contact_settings.updated");

describe("284 — admin_set_contact_settings, mock", () => {
  it("refuses a signed-out caller and a learner, and an admin without the platform scope", async () => {
    expect((await set("help@example.in", null, null, "trying it", null)).error?.message).toBe("FORBIDDEN");
    expect((await set("help@example.in", null, null, "trying it", LEARNER)).error?.message).toBe("FORBIDDEN");
    expect((await set("help@example.in", null, null, "trying it", VERIFIER)).error?.message).toMatch(/^SCOPE_REQUIRED/);
    expect(row().support_email).toBeNull();
    expect(audits()).toHaveLength(0);
  });

  it("refuses a malformed email, a phone with no digits, a short address and a missing reason", async () => {
    expect((await set("not an address", null, null, "publishing", ADMIN)).error?.message).toMatch(/^VALIDATION_FAILED/);
    expect((await set(null, "call us", null, "publishing", ADMIN)).error?.message).toMatch(/^VALIDATION_FAILED/);
    expect((await set(null, null, "Patna", "publishing", ADMIN)).error?.message).toMatch(/^VALIDATION_FAILED/);
    expect((await set("help@example.in", null, null, " x ", ADMIN)).error?.message).toMatch(/^REASON_REQUIRED/);
    expect(audits()).toHaveLength(0);
  });

  it("sets all three with one audit row holding before and after, and a blank clears one line", async () => {
    const r = await set(" Help@Example.IN ", "+91  98765 43210", "12 Example Road, Patna 800001", "publishing support details", ADMIN);
    expect(r.error).toBeFalsy();
    expect(r.data).toEqual({ supportEmail: "help@example.in", supportPhone: "+91 98765 43210", postalAddress: "12 Example Road, Patna 800001" });
    expect(audits()).toHaveLength(1);
    expect(audits()[0]!.metadata).toMatchObject({
      before: { supportEmail: null, supportPhone: null, postalAddress: null },
      after: { supportEmail: "help@example.in" },
    });

    await set("help@example.in", "", "12 Example Road, Patna 800001", "withdrawing the phone line", ADMIN);
    expect(row().support_phone).toBeNull();
    expect(row().support_email).toBe("help@example.in");
    expect(audits()).toHaveLength(2);
  });
});

describe("284 — configRepo.contactSettings / setContactSettings, mock", () => {
  it("reads the empty seed as nothing set", async () => {
    expect(await repoAs(null).contactSettings()).toEqual({ supportEmail: null, supportPhone: null, postalAddress: null });
  });

  it("never throws: a missing row reads as nothing set", async () => {
    store.rows("contact_settings").splice(0);
    expect(await repoAs(null).contactSettings()).toEqual({ supportEmail: null, supportPhone: null, postalAddress: null });
  });

  it("round-trips through the setter as a platform admin and refuses a learner", async () => {
    const saved = await repoAs(ADMIN).setContactSettings({
      supportEmail: "help@example.in", supportPhone: null, postalAddress: null, reason: "launch",
    });
    expect(saved).toEqual({ supportEmail: "help@example.in", supportPhone: null, postalAddress: null });
    expect(await repoAs(null).contactSettings()).toMatchObject({ supportEmail: "help@example.in" });
    await expect(repoAs(LEARNER).setContactSettings({
      supportEmail: "x@example.in", supportPhone: null, postalAddress: null, reason: "not mine",
    })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("284 — issue_invoice stamps the business model in force, mock", () => {
  const PARTNER = "00000000-0000-0000-0000-0000000284b1";
  const order = (id: string): Row => ({
    id, learner_id: LEARNER, mentor_id: PARTNER, payer_user_id: LEARNER, session_id: null,
    amount_paise: 9900, platform_fee_paise: 900, mentor_amount_paise: 9000, status: "paid_held",
    refunded_paise: 0, created_at: "2026-10-16T00:00:00.000Z",
  });
  const setModel = (rollout: "none" | "listed" | "all") => {
    const flags = store.rows("feature_flags");
    const existing = flags.find((f) => f.key === "enableSellerModel");
    const next = { key: "enableSellerModel", rollout, enabled: rollout === "all", parent_key: null };
    if (existing) Object.assign(existing, next); else flags.push(next);
  };
  const modelOf = (orderId: string) => store.rows("invoices").find((i) => i.order_id === orderId)?.business_model;

  it("off is marketplace, listed is marketplace, on is seller — and switching never rewrites an issued invoice", async () => {
    store.rows("payment_orders").push(order("o-284-1"), order("o-284-2"), order("o-284-3"));

    setModel("none");
    await callRpc(store, "issue_invoice", { p_order_id: "o-284-1" }, null);
    expect(modelOf("o-284-1")).toBe("marketplace");

    // `listed` names people; a business model has nobody to resolve for.
    setModel("listed");
    await callRpc(store, "issue_invoice", { p_order_id: "o-284-2" }, null);
    expect(modelOf("o-284-2")).toBe("marketplace");

    setModel("all");
    await callRpc(store, "issue_invoice", { p_order_id: "o-284-3" }, null);
    expect(modelOf("o-284-3")).toBe("seller");
    expect(modelOf("o-284-1")).toBe("marketplace");
  });
});
