import { describe, expect, it } from "vitest";
import { generateOtp, normalisePhone } from "./provider";

/**
 * Normalisation is the load-bearing part. The per-number rate limit and the
 * one-verified-phone-per-account rule both key on the stored string, so if
 * "9876543210" and "+91 98765 43210" normalise differently, both rules leak.
 */
describe("normalisePhone", () => {
  it("treats every way of typing one Indian mobile as the same number", () => {
    const forms = [
      "9876543210",
      "+919876543210",
      "+91 98765 43210",
      "098765 43210",
      "919876543210",
      "  +91-98765-43210  ",
    ];
    for (const f of forms) {
      expect(normalisePhone(f), f).toBe("+919876543210");
    }
  });

  it("keeps a genuine international number", () => {
    expect(normalisePhone("+442071838750")).toBe("+442071838750");
  });

  it("rejects Indian mobiles that cannot start with that digit", () => {
    // Indian mobile numbers begin 6-9.
    expect(normalisePhone("1234567890")).toBeNull();
    expect(normalisePhone("5876543210")).toBeNull();
  });

  it("rejects rubbish", () => {
    for (const bad of ["", "   ", "abcdefghij", "+", "12", "+1234567890123456789"]) {
      expect(normalisePhone(bad), bad).toBeNull();
    }
  });

  it("does not let letters smuggle a shorter number through", () => {
    // Strips to "98765" — too short to be anything.
    expect(normalisePhone("9876-5-abc")).toBeNull();
  });
});

describe("generateOtp", () => {
  it("is always six digits, including when the draw is small", () => {
    expect(generateOtp(() => 0)).toBe("000000");
    expect(generateOtp(() => 7)).toBe("000007");
    expect(generateOtp(() => 999_999)).toBe("999999");
  });

  it("draws from the full six-digit space", () => {
    let requested = -1;
    generateOtp((max) => { requested = max; return 1; });
    expect(requested).toBe(1_000_000);
  });
});
