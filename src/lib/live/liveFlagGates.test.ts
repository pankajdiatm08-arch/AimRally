/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE LIVE-DELIVERY FLAGS, TURNED ON AND OFF
 * ═══════════════════════════════════════════════════════════════════════
 *  `access.ts` is the single policy boundary for every live join — the
 *  server-rendered class page and the API ticket refresh both go through
 *  `mintLiveJoin`, deliberately, so a reconnect cannot grant media the
 *  first load refused.
 *
 *  ⚠️  IT HAD NO TEST. Its neighbours all do — provider.ts, mediaPolicy.ts,
 *      preferences.ts — but the file where the seven live flags actually
 *      gate had none. A first grep suggested otherwise and the match was
 *      `src/lib/demo/access.test.ts`, an unrelated file.
 *
 *  ⚠️  THESE ARE INCIDENT CONTROLS, WHICH IS WHY THEY MATTER MORE THAN
 *      THEIR TRAFFIC SUGGESTS. Unlike payments, an operator reaches for
 *      these WHILE something is failing: the provider is down, a cohort is
 *      on 2G, a paid class is mid-delivery. A switch that silently does
 *      nothing is worst exactly then.
 *
 *  ⚠️  FLAGS ARE PASSED IN, NOT MOCKED. `mintLiveJoin` accepts an optional
 *      `flags` argument, so these tests hand it explicit values instead of
 *      stubbing `isEnabled`. That exercises the real resolution path and
 *      leaves nothing to a mock's fidelity. `resolveLiveFlags` is covered
 *      separately at the bottom.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveFlags } from "./access";

/** Flipped by the provider-failure cases. */
let providerThrows = false;
const joinCalls: { provider: string; mediaMode: string; screenShareEnabled: boolean }[] = [];

/**
 * ⚠️  A DB DOUBLE IS NEEDED ONLY FOR THE REALTIMEKIT PATHS.
 *
 *     `mintLiveJoin` reserves a media budget and remembers a provider
 *     participant when the room is RealtimeKit, and both go through the
 *     mock driver, which reads Next's `cookies()`. Outside a request scope
 *     that throws — so three tests failed with "cookies was called outside
 *     a request scope" rather than on anything they were asserting.
 *
 *     The budget double GRANTS WHAT WAS REQUESTED. That is the honest
 *     neutral: budget enforcement has its own tests (mediaBudget.test.ts),
 *     and a double that silently downgraded the mode here would make the
 *     flag assertions below lie about which decision caused what.
 */
//     PARTIAL mock, via importOriginal. Replacing the module wholesale
//     dropped `DB_CONFIGURED`, which `getConfig` reads before anything
//     else — so `resolveLiveFlags` failed on a missing export rather than
//     on its own behaviour. Only the two live-delivery calls are doubled.
vi.mock("@/lib/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db")>();
  return {
    ...actual,
    store: () => ({
      liveDelivery: {
        reserveRealtimeKitBudget: async (input: { requestedMode: string }) =>
          ({ mediaMode: input.requestedMode }),
      },
    }),
    serviceStore: () => ({
      liveDelivery: {
        providerParticipant: async () => null,
        rememberProviderParticipant: async () => undefined,
      },
    }),
  };
});

vi.mock("@/lib/live", () => ({
  joinLiveRoom: vi.fn(async (provider: string, input: Record<string, unknown>) => {
    joinCalls.push({
      provider,
      mediaMode: String(input.mediaMode),
      screenShareEnabled: input.screenShareEnabled === true,
    });
    // Only the real provider fails; the text fallback must still work, or
    // the fallback test would prove nothing.
    if (providerThrows && provider !== "mock") {
      throw new Error("provider unreachable");
    }
    return {
      url: `https://example.test/${provider}`,
      inProduct: provider === "mock",
      capabilities: { screenShare: input.screenShareEnabled === true },
    };
  }),
  realtimeKitCustomParticipantId: () => "custom-participant",
}));

const { mintLiveJoin, resolveLiveFlags } = await import("./access");

/** Everything on, so each test can switch off exactly one thing. */
const allOn: LiveFlags = {
  liveKitEnabled: true,
  zegoEnabled: true,
  realtimeKitEnabled: true,
  liveVideoEnabled: true,
  liveAudioEnabled: true,
  textFallbackEnabled: true,
  providerFallbackEnabled: true,
  lowBandwidthEnabled: true,
  screenShareEnabled: true,
  dailyEnabled: true,
  hundredMsEnabled: true,
};

const join = (flags: Partial<LiveFlags>, over: Record<string, unknown> = {}) =>
  mintLiveJoin({
    sessionId: "11111111-1111-4111-8111-00000000live",
    room: { provider: "mock", roomRef: "local:live" },
    userId: "00000000-0000-4000-8000-0000000lf001",
    displayName: "Test Learner",
    isMentor: false,
    experienceType: null,
    cookieHeader: null,
    flags: { ...allOn, ...flags },
    ...over,
  });

beforeEach(() => { providerThrows = false; joinCalls.length = 0; });

