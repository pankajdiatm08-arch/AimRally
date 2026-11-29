import { describe, expect, it } from "vitest";
import { needsProfileSetup, profileGaps, PROFILE_SETUP_PATH } from "./profileSetup";
import type { Profile } from "@/lib/db";

const profile = (over: Partial<Profile> = {}): Profile => ({
  id: "11111111-1111-1111-1111-111111111111",
  username: "ravi",
  fullName: "Ravi Kumar",
  email: "ravi@example.test",
  phone: null,
  timezone: "Asia/Kolkata",
  preferredLanguage: "en",
  isInternal: false,
  activeRole: "learner",
  createdAt: "2026-01-01T00:00:00.000Z",
  ...over,
} as Profile);

describe("needsProfileSetup", () => {
  it("passes a complete profile", () => {
    expect(needsProfileSetup(profile())).toBe(false);
    expect(profileGaps(profile())).toEqual([]);
  });

  it("catches the account handle_new_user creates: a session with no username", () => {
    // This is the whole point. `handle_new_user()` (005) never sets a
    // username, so this is the state every magic-link and OAuth sign-in
    // produced before the callback gate landed.
    expect(needsProfileSetup(profile({ username: null }))).toBe(true);
    expect(profileGaps(profile({ username: null }))).toEqual(["username"]);
  });

  it("treats a whitespace-only username as missing", () => {
    /**
     * The same trap that produced an empty product name in `resolveBrand`:
     * `"   "` is truthy, so a bare `if (profile.username)` reports the account
     * complete while every person-picker still fails to resolve it.
     */
    expect(needsProfileSetup(profile({ username: "   " }))).toBe(true);
    expect(needsProfileSetup(profile({ username: "" }))).toBe(true);
  });

  it("does NOT block on a missing full name", () => {
    // A nameless account is impersonal; a username-less account cannot be
    // invited. Only the second is a blocker, and widening the list would turn
    // a real gate into a nag that gets dismissed.
    expect(needsProfileSetup(profile({ fullName: null }))).toBe(false);
  });

  it("says nothing about an anonymous visitor", () => {
    // `null` means "not signed in", not "incomplete". Returning true here
    // would show every anonymous visitor a banner telling them to finish a
    // profile they do not have.
    expect(needsProfileSetup(null)).toBe(false);
    expect(profileGaps(null)).toEqual([]);
  });

  it("points at a screen that can actually set a username", () => {
    // `/settings/profile` is where `ProfileFocusEditor` edits it. A gate
    // pointing anywhere else is a dead end.
    expect(PROFILE_SETUP_PATH).toBe("/settings/profile");
  });
});
