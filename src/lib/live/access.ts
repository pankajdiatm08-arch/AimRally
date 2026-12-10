import { isEnabled } from "@/lib/config/flags";
import { serviceStore, store } from "@/lib/db";
import { joinLiveRoom, realtimeKitCustomParticipantId, type JoinTicket } from "@/lib/live";
import { canUseStoredMediaProvider, liveMediaMode } from "@/lib/live/mediaPolicy";
import { liveMediaPreferenceFromCookieHeader } from "@/lib/live/preferences";

export type LiveFlags = {
  liveKitEnabled: boolean;
  zegoEnabled: boolean;
  realtimeKitEnabled: boolean;
  liveVideoEnabled: boolean;
  liveAudioEnabled: boolean;
  textFallbackEnabled: boolean;
  providerFallbackEnabled: boolean;
  lowBandwidthEnabled: boolean;
  screenShareEnabled: boolean;
  dailyEnabled: boolean;
  hundredMsEnabled: boolean;
};

export async function resolveLiveFlags(): Promise<LiveFlags> {
  const [
    liveKitEnabled,
    zegoEnabled,
    realtimeKitEnabled,
    liveVideoEnabled,
    liveAudioEnabled,
    textFallbackEnabled,
    providerFallbackEnabled,
    lowBandwidthEnabled,
    screenShareEnabled,
    dailyEnabled,
    hundredMsEnabled,
  ] = await Promise.all([
    isEnabled("enableLiveKitVideo"),
    isEnabled("enableZegoLiveVideo"),
    isEnabled("enableCloudflareRealtimeKit"),
    isEnabled("enableLiveVideo"),
    isEnabled("enableLiveAudio"),
    isEnabled("enableLiveTextFallback"),
    isEnabled("enableLiveProviderFallback"),
    isEnabled("enableLowBandwidthMode"),
    isEnabled("enableLiveScreenShare"),
    isEnabled("enableDailyLiveVideo"),
    isEnabled("enable100msLiveVideo"),
  ]);
  return {
    liveKitEnabled,
    zegoEnabled,
    realtimeKitEnabled,
    liveVideoEnabled,
    liveAudioEnabled,
    textFallbackEnabled,
    providerFallbackEnabled,
    lowBandwidthEnabled,
    screenShareEnabled,
    dailyEnabled,
    hundredMsEnabled,
  };
}

export type LiveJoinResult = {
  ticket: JoinTicket;
  provider: string;
  mediaMode: "video_audio" | "audio_only" | "text_only";
  receiveOnly: boolean;
  lowBandwidthAvailable: boolean;
  lowBandwidthSelected: boolean;
  /** True only when the issued provider ticket grants screen publishing. */
  screenShareAvailable: boolean;
};

/**
 * Single policy boundary for server-rendered live pages and API ticket
 * refreshes. Keeping both paths here prevents reconnect from granting media
 * that the first page load correctly refused (or vice versa).
 */