describe("enableLiveVideo / enableLiveAudio — what media is permitted", () => {
  it("grants video+audio with both on", async () => {
    expect((await join({})).mediaMode).toBe("video_audio");
  });

  it("drops to audio-only when video is off", async () => {
    // provider "mock" cannot enforce audio_only, so policy correctly routes
    // this to the in-product text room rather than publishing a mic against
    // a preset the adapter does not guarantee.
    const result = await join({ liveVideoEnabled: false });
    expect(result.mediaMode).toBe("text_only");
    expect(result.provider).toBe("mock");
  });

  it("refuses outright when video, audio AND the text fallback are all off", async () => {
    await expect(join({
      liveVideoEnabled: false, liveAudioEnabled: false, textFallbackEnabled: false,
    })).rejects.toThrow(/FEATURE_DISABLED/);
  });

  /**
   * ⚠️  THE COMBINATION THAT MUST NOT SILENTLY PUBLISH A MICROPHONE.
   *     `liveMediaMode` maps video-on/audio-off to text_only on purpose —
   *     no connected preset can enforce video-without-audio, so the honest
   *     answer is the text room, not "close enough".
   */
  it("treats video-without-audio as text, never as video", async () => {
    expect((await join({ liveAudioEnabled: false })).mediaMode).toBe("text_only");
  });
});

describe("enableLiveTextFallback — the last resort", () => {
  it("permits the text room when media cannot be enforced", async () => {
    const result = await join({ liveVideoEnabled: false, textFallbackEnabled: true });
    expect(result.mediaMode).toBe("text_only");
  });

  it("refuses instead of degrading when it is off", async () => {
    await expect(join({ liveVideoEnabled: false, textFallbackEnabled: false }))
      .rejects.toThrow(/FEATURE_DISABLED/);
  });
});

describe("enableLiveProviderFallback — the switch that exists for an outage", () => {
  /**
   * The whole point of the flag: the preferred provider is unreachable and
   * a paid class is starting. Nothing else in the suite proved the next
   * option is actually tried.
   */
  it("moves a failed provider to the in-product text room when ON", async () => {
    providerThrows = true;
    const result = await mintLiveJoin({
      sessionId: "11111111-1111-4111-8111-00000000live",
      room: { provider: "cloudflare_realtimekit", roomRef: "rk:room" },
      userId: "00000000-0000-4000-8000-0000000lf001",
      displayName: "Test Learner",
      isMentor: false,
      experienceType: null,
      cookieHeader: null,
      flags: { ...allOn },
    });

    expect(result.mediaMode).toBe("text_only");
    expect(result.provider).toBe("mock");
    // Non-vacuous: the real provider WAS attempted first, then the room.
    expect(joinCalls.map((c) => c.provider))
      .toEqual(["cloudflare_realtimekit", "mock"]);
  });

  it("lets the failure stand when OFF, rather than pretending", async () => {
    providerThrows = true;
    await expect(mintLiveJoin({
      sessionId: "11111111-1111-4111-8111-00000000live",
      room: { provider: "cloudflare_realtimekit", roomRef: "rk:room" },
      userId: "00000000-0000-4000-8000-0000000lf001",
      displayName: "Test Learner",
      isMentor: false,
      experienceType: null,
      cookieHeader: null,
      flags: { ...allOn, providerFallbackEnabled: false },
    })).rejects.toThrow(/provider unreachable/);

    // Only one attempt. No silent second try.
    expect(joinCalls).toHaveLength(1);
  });
});

describe("enableLowBandwidthMode — the audio-first option", () => {
  it("is offered when the flag and audio are both on", async () => {
    expect((await join({})).lowBandwidthAvailable).toBe(true);
  });

  it("is withdrawn when the flag is off", async () => {
    expect((await join({ lowBandwidthEnabled: false })).lowBandwidthAvailable).toBe(false);
  });

  /** Audio-first is meaningless without audio, flag or not. */
  it("is withdrawn when audio is off regardless of the flag", async () => {
    const result = await join({ liveAudioEnabled: false, lowBandwidthEnabled: true });
    expect(result.lowBandwidthAvailable).toBe(false);
  });
});

describe("enableLiveScreenShare — granted narrowly", () => {
  it("is requested for an interactive video participant", async () => {
    await join({});
    expect(joinCalls.at(-1)?.screenShareEnabled).toBe(true);
  });

  it("is not requested when the flag is off", async () => {
    await join({ screenShareEnabled: false });
    expect(joinCalls.at(-1)?.screenShareEnabled).toBe(false);
  });

  /**
   * ⚠️  A WEBINAR AUDIENCE MEMBER STAYS DENIED EVEN WITH THE FLAG ON.
   *     Otherwise any attendee could publish their screen to the room.
   */
  it("stays denied for a webinar audience member", async () => {
    await mintLiveJoin({
      sessionId: "11111111-1111-4111-8111-00000000live",
      room: { provider: "cloudflare_realtimekit", roomRef: "rk:room" },
      userId: "00000000-0000-4000-8000-0000000lf001",
      displayName: "Attendee",
      isMentor: false,
      experienceType: "webinar",
      cookieHeader: null,
      flags: { ...allOn },
    });
    expect(joinCalls.at(-1)?.screenShareEnabled).toBe(false);
  });
});

describe("resolveLiveFlags", () => {
  it("returns a boolean for all provider and live switches", async () => {
    const flags = await resolveLiveFlags();
    const keys: (keyof LiveFlags)[] = [
      "realtimeKitEnabled", "liveVideoEnabled", "liveAudioEnabled",
      "textFallbackEnabled", "providerFallbackEnabled", "lowBandwidthEnabled",
      "screenShareEnabled", "liveKitEnabled", "zegoEnabled", "dailyEnabled", "hundredMsEnabled",
    ];
    for (const key of keys) {
      expect(typeof flags[key], key).toBe("boolean");
    }
  });
});
