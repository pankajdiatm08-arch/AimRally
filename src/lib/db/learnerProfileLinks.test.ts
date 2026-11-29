/**
 * 115 — learner profile links gain kaggle/youtube/researchgate kinds, and
 * the SAME shortener/payment/messaging refusal `src/lib/mentors/links.ts`
 * has always applied to mentor links — a real gap found while extending
 * both validators for the same new link types: a learner could previously
 * add a bit.ly or wa.me link with nothing to stop it.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./mock/rpc";
import { MockStore, type Row } from "./mock/store";

const LEARNER = "50000000-0000-4000-8000-000000000001";

let store: MockStore;

function push(table: string, rows: Row[]): void {
  store.rows(table).push(...rows);
}

function save(overrides: Record<string, unknown> = {}) {
  return callRpc(store, "save_learner_profile_link", {
    p_id: null, p_kind: "portfolio", p_label: "My site", p_url: "https://my-portfolio.dev",
    p_public_enabled: false, ...overrides,
  }, LEARNER);
}

beforeEach(() => {
  store = new MockStore();
  push("profiles", [{ id: LEARNER, full_name: "Ravi Learner" }]);
  push("role_memberships", [{ user_id: LEARNER, role: "learner", status: "active" }]);
  push("feature_flags", [
    { key: "enableLearnerProfileLinks", enabled: true, learner_enabled: null, mentor_enabled: false, anonymous_enabled: true },
    { key: "enablePublicLearnerProfiles", enabled: true, learner_enabled: null, mentor_enabled: false, anonymous_enabled: true },
  ]);
});

describe("new link kinds", () => {
  it("accepts kaggle, youtube and researchgate", async () => {
    for (const kind of ["kaggle", "youtube", "researchgate"]) {
      const result = save({ p_kind: kind, p_url: `https://example-${kind}.test/${kind}` });
      expect((await result).error, kind).toBeNull();
    }
  });

  it("rejects a kind outside the known set", async () => {
    const result = await save({ p_kind: "instagram" });
    expect(result.error?.message).toContain("VALIDATION_FAILED");
  });
});

describe("shortener, payment and messaging refusal — the gap found while extending this alongside mentor links", () => {
  it("refuses a shortened URL", async () => {
    const result = await save({ p_url: "https://bit.ly/my-thesis" });
    expect(result.error?.message).toContain("VALIDATION_FAILED");
  });

  it("refuses a known payment host", async () => {
    const result = await save({ p_url: "https://razorpay.com/pay/someone" });
    expect(result.error?.message).toContain("VALIDATION_FAILED");
  });

  it("refuses a known messaging host", async () => {
    const result = await save({ p_url: "https://wa.me/919900000000" });
    expect(result.error?.message).toContain("VALIDATION_FAILED");
  });

  it("refuses payment intent on an unknown domain via its hostname label", async () => {
    const result = await save({ p_url: "https://checkout.example.in/mentor" });
    expect(result.error?.message).toContain("VALIDATION_FAILED");
  });

  it("still accepts a genuinely arbitrary personal site — the fix must not over-block", async () => {
    const result = await save({ p_url: "https://my-portfolio.dev/thesis.pdf" });
    expect(result.error).toBeNull();
  });
});

describe("editing", () => {
  it("resets verification status to pending when the URL changes", async () => {
    const created = await save();
    const id = (created.data as { id: string }).id;
    const row = store.rows("learner_profile_links").find((r) => r.id === id)!;
    row.verification_status = "verified";

    const edited = await save({ p_id: id, p_url: "https://my-portfolio.dev/new-page" });
    expect(edited.error).toBeNull();
    expect(row.verification_status).toBe("pending");
  });
});
