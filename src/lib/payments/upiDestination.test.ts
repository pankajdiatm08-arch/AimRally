import { describe, expect, it } from "vitest";
import { normaliseVpa, payoutRefusalCopy, upiKind, vpaRefusal } from "./payoutMethods";

/**
 * 283/286 — where a partner is paid: a UPI ID or a UPI number, never bank
 * details (rule 9). These rules run in the card, in Zod and in the mock;
 * `set_my_payout_upi` in Postgres is the authority and raises the same
 * messages (pinned by payoutMethods283.test.ts and upiNumber286.test.ts).
 */
describe("a UPI number is one payee however it is typed", () => {
  it.each([
    ["9876543210", "9876543210"],
    ["98765 43210", "9876543210"],
    ["+91 98765-43210", "9876543210"],
    ["+919876543210", "9876543210"],
    ["919876543210", "9876543210"],
    ["09876543210", "9876543210"],
    ["(987) 654-3210", "9876543210"],
  ])("%s → %s", (typed, stored) => {
    expect(normaliseVpa(typed)).toBe(stored);
    expect(vpaRefusal(typed)).toBeNull();
    expect(upiKind(normaliseVpa(typed))).toBe("upi_number");
  });
});

describe("a UPI ID is stored exactly as 283 stored it", () => {
  it.each([
    [" Asha.K@OkAxis ", "asha.k@okaxis"],
    ["9876543210@ybl", "9876543210@ybl"],
    ["ravi-kumar_1@paytm", "ravi-kumar_1@paytm"],
  ])("%s → %s", (typed, stored) => {
    expect(normaliseVpa(typed)).toBe(stored);
    expect(vpaRefusal(typed)).toBeNull();
    expect(upiKind(stored)).toBe("upi_id");
  });
});

describe("refused, with the reason a person can act on", () => {
  const sentence = (v: string) => payoutRefusalCopy(vpaRefusal(v) ?? "") ?? "";

  it("a 10-digit number that is not a mobile", () => {
    expect(vpaRefusal("1234567890")).toMatch(/a mobile number starts with 6, 7, 8 or 9/);
    expect(sentence("1234567890")).toMatch(/^A mobile number starts with 6, 7, 8 or 9/);
  });

  it("a bank account number, bare or as a UPI handle", () => {
    expect(vpaRefusal("123456789012")).toMatch(/bank account number/);
    expect(vpaRefusal("50100123456789")).toMatch(/bank account number/);
    expect(vpaRefusal("123456789012345@sbi")).toMatch(/bank account number/);
    expect(sentence("123456789012")).toMatch(/^That looks like a bank account number/);
  });

  it("an IFSC-carrying VPA and a PAN", () => {
    expect(vpaRefusal("1234567890@SBIN0001234.ifsc.npci")).toMatch(/^VALIDATION_FAILED/);
    expect(vpaRefusal("abcde1234f@okaxis")).toMatch(/PAN/);
  });

  it("too short, letters with no @, or a malformed UPI ID", () => {
    expect(vpaRefusal("98765")).toMatch(/enter a UPI ID like name@bank, or the 10-digit mobile number/);
    expect(vpaRefusal("asha")).toMatch(/enter a UPI ID like name@bank/);
    expect(vpaRefusal("asha@")).toMatch(/a UPI ID looks like name@bank/);
    expect(vpaRefusal("@okaxis")).toMatch(/a UPI ID looks like name@bank/);
    expect(vpaRefusal("asha@ok axis.com")).toMatch(/a UPI ID looks like name@bank/);
    expect(sentence("asha")).toMatch(/^Enter a UPI ID like yourname@okaxis, or the 10-digit mobile number/);
  });

  it("every refusal has a sentence: none falls through to driver text", () => {
    for (const v of ["1234567890", "123456789012", "98765", "asha", "asha@", "abcde1234f@okaxis", "1234567890@SBIN0001234.ifsc.npci"]) {
      expect(sentence(v), v).not.toBe("");
    }
  });
});
