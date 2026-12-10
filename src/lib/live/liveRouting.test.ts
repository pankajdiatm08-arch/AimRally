import { afterEach, describe, expect, it, vi } from "vitest";
import { openLiveRoom } from "./index";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("paid live-provider waterfall", () => {
  it("prefers LiveKit, then uses ZEGOCLOUD when LiveKit capacity is exhausted", async () => {
    vi.stubEnv("LIVE_PROVIDER", "auto");
    vi.stubEnv("NEXT_PUBLIC_ZEGOCLOUD_APP_ID", "12345");
    vi.stubEnv("ZEGO_SERVER_SECRET", "test-zego-secret");
    const reservations: string[] = [];

    const room = await openLiveRoom("11111111-1111-4111-8111-000000000001", "Test class", {
      paidClass: true,
      liveKitEnabled: true,
      zegoEnabled: true,
      reserveCapacity: async (provider) => {
        reservations.push(provider);
        return provider === "zego";
      },
    });

    expect(reservations).toEqual(["livekit", "zego"]);
    expect(room.driver).toBe("zego");
  });

  it("does not try a disabled provider and blocks when every enabled quota is full", async () => {
    vi.stubEnv("LIVE_PROVIDER", "auto");
    const reservations: string[] = [];

    await expect(openLiveRoom("11111111-1111-4111-8111-000000000002", "Test class", {
      paidClass: true,
      liveKitEnabled: true,
      zegoEnabled: false,
      realtimeKitEnabled: true,
      reserveCapacity: async (provider) => {
        reservations.push(provider);
        return false;
      },
    })).rejects.toThrow("LIVE_PROVIDER_CAPACITY_FULL");

    expect(reservations).toEqual(["livekit", "cloudflare_realtimekit"]);
  });

  it("uses the only enabled provider when fallback is off", async () => {
    vi.stubEnv("LIVE_PROVIDER", "auto");
    vi.stubEnv("NEXT_PUBLIC_ZEGOCLOUD_APP_ID", "12345");
    vi.stubEnv("ZEGO_SERVER_SECRET", "test-zego-secret");
    const reservations: string[] = [];

    const room = await openLiveRoom("11111111-1111-4111-8111-000000000003", "Test class", {
      paidClass: true,
      liveKitEnabled: false,
      zegoEnabled: true,
      providerFallbackEnabled: false,
      reserveCapacity: async (provider) => {
        reservations.push(provider);
        return true;
      },
    });

    expect(reservations).toEqual(["zego"]);
    expect(room.driver).toBe("zego");
  });
});
describe("explicitly configured media provider", () => {
  it("uses Jitsi for a free class when auto routing is selected", async () => {
    vi.stubEnv("LIVE_PROVIDER", "auto");
    vi.stubEnv("JITSI_HOST", "meet.jit.si");

    const room = await openLiveRoom("11111111-1111-4111-8111-000000000005", "Free class", {
      paidClass: false,
      liveKitEnabled: true,
      zegoEnabled: true,
    });

    expect(room.driver).toBe("jitsi");
  });

  it("uses Jitsi for a paid class instead of silently degrading to mock", async () => {
    vi.stubEnv("LIVE_PROVIDER", "jitsi");
    vi.stubEnv("JITSI_HOST", "meet.jit.si");
    const reserveCapacity = vi.fn();

    const room = await openLiveRoom("11111111-1111-4111-8111-000000000004", "Paid video class", {
      paidClass: true,
      liveVideoEnabled: true,
      reserveCapacity,
    });

    expect(room.driver).toBe("jitsi");
    expect(room.roomRef).toBe("mp-11111111111141118111");
    expect(reserveCapacity).not.toHaveBeenCalled();
  });
});
