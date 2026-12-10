import { afterEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { signTicket, verifyTicket, TICKET_TTL_SECONDS } from "./provider";
import { joinLiveRoom } from "./index";

const ROOM = "local:11111111-1111-4111-8111-000000000001";
const SESSION = "11111111-1111-4111-8111-000000000001";
const USER = "00000000-0000-0000-0000-000000000001";

const future = () => Date.now() + TICKET_TTL_SECONDS * 1000;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("join tickets", () => {
  it("accepts a ticket it just issued", () => {
    const token = signTicket({ roomRef: ROOM, userId: USER, role: "guest", expiresAt: future() });
    expect(verifyTicket({ token, roomRef: ROOM, userId: USER })).toEqual({
      valid: true,
      role: "guest",
    });
  });

  it("carries the role, so a guest cannot arrive as host", () => {
    const token = signTicket({ roomRef: ROOM, userId: USER, role: "host", expiresAt: future() });
    const verdict = verifyTicket({ token, roomRef: ROOM, userId: USER });
    expect(verdict).toEqual({ valid: true, role: "host" });

    // Rewriting the role in the token invalidates it, because the role is
    // inside the signed payload rather than beside it.
    const tampered = token.replace(".host.", ".guest.");
    expect(verifyTicket({ token: tampered, roomRef: ROOM, userId: USER }).valid).toBe(false);
  });

  it("refuses a ticket issued for somebody else", () => {
    // The failure a plain room URL has: forwarding it works. Here it does
    // not, because the user id is inside the signature.
    const token = signTicket({ roomRef: ROOM, userId: USER, role: "guest", expiresAt: future() });
    const verdict = verifyTicket({
      token,
      roomRef: ROOM,
      userId: "00000000-0000-0000-0000-0000000000ff",
    });
    expect(verdict).toEqual({ valid: false, reason: "bad_signature" });
  });

  it("refuses a ticket for a different room", () => {
    const token = signTicket({ roomRef: ROOM, userId: USER, role: "guest", expiresAt: future() });
    expect(verifyTicket({ token, roomRef: "local:other", userId: USER })).toEqual({
      valid: false,
      reason: "bad_signature",
    });
  });

  it("expires, and says so rather than blaming the signature", () => {
    const token = signTicket({
      roomRef: ROOM, userId: USER, role: "guest",
      expiresAt: Date.now() + 1000,
    });

    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 5000);

    // Reported as expired, not as tampering — the distinction is what tells
    // a support conversation whether to reissue or to investigate.
    expect(verifyTicket({ token, roomRef: ROOM, userId: USER })).toEqual({
      valid: false,
      reason: "expired",
    });
  });

  it("rejects malformed input without throwing", () => {
    for (const token of ["", "nonsense", "a.b", "1.2.3.4", "notanumber.guest.abc"]) {
      const verdict = verifyTicket({ token, roomRef: ROOM, userId: USER });
      expect(verdict.valid, token).toBe(false);
    }
  });
});


