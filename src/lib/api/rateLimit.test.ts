import { beforeEach, describe, expect, it } from "vitest";
import { callerKey, consume, LIMITS, resetLimits } from "./rateLimit";

beforeEach(resetLimits);

describe("rate limiting", () => {
  it("allows up to the limit and refuses after", () => {
    const max = LIMITS.checkout.max;
    for (let i = 0; i < max; i++) {
      expect(consume("checkout", "user-1").allowed, `attempt ${i + 1}`).toBe(true);
    }
    expect(consume("checkout", "user-1").allowed).toBe(false);
  });

  it("counts down remaining", () => {
    const first = consume("checkout", "user-1");
    expect(first.remaining).toBe(LIMITS.checkout.max - 1);
    expect(consume("checkout", "user-1").remaining).toBe(LIMITS.checkout.max - 2);
  });

  it("keeps subjects separate", () => {
    for (let i = 0; i < LIMITS.checkout.max; i++) consume("checkout", "user-1");

    // One person hitting their limit must not lock out everyone else.
    expect(consume("checkout", "user-1").allowed).toBe(false);
    expect(consume("checkout", "user-2").allowed).toBe(true);
  });

  it("keeps buckets separate", () => {
    for (let i = 0; i < LIMITS.auth.max; i++) consume("auth", "same-subject");

    expect(consume("auth", "same-subject").allowed).toBe(false);
    // Exhausting sign-in attempts must not also block checkout.
    expect(consume("checkout", "same-subject").allowed).toBe(true);
  });

  it("reports a retry-after once it trips", () => {
    for (let i = 0; i < LIMITS.auth.max; i++) consume("auth", "user-1");
    const blocked = consume("auth", "user-1");

    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfter).toBeGreaterThan(0);
    expect(blocked.retryAfter).toBeLessThanOrEqual(LIMITS.auth.windowSeconds);
  });

  it("every limit is a sane pair of numbers", () => {
    for (const [name, limit] of Object.entries(LIMITS)) {
      expect(limit.max, name).toBeGreaterThan(0);
      expect(limit.windowSeconds, name).toBeGreaterThan(0);
    }
  });
});

describe("callerKey", () => {
  const req = (headers: Record<string, string>) =>
    new Request("http://localhost/x", { headers });

  it("takes the first hop of x-forwarded-for", () => {
    // The client address. Later entries are proxies and are attacker-
    // influenced in exactly the same way, but the first is the one that
    // identifies a caller at all.
    expect(callerKey(req({ "x-forwarded-for": "1.2.3.4, 5.6.7.8" }))).toBe("1.2.3.4");
  });

  it("falls back to x-real-ip, then to a constant", () => {
    expect(callerKey(req({ "x-real-ip": "9.9.9.9" }))).toBe("9.9.9.9");
    // Everyone shares one bucket rather than nobody being limited. The
    // safe direction when identity is unavailable.
    expect(callerKey(req({}))).toBe("unknown");
  });
});