export async function mintLiveJoin(input: {
  sessionId: string;
  room: { provider: string; roomRef: string };
  userId: string;
  displayName: string;
  isMentor: boolean;
  experienceType: string | null | undefined;
  scheduledEndAt?: string;
  cookieHeader?: string | null;
  flags?: LiveFlags;
}): Promise<LiveJoinResult> {
  const flags = input.flags ?? await resolveLiveFlags();
  if (input.scheduledEndAt && Date.parse(input.scheduledEndAt) <= Date.now()) {
    throw new Error("SESSION_CLOSED");
  }
  const preference = liveMediaPreferenceFromCookieHeader(input.cookieHeader);
  let mediaMode = liveMediaMode({
    videoEnabled: flags.liveVideoEnabled,
    audioEnabled: flags.liveAudioEnabled,
    textFallbackEnabled: flags.textFallbackEnabled,
    lowBandwidthEnabled: flags.lowBandwidthEnabled,
    preference,
  });
  const receiveOnly = input.experienceType === "webinar" && !input.isMentor;

  if (mediaMode === "text_only" && !flags.textFallbackEnabled) {
    throw new Error("FEATURE_DISABLED: no permitted live-delivery channel is enabled");
  }

  const role = input.isMentor ? "host" as const : "guest" as const;
  const baseInput = {
    sessionId: input.sessionId,
    userId: input.userId,
    displayName: input.displayName,
    role,
  };

  const textTicket = async (): Promise<JoinTicket> => joinLiveRoom("mock", {
    ...baseInput,
    roomRef: `local:${input.sessionId}`,
    mediaMode: "text_only",
    audienceMode: receiveOnly ? "receive_only" : "interactive",
    screenShareEnabled: false,
    expiresAt: input.scheduledEndAt,
  });

  // RealtimeKit is the only connected adapter that can currently enforce
  // audio-only and webinar receive-only presets. Never ask another provider
  // to do something its adapter cannot guarantee.
  if (!canUseStoredMediaProvider(input.room.provider, mediaMode, receiveOnly)) {
    if (!flags.textFallbackEnabled) {
      throw new Error("FEATURE_DISABLED: stored live provider cannot enforce the requested media policy");
    }
    return {
      ticket: await textTicket(),
      provider: "mock",
      mediaMode: "text_only",
      receiveOnly,
      lowBandwidthAvailable: flags.lowBandwidthEnabled && flags.liveAudioEnabled,
      lowBandwidthSelected: preference === "audio",
      screenShareAvailable: false,
    };
  }

  const providerEnabled = input.room.provider !== "cloudflare_realtimekit" || flags.realtimeKitEnabled;
  if (!providerEnabled) {
    if (!flags.textFallbackEnabled) throw new Error("FEATURE_DISABLED: live classroom is disabled");
    mediaMode = "text_only";
  }

  const userData = store();
  if (input.room.provider === "cloudflare_realtimekit" && mediaMode !== "text_only") {
    const budget = await userData.liveDelivery.reserveRealtimeKitBudget({
      sessionId: input.sessionId,
      requestedMode: mediaMode,
      allowAudioFallback: flags.liveAudioEnabled,
    });
    mediaMode = budget.mediaMode;
  }

  const providerData = serviceStore();
  const existing = input.room.provider === "cloudflare_realtimekit"
    ? await providerData.liveDelivery.providerParticipant(input.sessionId, input.room.provider, input.userId)
    : null;

  // Only an interactive video participant may ever receive screen-publish
  // permission. Webinar audience members and audio/text modes stay denied
  // even if their user-level flag is on.
  const screenShareRequested = flags.screenShareEnabled
    && !receiveOnly
    && mediaMode === "video_audio";

  let ticket: JoinTicket;
  let provider = input.room.provider;
  try {
    ticket = await joinLiveRoom(input.room.provider, {
      ...baseInput,
      roomRef: input.room.roomRef,
      existingParticipantId: existing?.participantId ?? null,
      mediaMode,
      audienceMode: receiveOnly ? "receive_only" : "interactive",
      screenShareEnabled: screenShareRequested,
      expiresAt: input.scheduledEndAt,
    });
  } catch (error) {
    if (!flags.providerFallbackEnabled || !flags.textFallbackEnabled) throw error;
    console.warn(`[live] ${input.room.provider} join failed; using private text fallback`, error);
    mediaMode = "text_only";
    provider = "mock";
    ticket = await textTicket();
  }
  if (input.room.provider === "cloudflare_realtimekit" && ticket.providerParticipantId) {
    await providerData.liveDelivery.rememberProviderParticipant({
      sessionId: input.sessionId,
      provider: input.room.provider,
      userId: input.userId,
      participantId: ticket.providerParticipantId,
      customParticipantId: realtimeKitCustomParticipantId({
        sessionId: input.sessionId,
        userId: input.userId,
        role,
      }),
    });
  }

  return {
    ticket,
    provider: ticket.inProduct ? "mock" : provider,
    mediaMode,
    receiveOnly,
    lowBandwidthAvailable: flags.lowBandwidthEnabled && flags.liveAudioEnabled,
    lowBandwidthSelected: flags.lowBandwidthEnabled && preference === "audio",
    screenShareAvailable: ticket.capabilities?.screenShare === true,
  };
}