describe("provider security facts", () => {
  it("reports the in-product ticket as identity-bound and provider-expiring", async () => {
    const ticket = await joinLiveRoom("mock", {
      sessionId: SESSION, roomRef: ROOM, userId: USER, displayName: "Ravi", role: "guest",
    });
    expect(ticket.security).toEqual({
      identityBound: true,
      providerEnforcedExpiry: true,
      expiresInSeconds: TICKET_TTL_SECONDS,
      bearerLink: false,
    });
  });

  it("does not describe a public Jitsi URL as personal or expiring", async () => {
    vi.stubEnv("JITSI_HOST", "meet.jit.si");
    const ticket = await joinLiveRoom("jitsi", {
      sessionId: SESSION, roomRef: "mp-room", userId: USER, displayName: "Ravi", role: "guest",
    });
    expect(ticket.security).toEqual({
      identityBound: false,
      providerEnforcedExpiry: false,
      expiresInSeconds: null,
      bearerLink: true,
    });
  });

  it("mints a Daily meeting token for the room and scheduled expiry", async () => {
    vi.stubEnv("DAILY_API_KEY", "daily-secret");
    vi.stubEnv("DAILY_DOMAIN", "mentorpool");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(
      JSON.stringify({ token: "daily-token" }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    )));

    const expiresAt = new Date(Date.now() + 65 * 60_000).toISOString();
    const ticket = await joinLiveRoom("daily", {
      sessionId: SESSION,
      roomRef: "mp-room",
      userId: USER,
      displayName: "Ravi",
      role: "guest",
      expiresAt,
    });

    expect(ticket.url).toBe("https://mentorpool.daily.co/mp-room?t=daily-token");
    expect(ticket.security).toMatchObject({
      identityBound: false,
      providerEnforcedExpiry: true,
      bearerLink: true,
    });
  });

  it("mints a LiveKit JWT restricted to the session room and scheduled expiry", async () => {
    vi.stubEnv("LIVEKIT_URL", "wss://example.livekit.cloud");
    vi.stubEnv("LIVEKIT_API_KEY", "test-key");
    vi.stubEnv("LIVEKIT_API_SECRET", "test-secret");
    const expiresAt = new Date(Date.now() + 55 * 60_000).toISOString();
    const ticket = await joinLiveRoom("livekit", {
      sessionId: SESSION,
      roomRef: "mp-room",
      userId: USER,
      displayName: "Ravi",
      role: "guest",
      expiresAt,
      screenShareEnabled: false,
    });
    const jwt = decodeURIComponent(ticket.url.split("#token=")[1]!);
    const claims = JSON.parse(Buffer.from(jwt.split(".")[1]!, "base64url").toString("utf8")) as Record<string, unknown>;
    expect(claims.sub).not.toBe(USER);
    expect(claims.exp).toBe(Math.floor(Date.parse(expiresAt) / 1000));
    expect(claims.video).toMatchObject({ room: "mp-room", roomJoin: true, roomCreate: false });
    expect(claims.video).not.toHaveProperty("canPublish");
    expect(ticket.security).toMatchObject({
      identityBound: false,
      providerEnforcedExpiry: true,
      bearerLink: true,
    });
  });

  it("mints a ZEGOCLOUD Token04 signed on the server and bound to room/person", async () => {
    vi.stubEnv("NEXT_PUBLIC_ZEGOCLOUD_APP_ID", "12345");
    vi.stubEnv("ZEGO_SERVER_SECRET", "test-zego-secret");
    const expiresAt = new Date(Date.now() + 55 * 60_000).toISOString();
    const ticket = await joinLiveRoom("zego", {
      sessionId: SESSION,
      roomRef: "mp-room",
      userId: USER,
      displayName: "Ravi",
      role: "guest",
      expiresAt,
    });
    const kitToken = decodeURIComponent(ticket.url.split("#token=")[1]!);
    const [token04, context] = kitToken.split("#");
    expect(token04).toMatch(/^04/);
    const [encodedPayload, signature] = token04!.slice(2).split(".");
    const payload = Buffer.from(encodedPayload!, "base64").toString("utf8");
    const claims = JSON.parse(payload) as Record<string, unknown>;
    expect(claims).toMatchObject({ app_id: 12345, expire: Math.floor(Date.parse(expiresAt) / 1000) });
    expect(claims.user_id).not.toBe(USER);
    expect(createHmac("sha256", "test-zego-secret").update(payload).digest("hex")).toBe(signature);
    expect(JSON.parse(Buffer.from(context!, "base64").toString("utf8"))).toMatchObject({ roomID: "mp-room", appID: 12345 });
    expect(ticket.security).toMatchObject({ providerEnforcedExpiry: true, bearerLink: true });
  });

  it("mints a 100ms app token bound to room, person, role and scheduled expiry", async () => {
    vi.stubEnv("HUNDRED_MS_ACCESS_KEY", "access");
    vi.stubEnv("HUNDRED_MS_APP_SECRET", "secret");
    const expiresAt = new Date(Date.now() + 65 * 60_000).toISOString();

    const ticket = await joinLiveRoom("hundred_ms", {
      sessionId: SESSION,
      roomRef: "room-123",
      userId: USER,
      displayName: "Ravi",
      role: "guest",
      expiresAt,
    });

    expect(ticket.url).toContain(".100ms.live/meeting/");
    const token = ticket.url.split("/").at(-1)!;
    const payload = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString("utf8")) as Record<string, unknown>;
    expect(payload).toMatchObject({
      access_key: "access",
      room_id: "room-123",
      role: "guest",
      type: "app",
      exp: Math.floor(Date.parse(expiresAt) / 1000),
    });
    expect(payload.user_id).toBeTypeOf("string");
    expect(ticket.security).toEqual({
      identityBound: false,
      providerEnforcedExpiry: true,
      expiresInSeconds: Math.floor(Date.parse(expiresAt) / 1000) - Math.floor(Date.now() / 1000),
      bearerLink: true,
    });
  });

  it("uses explicit screen-share presets for both mentor and learner interactive video", async () => {
    vi.stubEnv("CLOUDFLARE_REALTIMEKIT_ACCOUNT_ID", "acct");
    vi.stubEnv("CLOUDFLARE_REALTIMEKIT_APP_ID", "app");
    vi.stubEnv("CLOUDFLARE_REALTIMEKIT_API_TOKEN", "token");
    vi.stubEnv("CLOUDFLARE_REALTIMEKIT_PARTICIPANT_SECRET", "participant-secret-at-least-32-chars");
    vi.stubEnv("CLOUDFLARE_REALTIMEKIT_HOST_PRESET", "host-no-share");
    vi.stubEnv("CLOUDFLARE_REALTIMEKIT_GUEST_PRESET", "guest-no-share");
    vi.stubEnv("CLOUDFLARE_REALTIMEKIT_SCREENSHARE_HOST_PRESET", "host-share");
    vi.stubEnv("CLOUDFLARE_REALTIMEKIT_SCREENSHARE_GUEST_PRESET", "guest-share");

    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      return new Response(JSON.stringify({ success: true, result: { data: { id: `p-${bodies.length}`, token: `t-${bodies.length}` } } }), {
        status: 200, headers: { "Content-Type": "application/json" },
      });
    }));

    const host = await joinLiveRoom("cloudflare_realtimekit", {
      sessionId: SESSION, roomRef: "meeting", userId: USER, displayName: "Mentor", role: "host",
      mediaMode: "video_audio", audienceMode: "interactive", screenShareEnabled: true,
    });
    const learner = await joinLiveRoom("cloudflare_realtimekit", {
      sessionId: SESSION, roomRef: "meeting", userId: "00000000-0000-0000-0000-000000000002", displayName: "Learner", role: "guest",
      mediaMode: "video_audio", audienceMode: "interactive", screenShareEnabled: true,
    });

    expect(bodies[0]?.preset_name).toBe("host-share");
    expect(bodies[1]?.preset_name).toBe("guest-share");
    expect(host.capabilities?.screenShare).toBe(true);
    expect(learner.capabilities?.screenShare).toBe(true);
  });

  it("never grants webinar audience screen sharing even when requested", async () => {
    vi.stubEnv("CLOUDFLARE_REALTIMEKIT_ACCOUNT_ID", "acct");
    vi.stubEnv("CLOUDFLARE_REALTIMEKIT_APP_ID", "app");
    vi.stubEnv("CLOUDFLARE_REALTIMEKIT_API_TOKEN", "token");
    vi.stubEnv("CLOUDFLARE_REALTIMEKIT_PARTICIPANT_SECRET", "participant-secret-at-least-32-chars");
    vi.stubEnv("CLOUDFLARE_REALTIMEKIT_HOST_PRESET", "host-no-share");
    vi.stubEnv("CLOUDFLARE_REALTIMEKIT_GUEST_PRESET", "guest-no-share");
    vi.stubEnv("CLOUDFLARE_REALTIMEKIT_SCREENSHARE_GUEST_PRESET", "guest-share");
    vi.stubEnv("CLOUDFLARE_REALTIMEKIT_WEBINAR_GUEST_PRESET", "webinar-receive-only");

    let body: Record<string, unknown> = {};
    vi.stubGlobal("fetch", vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return new Response(JSON.stringify({ success: true, result: { data: { id: "p-webinar", token: "t-webinar" } } }), {
        status: 200, headers: { "Content-Type": "application/json" },
      });
    }));

    const ticket = await joinLiveRoom("cloudflare_realtimekit", {
      sessionId: SESSION, roomRef: "meeting", userId: USER, displayName: "Learner", role: "guest",
      mediaMode: "video_audio", audienceMode: "receive_only", screenShareEnabled: true,
    });
    expect(body.preset_name).toBe("webinar-receive-only");
    expect(ticket.capabilities?.screenShare).toBe(false);
  });

  it("fails screen sharing closed when optional share presets are absent", async () => {
    vi.stubEnv("CLOUDFLARE_REALTIMEKIT_ACCOUNT_ID", "acct");
    vi.stubEnv("CLOUDFLARE_REALTIMEKIT_APP_ID", "app");
    vi.stubEnv("CLOUDFLARE_REALTIMEKIT_API_TOKEN", "token");
    vi.stubEnv("CLOUDFLARE_REALTIMEKIT_PARTICIPANT_SECRET", "participant-secret-at-least-32-chars");
    vi.stubEnv("CLOUDFLARE_REALTIMEKIT_HOST_PRESET", "host-no-share");
    vi.stubEnv("CLOUDFLARE_REALTIMEKIT_GUEST_PRESET", "guest-no-share");
    vi.stubEnv("CLOUDFLARE_REALTIMEKIT_SCREENSHARE_GUEST_PRESET", "");

    let body: Record<string, unknown> = {};
    vi.stubGlobal("fetch", vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return new Response(JSON.stringify({ success: true, result: { data: { id: "p", token: "t" } } }), {
        status: 200, headers: { "Content-Type": "application/json" },
      });
    }));

    const ticket = await joinLiveRoom("cloudflare_realtimekit", {
      sessionId: SESSION, roomRef: "meeting", userId: USER, displayName: "Learner", role: "guest",
      mediaMode: "video_audio", audienceMode: "interactive", screenShareEnabled: true,
    });
    expect(body.preset_name).toBe("guest-no-share");
    expect(ticket.capabilities?.screenShare).toBe(false);
  });

  it("updates a returning participant preset before refreshing the token", async () => {
    vi.stubEnv("CLOUDFLARE_REALTIMEKIT_ACCOUNT_ID", "acct");
    vi.stubEnv("CLOUDFLARE_REALTIMEKIT_APP_ID", "app");
    vi.stubEnv("CLOUDFLARE_REALTIMEKIT_API_TOKEN", "token");
    vi.stubEnv("CLOUDFLARE_REALTIMEKIT_PARTICIPANT_SECRET", "participant-secret-at-least-32-chars");
    vi.stubEnv("CLOUDFLARE_REALTIMEKIT_HOST_PRESET", "host-no-share");
    vi.stubEnv("CLOUDFLARE_REALTIMEKIT_GUEST_PRESET", "guest-no-share");
    vi.stubEnv("CLOUDFLARE_REALTIMEKIT_SCREENSHARE_GUEST_PRESET", "guest-share");

    const calls: { url: string; method: string; body: Record<string, unknown> }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const method = String(init?.method ?? "GET");
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      calls.push({ url: String(url), method, body });
      const data = method === "PATCH" ? { id: "existing", preset_name: body.preset_name } : { token: "refreshed" };
      return new Response(JSON.stringify({ success: true, result: { data } }), {
        status: 200, headers: { "Content-Type": "application/json" },
      });
    }));

    const ticket = await joinLiveRoom("cloudflare_realtimekit", {
      sessionId: SESSION, roomRef: "meeting", userId: USER, displayName: "Learner", role: "guest",
      existingParticipantId: "existing", mediaMode: "video_audio", audienceMode: "interactive", screenShareEnabled: true,
    });
    expect(calls[0]).toMatchObject({ method: "PATCH", body: { preset_name: "guest-share" } });
    expect(calls[1]?.url).toContain("/participants/existing/token");
    expect(ticket.capabilities?.screenShare).toBe(true);
  });
});
