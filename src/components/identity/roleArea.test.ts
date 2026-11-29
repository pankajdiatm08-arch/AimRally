/**
 * The header chip read "Learner" on partner-only screens.
 *
 * `/mentor/demand` and `/mentor/verify` both render correctly for a
 * dual-role person — `requireRole(["mentor"])` validates against
 * `role_memberships`, not the `active_role` cookie, exactly as guards.ts
 * intends — but the chip reported the cookie, which is a UI-mode preference
 * and says nothing about the page you are on. "What people want", a
 * partner's to-do list, above a badge claiming they were a learner.
 *
 * ⚠️  THE WHOLE RISK IS IN THE PREFIX. `/mentors/<id>` is a PUBLIC partner
 *     profile that learners read while shopping, and `startsWith("/mentor")`
 *     matches it — labelling that page "Partner" would be the same lie in
 *     the other direction. Hence segment matching, and hence this file.
 */
import { describe, expect, it } from "vitest";
import { areaRoleFor } from "./RoleSwitcher";

describe("areaRoleFor — which role's area a path belongs to", () => {
  it("claims the partner area", () => {
    expect(areaRoleFor("/mentor")).toBe("mentor");
    expect(areaRoleFor("/mentor/demand")).toBe("mentor");
    expect(areaRoleFor("/mentor/verify")).toBe("mentor");
    expect(areaRoleFor("/mentor/sessions/new")).toBe("mentor");
  });

  it("claims a class's manage view, but not the class page or its learner screens", () => {
    expect(areaRoleFor("/sessions/abc/manage")).toBe("mentor");
    for (const p of ["/sessions/abc", "/sessions/abc/live", "/sessions/abc/checkout", "/sessions/abc/seats", "/sessions/manage"]) {
      expect(areaRoleFor(p)).toBeNull();
    }
  });

  it("claims the admin area", () => {
    expect(areaRoleFor("/admin")).toBe("admin");
    expect(areaRoleFor("/admin/verifications")).toBe("admin");
  });

  /*
   * ⚠️  THE ONE THAT MATTERS. A learner browsing a partner's public profile
   *     is a learner. If this ever returns "mentor", every shopper gets a
   *     Partner badge while reading a profile.
   */
  it("does NOT claim the public partner profile, which is a shopping surface", () => {
    expect(areaRoleFor("/mentors")).toBeNull();
    expect(areaRoleFor("/mentors/00000000-0000-0000-0000-000000000002")).toBeNull();
  });

  it("does not claim look-alike first segments", () => {
    expect(areaRoleFor("/mentorship")).toBeNull();
    expect(areaRoleFor("/administration")).toBeNull();
    expect(areaRoleFor("/join/mentor")).toBeNull();
    expect(areaRoleFor("/notes/mentor-tips")).toBeNull();
  });

  it("leaves the shared product unclaimed, so the active mode shows", () => {
    for (const p of ["/", "/discover", "/search", "/sessions/abc", "/campaigns/abc", "/settings"]) {
      expect(areaRoleFor(p)).toBeNull();
    }
  });

  it("tolerates a null pathname and stray slashes", () => {
    expect(areaRoleFor(null)).toBeNull();
    expect(areaRoleFor("")).toBeNull();
    expect(areaRoleFor("//mentor//demand")).toBe("mentor");
  });
});
