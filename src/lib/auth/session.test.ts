import { describe, expect, it } from "vitest";
import { safeNext } from "./session";

/**
 * The open-redirect guard on the sign-in callback.
 *
 * This is the one place in the app that redirects to a URL taken from a
 * query string, and it does so immediately AFTER authenticating someone —
 * which is exactly what makes it worth attacking. A victim clicks a
 * genuine link in a genuine email, signs in genuinely, and lands on a
 * page the attacker chose, wearing the credibility of the whole flow.
 */
describe("safeNext", () => {
  it("keeps an ordinary relative path", () => {
    expect(safeNext("/discover")).toBe("/discover");
    expect(safeNext("/sessions/abc-123")).toBe("/sessions/abc-123");
    expect(safeNext("/mentor?tab=payouts")).toBe("/mentor?tab=payouts");
  });

  it("falls back when nothing is supplied", () => {
    expect(safeNext(null)).toBe("/discover");
    expect(safeNext("")).toBe("/discover");
  });

  it("REFUSES an absolute URL", () => {
    expect(safeNext("https://evil.example")).toBe("/discover");
    expect(safeNext("http://evil.example/steal")).toBe("/discover");
    expect(safeNext("HTTPS://evil.example")).toBe("/discover");
  });

  it("REFUSES a protocol-relative URL", () => {
    // `//evil.example` inherits the current scheme and is fully absolute.
    // It starts with a slash, so a naive `startsWith("/")` check passes it.
    expect(safeNext("//evil.example")).toBe("/discover");
    expect(safeNext("//evil.example/path")).toBe("/discover");
  });

  it("REFUSES the backslash variant some browsers normalise", () => {
    expect(safeNext("/\\evil.example")).toBe("/discover");
  });

  it("refuses anything not rooted at a single slash", () => {
    expect(safeNext("discover")).toBe("/discover");
    expect(safeNext("javascript:alert(1)")).toBe("/discover");
    expect(safeNext("../admin")).toBe("/discover");
  });

  it("honours a caller-supplied fallback", () => {
    expect(safeNext("https://evil.example", "/mentor")).toBe("/mentor");
  });
});
