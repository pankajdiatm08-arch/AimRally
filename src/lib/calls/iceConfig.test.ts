import { describe, expect, it } from "vitest";
import { DEFAULT_STUN_URLS, iceConfigFromEnv } from "./iceConfig";
import { respondSchema, signalSchema, startCallSchema } from "./validation";

describe("ICE servers — free STUN by default, TURN only when fully configured", () => {
  it("with nothing configured: Google's public STUN and no TURN", () => {
    const c = iceConfigFromEnv({});
    expect(c.turnConfigured).toBe(false);
    expect(c.iceServers).toEqual([{ urls: [...DEFAULT_STUN_URLS] }]);
    expect(c.iceServers[0]!.urls).toContain("stun:stun.l.google.com:19302");
    expect(c.warnings).toEqual([]);
  });

  it("adds a TURN relay when URL, username and credential are all set", () => {
    const c = iceConfigFromEnv({
      CALL_TURN_URL: " turn:turn.example.org:3478?transport=udp , turns:turn.example.org:5349 ",
      CALL_TURN_USERNAME: "user",
      CALL_TURN_CREDENTIAL: "secret",
    });
    expect(c.turnConfigured).toBe(true);
    expect(c.iceServers[1]).toEqual({
      urls: ["turn:turn.example.org:3478?transport=udp", "turns:turn.example.org:5349"],
      username: "user",
      credential: "secret",
    });
  });

  it("ignores a PARTIAL TURN configuration rather than half-using it", () => {
    const c = iceConfigFromEnv({ CALL_TURN_URL: "turn:turn.example.org:3478", CALL_TURN_USERNAME: "user" });
    expect(c.turnConfigured).toBe(false);
    expect(c.iceServers).toHaveLength(1);
    expect(c.warnings.join(" ")).toMatch(/partly configured/);
  });

  it("drops entries that are not turn: or turns: URLs, and never echoes a credential", () => {
    const c = iceConfigFromEnv({
      CALL_TURN_URL: "https://not-a-turn-server.example.org",
      CALL_TURN_USERNAME: "user",
      CALL_TURN_CREDENTIAL: "s3cr3t-value",
    });
    expect(c.turnConfigured).toBe(false);
    expect(c.warnings.join(" ")).not.toContain("s3cr3t-value");
  });
});

describe("the call API's boundary validation", () => {
  const uuid = "11111111-1111-4111-8111-000000000009";

  it("starts a call from a class id, with an optional callee", () => {
    expect(startCallSchema.safeParse({ sessionId: uuid }).success).toBe(true);
    expect(startCallSchema.safeParse({ sessionId: uuid, calleeId: null }).success).toBe(true);
    expect(startCallSchema.safeParse({ sessionId: "nope" }).success).toBe(false);
    // No phone number, no free text: unknown keys are refused outright.
    expect(startCallSchema.safeParse({ sessionId: uuid, phone: "+919876543210" }).success).toBe(false);
  });

  it("accepts exactly the WebRTC shapes, so signalling cannot carry anything else", () => {
    expect(signalSchema.safeParse({ kind: "offer", payload: { type: "offer", sdp: "v=0" } }).success).toBe(true);
    expect(signalSchema.safeParse({ kind: "answer", payload: { type: "answer", sdp: "v=0" } }).success).toBe(true);
    expect(signalSchema.safeParse({
      kind: "ice", payload: { candidate: "candidate:1 1 udp 1 10.0.0.1 5000 typ host", sdpMid: "0", sdpMLineIndex: 0, usernameFragment: "abcd" },
    }).success).toBe(true);
    expect(signalSchema.safeParse({ kind: "hangup" }).success).toBe(true);
    // A note smuggled into a signal is refused.
    expect(signalSchema.safeParse({ kind: "ice", payload: { candidate: "x", note: "call me on 9876543210" } }).success).toBe(false);
    expect(signalSchema.safeParse({ kind: "offer", payload: { type: "answer", sdp: "v=0" } }).success).toBe(false);
    expect(signalSchema.safeParse({ kind: "offer", payload: { type: "offer", sdp: "x".repeat(16_000) } }).success).toBe(false);
  });

  it("a device id is a short opaque token", () => {
    expect(respondSchema.safeParse({ action: "accept", device: "tab-0123456789" }).success).toBe(true);
    expect(respondSchema.safeParse({ action: "accept", device: "<script>" }).success).toBe(false);
    expect(respondSchema.safeParse({ action: "maybe" }).success).toBe(false);
  });
});
