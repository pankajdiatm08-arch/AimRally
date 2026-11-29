import { describe, expect, it } from "vitest";
import { callRpc } from "@/lib/db/mock/rpc";
import { MockStore } from "@/lib/db/mock/store";
import { categoryTakesAdvisory, partnerTakesAdvisory } from "./applicability";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  ADVISORY IS OFFERED ONLY WHERE IT APPLIES
 * ═══════════════════════════════════════════════════════════════════════
 *  The bug these lock down: the advisory invitation appeared on EVERY
 *  verified partner's profile, and the server accepted the resulting
 *  request, because it checked that the partner was verified and never at
 *  what. An exam qualifier was being asked about employer onboarding.
 */

const VERTICALS = [
  { key: "bpsc", category: "exam" as const },
  { key: "cuet", category: "exam" as const },
  { key: "sdet", category: "tech" as const },
  { key: "research", category: "research" as const },
  { key: "gym", category: "wellness" as const },
];

describe("which fields take career and workplace advisory", () => {
  it("accepts the working-life categories", () => {
    expect(categoryTakesAdvisory("tech")).toBe(true);
    expect(categoryTakesAdvisory("vocational")).toBe(true);
    expect(categoryTakesAdvisory("research")).toBe(true);
  });

  it("refuses exam prep — the case that was wrong in production copy", () => {
    // "Prepare for my first 30 days as a data analyst" is not a question a
    // BPSC Mains qualifier has standing to answer.
    expect(categoryTakesAdvisory("exam")).toBe(false);
  });

  it("refuses wellness", () => {
    expect(categoryTakesAdvisory("wellness")).toBe(false);
  });

  it("fails CLOSED on an unknown or missing category", () => {
    // Offering wrongly costs a learner a dead request; hiding wrongly costs
    // one button. Not symmetric, so absence means no.
    for (const value of [null, undefined, "", "made_up", "TECH"]) {
      expect(categoryTakesAdvisory(value), `${String(value)} should not qualify`).toBe(false);
    }
  });
});

describe("a partner with more than one credential", () => {
  it("qualifies on ANY applicable domain, not just the primary", () => {
    // Somebody who cleared an exam first and qualified in a technology
    // track later can advise on the second. Judging them by their first
    // credential would repeat the same mistake in the other direction.
    expect(partnerTakesAdvisory(["bpsc", "sdet"], VERTICALS)).toBe(true);
  });

  it("does not qualify on exam credentials alone", () => {
    expect(partnerTakesAdvisory(["bpsc", "cuet"], VERTICALS)).toBe(false);
  });

  it("ignores nulls rather than treating them as a match", () => {
    expect(partnerTakesAdvisory([null, undefined], VERTICALS)).toBe(false);
  });

  it("does not qualify on a domain missing from the vertical list", () => {
    expect(partnerTakesAdvisory(["not_a_vertical"], VERTICALS)).toBe(false);
  });
});

