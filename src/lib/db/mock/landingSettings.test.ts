import { beforeEach, describe, expect, it } from "vitest";
import { configRepo } from "../repositories/config";
import type { Client } from "../repositories/support";
import { MockQuery } from "./query";
import { callRpc } from "./rpc";
import { MockStore, type Row } from "./store";

/**
 * 262 — the landing page's featured field is an admin setting.
 *
 * The mock half: the RPC mirror refuses what the SQL refuses, in the same
 * order, and writes the same audit row; the repository reads what the page
 * will read, never throws, and fails open to the pre-262 behaviour ('exam').
 * Postgres is pinned by 262's own proof blocks.
 */
const ADMIN = "00000000-0000-0000-0000-0000000262a1";
const VERIFIER = "00000000-0000-0000-0000-0000000262a2";
const LEARNER = "00000000-0000-0000-0000-0000000262c1";

let store: MockStore;

beforeEach(() => {
  store = new MockStore(false, true);
  const push = (t: string, rows: Row[]) => store.rows(t).push(...rows);
  push("landing_settings", [{ id: true, featured_category: "exam", updated_by: null, updated_at: "2026-01-01T00:00:00.000Z" }]);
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

const set = (category: string | null, reason: string, uid: string | null) =>
  callRpc(store, "admin_set_landing_featured_category", { p_category: category, p_reason: reason }, uid);

/** The real repository over the mock driver, as `uid`. */
const repoAs = (uid: string | null) =>
  configRepo(async () => ({
    from: (t: string) => new MockQuery(store, t),
    rpc: (name: string, params: Record<string, unknown>) => callRpc(store, name, params, uid),
  }) as unknown as Client);

const featured = () => store.rows("landing_settings")[0]?.featured_category ?? null;
const audits = () => store.rows("audit_log").filter((a) => a.action === "landing_settings.featured_category_set");

describe("262 — admin_set_landing_featured_category, mock", () => {
  it("refuses a signed-out caller and a learner with FORBIDDEN, and changes nothing", async () => {
    expect((await set("tech", "trying it", null)).error?.message).toBe("FORBIDDEN");
    expect((await set("tech", "trying it", LEARNER)).error?.message).toBe("FORBIDDEN");
    expect(featured()).toBe("exam");
    expect(audits()).toHaveLength(0);
  });

  it("refuses an admin without the platform scope", async () => {
    expect((await set("tech", "trying it", VERIFIER)).error?.message).toMatch(/^SCOPE_REQUIRED/);
    expect(featured()).toBe("exam");
  });

  it("refuses a category that is not a vertical category, and a reason under three characters", async () => {
    expect((await set("gym", "dormant field", ADMIN)).error?.message).toMatch(/^VALIDATION_FAILED/);
    expect((await set("tech", " x ", ADMIN)).error?.message).toMatch(/^REASON_REQUIRED/);
    expect(featured()).toBe("exam");
    expect(audits()).toHaveLength(0);
  });

  it("sets it, normalising case and spaces, and writes one audit row with before and after", async () => {
    const r = await set("  TECH ", "tech pilot this month", ADMIN);
    expect(r.error).toBeNull();
    expect(r.data).toEqual({ featuredCategory: "tech" });
    expect(featured()).toBe("tech");
    expect(audits()).toHaveLength(1);
    expect(audits()[0]).toMatchObject({
      actor_id: ADMIN, reason: "tech pilot this month",
      metadata: { before: "exam", after: "tech" },
    });
  });

  it("accepts none — the neutral order — as a value, not as a missing field", async () => {
    const r = await set(null, "back to neutral order", ADMIN);
    expect(r.data).toEqual({ featuredCategory: null });
    expect(featured()).toBeNull();
    expect(audits()[0]?.metadata).toMatchObject({ before: "exam", after: null });
  });
});

describe("262 — configRepo.landingSettings / setLandingFeaturedCategory, mock", () => {
  it("reads the seeded 'exam' signed out — the landing page's own read", async () => {
    expect(await repoAs(null).landingSettings()).toEqual({ featuredCategory: "exam" });
  });

  it("reads a stored null as no featured field", async () => {
    store.rows("landing_settings")[0]!.featured_category = null;
    expect(await repoAs(null).landingSettings()).toEqual({ featuredCategory: null });
  });

  it("fails open to 'exam' when the row is missing, and never throws", async () => {
    store.rows("landing_settings").splice(0);
    expect(await repoAs(null).landingSettings()).toEqual({ featuredCategory: "exam" });
  });

  it("sets through the RPC as a platform admin, and refuses anyone else", async () => {
    expect(await repoAs(ADMIN).setLandingFeaturedCategory("vocational", "skilling push")).toEqual({ featuredCategory: "vocational" });
    expect(await repoAs(null).landingSettings()).toEqual({ featuredCategory: "vocational" });
    await expect(repoAs(LEARNER).setLandingFeaturedCategory("tech", "not mine to change")).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
