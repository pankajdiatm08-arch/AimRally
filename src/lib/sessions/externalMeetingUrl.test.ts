import { describe, expect, it } from "vitest";
import { parseExternalMeetingJoinUrl } from "./externalMeetingUrl";

describe("manual external meeting invitations", () => {
  it.each([
    ["google_meet", "https://meet.google.com/abc-defg-hij"],
    ["google_meet", "https://meet.google.com/lookup/course-room"],
    ["zoom", "https://us02web.zoom.us/j/123456789?pwd=encoded"],
    ["zoom", "https://zoom.us/w/123456789"],
    ["zoom", "https://zoom.us/my/mentorpool.class"],
  ] as const)("accepts a direct %s invitation: %s", (provider, url) => {
    expect(parseExternalMeetingJoinUrl(provider, url)).toMatchObject({ provider });
  });

  it.each([
    ["google_meet", "https://meet.google.com"],
    ["google_meet", "https://meet.google.com/new"],
    ["google_meet", "https://meet.google.com/landing/"],
    ["zoom", "https://zoom.us"],
    ["zoom", "https://zoom.us/join"],
    ["zoom", "https://zoom.us/start"],
    ["zoom", "https://zoom.us/meeting/schedule"],
    ["zoom", "https://meet.google.com/abc-defg-hij"],
    ["google_meet", "https://meet.google.com@evil.example/abc-defg-hij"],
  ] as const)("refuses a non-join or unsafe %s URL: %s", (provider, url) => {
    expect(parseExternalMeetingJoinUrl(provider, url)).toBeNull();
  });

  it("keeps the Zoom passcode signal advisory instead of rejecting a valid room", () => {
    expect(parseExternalMeetingJoinUrl("zoom", "https://zoom.us/j/123456789?pwd=encoded")?.hasEmbeddedZoomPasscode).toBe(true);
    expect(parseExternalMeetingJoinUrl("zoom", "https://zoom.us/j/123456789")?.hasEmbeddedZoomPasscode).toBe(false);
  });
});
