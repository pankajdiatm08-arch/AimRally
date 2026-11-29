import { describe, expect, it } from "vitest";
import { liveMediaPreferenceFromCookieHeader } from "./preferences";

describe("live media preference", () => {
  it("defaults to automatic media", () => {
    expect(liveMediaPreferenceFromCookieHeader(null)).toBe("auto");
  });

  it("recognises the audio-first preference among other cookies", () => {
    expect(liveMediaPreferenceFromCookieHeader("theme=dark; mp_live_media=audio; x=1")).toBe("audio");
  });

  it("treats unknown or tampered values as automatic", () => {
    expect(liveMediaPreferenceFromCookieHeader("mp_live_media=video-admin")).toBe("auto");
  });
});
