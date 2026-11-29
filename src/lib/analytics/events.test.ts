import { describe, expect, it } from "vitest";
import { findPii, sanitise } from "./events";

/**
 * S4.11: "no emitted event contains a phone number, email address or
 * document path, and user identifiers are opaque."
 *
 * An analytics pipeline is the easiest place for personal data to leak into
 * a third party, because nobody reviews it again after the first week.
 * These tests are the review.
 */
describe("analytics payloads carry no personal data", () => {
  it("accepts the funnel's own identifiers", () => {
    expect(
      findPii({
        campaignId: "11111111-1111-4111-8111-111111111111",
        sessionId: "22222222-2222-4222-8222-222222222222",
        actorId: "33333333-3333-4333-8333-333333333333",
        inviteDepth: 2,
        learnerCount: 7,
        free: true,
      })
    ).toEqual([]);
  });

  it("rejects a key whose NAME suggests personal data", () => {
    for (const key of ["email", "phone", "fullName", "storagePath", "otpCode", "panNumber"]) {
      const found = findPii({ [key]: "anything" });
      expect(found.length, key).toBeGreaterThan(0);
    }
  });

  it("rejects an email address hiding in an allowed key", () => {
    const found = findPii({ verticalKey: "ravi@example.com" });
    expect(found).toHaveLength(1);
    expect(found[0]?.why).toContain("email");
  });

  it("rejects a phone number hiding in an allowed key", () => {
    const found = findPii({ verticalKey: "+91 98765 43210" });
    expect(found).toHaveLength(1);
    expect(found[0]?.why).toContain("phone");
  });

  it("does NOT mistake a UUID for a phone number", () => {
    // Regression: a UUID is digits and hyphens, so the phone pattern matched
    // one — which stripped every campaignId and sessionId and silently
    // destroyed the funnel these events exist to measure.
    for (const id of [
      "11111111-1111-4111-8111-111111111111",
      "a6890169-b9f2-4659-96d7-bfee3c31e9e4",
      "00000000-0000-0000-0000-000000000001",
    ]) {
      expect(findPii({ campaignId: id, sessionId: id, actorId: id }), id).toEqual([]);
    }
  });

  it("rejects anything not on the allowlist, even if it looks harmless", () => {
    // Allowlist rather than blocklist: the failure mode of a blocklist is a
    // field nobody thought of, and that is exactly how PII escapes.
    const found = findPii({ notes: "learner seemed nervous" });
    expect(found).toHaveLength(1);
    expect(found[0]?.why).toContain("allowlist");
  });

  it("strips the offending keys and keeps the rest", () => {
    const safe = sanitise({
      campaignId: "abc",
      email: "ravi@example.com",
      learnerCount: 7,
    });
    expect(safe).toEqual({ campaignId: "abc", learnerCount: 7 });
    expect(safe.email).toBeUndefined();
  });

  it("passes a clean payload through untouched", () => {
    const props = { sessionId: "s1", stars: 5 };
    expect(sanitise(props)).toBe(props);
  });
});
