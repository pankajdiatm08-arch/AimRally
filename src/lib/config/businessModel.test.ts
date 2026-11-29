import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 284 — `getBusinessModel()`: `enableSellerModel` read PLATFORM-WIDE, failing
 * closed to marketplace. The pure rule is `businessModelFrom`; the reader is
 * driven here over a stubbed service store so the failure path is real.
 */
const db = vi.hoisted(() => ({
  configured: true,
  listFlags: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  get DB_CONFIGURED() { return db.configured; },
  store: () => { throw new Error("per-viewer store must not be used for the business model"); },
  serviceStore: () => ({ config: { listFlags: db.listFlags } }),
}));
vi.mock("@/lib/auth/guards", () => ({ getIdentity: async () => null }));

import { businessModelFrom, getBusinessModel, invalidateConfigCache } from "./flags";

const flag = (rollout: string, enabled = rollout === "all", parentKey: string | null = null) =>
  ({ key: "enableSellerModel", enabled, rollout, parentKey });

describe("284 — businessModelFrom (pure)", () => {
  it("missing, none and listed are marketplace; all is seller", () => {
    expect(businessModelFrom([])).toBe("marketplace");
    expect(businessModelFrom([flag("none")])).toBe("marketplace");
    // `listed` names people; a platform fact has nobody to resolve for.
    expect(businessModelFrom([flag("listed", false)])).toBe("marketplace");
    expect(businessModelFrom([flag("all")])).toBe("seller");
  });

  it("an inconsistent row (all but not enabled) and an ancestor that is off read marketplace", () => {
    expect(businessModelFrom([flag("all", false)])).toBe("marketplace");
    expect(businessModelFrom([flag("all", true, "enableParent"), { key: "enableParent", enabled: false, rollout: "none", parentKey: null }]))
      .toBe("marketplace");
    expect(businessModelFrom([flag("all", true, "enableParent"), { key: "enableParent", enabled: true, rollout: "all", parentKey: null }]))
      .toBe("seller");
  });
});

describe("284 — getBusinessModel (reader)", () => {
  beforeEach(() => {
    db.configured = true;
    db.listFlags.mockReset();
    invalidateConfigCache();
  });

  it("reads seller when the flag is on for everybody", async () => {
    db.listFlags.mockResolvedValue([flag("all")]);
    expect(await getBusinessModel()).toBe("seller");
  });

  it("fails closed to marketplace when the read throws", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    db.listFlags.mockRejectedValue(new Error("no service key"));
    expect(await getBusinessModel()).toBe("marketplace");
    quiet.mockRestore();
  });

  it("is marketplace with no database configured, without asking", async () => {
    db.configured = false;
    expect(await getBusinessModel()).toBe("marketplace");
    expect(db.listFlags).not.toHaveBeenCalled();
  });

  it("caches for 5s and invalidateConfigCache clears it", async () => {
    db.listFlags.mockResolvedValue([flag("none")]);
    expect(await getBusinessModel()).toBe("marketplace");
    db.listFlags.mockResolvedValue([flag("all")]);
    expect(await getBusinessModel()).toBe("marketplace");
    invalidateConfigCache();
    expect(await getBusinessModel()).toBe("seller");
  });
});
