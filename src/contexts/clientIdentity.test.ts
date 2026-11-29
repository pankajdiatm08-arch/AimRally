import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Profile } from "@/lib/db/types";
import { toClientUser } from "./clientIdentity";

/**
 * The value the root layout serialises into EVERY HTML page. On 6 Oct 2026
 * it carried the signed-in person's own phone and email, and a 404 page an
 * API call fell through to was how it was noticed.
 */
const profile: Profile = {
  id: "00000000-0000-0000-0000-000000000002",
  username: "anita",
  fullName: "Anita Qualifier",
  email: "mentor@mock.local",
  phone: "+919000000002",
  phoneVerified: true,
  preferredLanguage: "en",
  timezone: "Asia/Kolkata",
  activeRole: "mentor",
  isInternal: false,
};

describe("toClientUser", () => {
  it("carries no phone, no email and no username, however the source is shaped", () => {
    const u = toClientUser(profile.id, profile);
    const text = JSON.stringify(u);
    expect(text).not.toContain("9000000002");
    expect(text).not.toContain("mentor@mock.local");
    expect(Object.keys(u)).not.toEqual(expect.arrayContaining(["phone"]));
    expect(Object.keys(u).sort()).toEqual(["fullName", "id", "isInternal", "phoneVerified", "preferredLanguage", "timezone"]);
  });

  it("is an allowlist: a column added to Profile later does not start shipping", () => {
    const wider = { ...profile, panLast4: "1234", bankRef: "acc_secret" } as Profile;
    expect(JSON.stringify(toClientUser(profile.id, wider))).not.toMatch(/1234|acc_secret/);
  });

  it("keeps what the client components do read", () => {
    expect(toClientUser(profile.id, profile)).toMatchObject({ id: profile.id, fullName: "Anita Qualifier", timezone: "Asia/Kolkata" });
  });

  it("is what the root layout hands to IdentityProvider (not a hand-built object)", () => {
    const layout = readFileSync(join(process.cwd(), "src", "app", "layout.tsx"), "utf8");
    expect(layout).toMatch(/user:\s*identity && profile \? toClientUser\(identity\.userId, profile\) : null/);
    expect(layout).not.toMatch(/phone:\s*profile\.phone|email:\s*profile\.email/);
  });
});
