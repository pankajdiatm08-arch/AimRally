import type { LiveMediaMode } from "@/lib/db";
import type { LiveMediaPreference } from "./preferences";

export type LiveMediaPolicyInput = {
  videoEnabled: boolean;
  audioEnabled: boolean;
  textFallbackEnabled: boolean;
  lowBandwidthEnabled: boolean;
  preference: LiveMediaPreference;
};

/**
 * Reduce capabilities only. A user preference or feature flag can never
 * enable media that an operator disabled.
 *
 * `video without audio` is deliberately not represented yet: none of the
 * connected provider presets can enforce it consistently. Until a real
 * video-only preset exists, that combination falls back to MentorPool text
 * rather than silently publishing microphone audio against policy.
 */
export function liveMediaMode(input: LiveMediaPolicyInput): LiveMediaMode {
  if (!input.videoEnabled && !input.audioEnabled) return "text_only";
  if (!input.videoEnabled && input.audioEnabled) return "audio_only";
  if (input.videoEnabled && !input.audioEnabled) return "text_only";
  if (input.lowBandwidthEnabled && input.preference === "audio") return "audio_only";
  return "video_audio";
}

export function canUseStoredMediaProvider(provider: string, mode: LiveMediaMode, receiveOnly: boolean): boolean {
  // RealtimeKit is currently the only adapter with enforceable audio-only
  // and webinar receive-only presets. Other providers are safe only for the
  // unrestricted interactive mode they already implement.
  if (provider === "cloudflare_realtimekit") return true;
  return mode === "video_audio" && !receiveOnly;
}
