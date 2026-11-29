import { describe, expect, it } from "vitest";
import { extractOtp, originBoundLine, withOriginBoundCode } from "./code";

describe("extractOtp — a pasted SMS still yields its code", () => {
  it("takes the code out of the whole message we send", () => {
    expect(extractOtp("482913 is your AimRally sign-in code. It expires in 10 minutes.")).toBe("482913");
  });

  it("takes a bare code, and one with spaces or a dash in it", () => {
    expect(extractOtp("482913")).toBe("482913");
    expect(extractOtp(" 482 913 ")).toBe("482913");
    expect(extractOtp("482-913")).toBe("482913");
  });

  it("does not take six digits out of a phone number", () => {
    // Ten digits in a row is a phone number, not a code.
    expect(extractOtp("+91 9876543210")).toBeNull();
    expect(extractOtp("Call 9876543210 then enter 482913")).toBe("482913");
  });

  it("refuses text with no unambiguous code", () => {
    expect(extractOtp("")).toBeNull();
    expect(extractOtp("hello")).toBeNull();
    expect(extractOtp("12345")).toBeNull();
  });

  it("reads the origin line's code too", () => {
    expect(extractOtp("@aimrally.in #482913")).toBe("482913");
  });
});

describe("originBoundLine — the line Android and Safari match on", () => {
  it("binds to the app's hostname, without scheme, path or port", () => {
    expect(originBoundLine("482913", "https://aimrally.in")).toBe("@aimrally.in #482913");
    expect(originBoundLine("482913", "https://qa.aimrally.in:8443/app")).toBe("@qa.aimrally.in #482913");
  });

  it("writes nothing for an origin no phone can be on", () => {
    expect(originBoundLine("482913", undefined)).toBeNull();
    expect(originBoundLine("482913", "")).toBeNull();
    expect(originBoundLine("482913", "not a url")).toBeNull();
    expect(originBoundLine("482913", "http://localhost:3000")).toBeNull();
    expect(originBoundLine("482913", "http://127.0.0.1:3000")).toBeNull();
  });
});

describe("withOriginBoundCode", () => {
  it("puts the origin line LAST, after a blank line", () => {
    const out = withOriginBoundCode("482913 is your code.", "482913", "https://aimrally.in");
    expect(out.split("\n").at(-1)).toBe("@aimrally.in #482913");
    expect(out.startsWith("482913 is your code.")).toBe(true);
  });

  it("leaves the message alone when there is no usable origin", () => {
    expect(withOriginBoundCode("482913 is your code.", "482913", "http://localhost:3000")).toBe("482913 is your code.");
  });
});