describe("the server refuses a request aimed at the wrong partner", () => {
  const LEARNER = "00000000-0000-0000-0000-0000000000c1";
  const EXAM_PARTNER = "00000000-0000-0000-0000-0000000000b1";
  const TECH_PARTNER = "00000000-0000-0000-0000-0000000000b2";

  function seeded(): MockStore {
    const store = new MockStore();
    store.rows("profiles").push(
      { id: LEARNER, full_name: "Ravi", email: "r@example.com" },
      { id: EXAM_PARTNER, full_name: "Anita", email: "a@example.com" },
      { id: TECH_PARTNER, full_name: "Dev", email: "d@example.com" },
    );
    store.rows("role_memberships").push(
      { user_id: LEARNER, role: "learner", status: "active" },
      { user_id: EXAM_PARTNER, role: "mentor", status: "active" },
      { user_id: TECH_PARTNER, role: "mentor", status: "active" },
    );
    store.rows("mentor_profiles").push(
      { user_id: EXAM_PARTNER, domain: "bpsc", verified_title: "BPSC 2024 Mains Qualifier" },
      { user_id: TECH_PARTNER, domain: "sdet", verified_title: "SDET Lead" },
    );
    store.rows("mentor_credentials").push(
      { user_id: EXAM_PARTNER, domain: "bpsc", verified_title: "BPSC 2024 Mains Qualifier", revoked_at: null },
      { user_id: TECH_PARTNER, domain: "sdet", verified_title: "SDET Lead", revoked_at: null },
    );
    for (const v of VERTICALS) {
      store.rows("verticals").push({ key: v.key, label: v.key, category: v.category, enabled: true, sort_order: 1 });
    }
    store.rows("feature_flags").push(
      { key: "enableCareerAdvisory", enabled: true, description: "", rollout: "all" }
    );
    return store;
  }

  const request = (partnerId: string) => ({
    p_kind: "onboarding_readiness",
    p_title: "Prepare for my first 30 days as a data analyst",
    p_goal: "I want a plan for my first month so I am useful quickly.",
    p_context_summary: "Joining a mid-sized product company next month.",
    p_preferred_partner_id: partnerId,
    p_language: "en", p_mode: "video", p_visibility: "selected_partner",
    p_duration_minutes: 45, p_budget_max_paise: 150000,
    p_confidentiality_ack: true,
  });

  it("REFUSES an exam qualifier with a code of its own", async () => {
    const store = seeded();
    const r = await callRpc(store, "create_advisory_request", request(EXAM_PARTNER), LEARNER);
    expect(r.error?.message).toContain("ADVISORY_NOT_OFFERED");
    expect(store.rows("advisory_requests")).toHaveLength(0);
  });

  it("ACCEPTS the same request aimed at a technology partner", async () => {
    // Non-vacuous: identical request, different partner. If the gate were
    // refusing everything, this would fail too.
    const store = seeded();
    const r = await callRpc(store, "create_advisory_request", request(TECH_PARTNER), LEARNER);
    expect(r.error).toBeNull();
    expect(store.rows("advisory_requests")).toHaveLength(1);
  });

  it("REFUSES an exam qualifier ACCEPTING a request left open to everyone", async () => {
    /**
     * The other side of the same rule (155). A request with
     * `visibility: verified_partners` names nobody, so the create-time check
     * has nothing to test — and `accept` only asked whether the partner was
     * verified, never at what. An exam coach could pick up an
     * employer-onboarding request and be recorded as its adviser.
     */
    const store = seeded();
    const open = await callRpc(store, "create_advisory_request", {
      ...request(TECH_PARTNER), p_preferred_partner_id: null, p_visibility: "verified_partners",
    }, LEARNER);
    expect(open.error).toBeNull();

    const grabbed = await callRpc(store, "accept_advisory_request", {
      p_request_id: String(open.data),
      p_scheduled_at: new Date(Date.now() + 3 * 86400_000).toISOString(),
      p_price_paise: 100000,
      p_partner_note: "I can take this",
    }, EXAM_PARTNER);
    expect(grabbed.error?.message).toContain("ADVISORY_NOT_OFFERED");
  });

  it("still lets an eligible partner accept the same open request", async () => {
    // Non-vacuous: identical request, different partner.
    const store = seeded();
    const open = await callRpc(store, "create_advisory_request", {
      ...request(TECH_PARTNER), p_preferred_partner_id: null, p_visibility: "verified_partners",
    }, LEARNER);

    const taken = await callRpc(store, "accept_advisory_request", {
      p_request_id: String(open.data),
      p_scheduled_at: new Date(Date.now() + 3 * 86400_000).toISOString(),
      p_price_paise: 100000,
      p_partner_note: "Happy to help with the first month",
    }, TECH_PARTNER);
    expect(taken.error).toBeNull();
  });

  it("REFUSES a partner whose only applicable credential was revoked", async () => {
    // 145 made revocation per-credential. A withdrawn track must stop
    // qualifying somebody for the work it used to justify.
    const store = seeded();
    for (const c of store.rows("mentor_credentials")) {
      if (c.user_id === TECH_PARTNER) c.revoked_at = new Date().toISOString();
    }
    for (const m of store.rows("mentor_profiles")) {
      if (m.user_id === TECH_PARTNER) m.domain = null;
    }
    const r = await callRpc(store, "create_advisory_request", request(TECH_PARTNER), LEARNER);
    expect(r.error?.message).toContain("ADVISORY_NOT_OFFERED");
  });
});
