import { describe, expect, it } from "vitest";
import { canUseStoredMediaProvider, liveMediaMode } from "./mediaPolicy";

describe("live media policy", () => {
  it("honours low-bandwidth audio-first only when audio is enabled", () => {
    expect(liveMediaMode({ videoEnabled: true, audioEnabled: true, textFallbackEnabled: true, lowBandwidthEnabled: true, preference: "audio" })).toBe("audio_only");
  });

  it("fails closed to text when both media channels are disabled", () => {
    expect(liveMediaMode({ videoEnabled: false, audioEnabled: false, textFallbackEnabled: true, lowBandwidthEnabled: true, preference: "auto" })).toBe("text_only");
  });

  it("does not pretend current providers can enforce video without audio", () => {
    expect(liveMediaMode({ videoEnabled: true, audioEnabled: false, textFallbackEnabled: true, lowBandwidthEnabled: false, preference: "auto" })).toBe("text_only");
  });

  it("requires RealtimeKit for receive-only webinar guests", () => {
    expect(canUseStoredMediaProvider("daily", "video_audio", true)).toBe(false);
    expect(canUseStoredMediaProvider("cloudflare_realtimekit", "video_audio", true)).toBe(true);
  });
});
