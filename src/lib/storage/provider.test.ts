import { describe, expect, it } from "vitest";
import { extensionFor, verificationDocumentPath } from "./provider";
import { signLocalPath, verifyLocalSignature } from "./local";

describe("verification document paths", () => {
  it("puts the user id first so a prefix listing exposes one person at most", () => {
    const path = verificationDocumentPath({
      userId: "user-1", submissionId: "sub-9", kind: "result", extension: "pdf",
    });
    expect(path).toBe("user-1/sub-9/result.pdf");
  });

  it("accepts only the document types a reviewer can actually open", () => {
    expect(extensionFor("application/pdf")).toBe("pdf");
    expect(extensionFor("image/png")).toBe("png");
    expect(extensionFor("application/zip")).toBeNull();
    expect(extensionFor("text/html")).toBeNull();
  });
});

describe("local signed URLs", () => {
  const path = "verification-documents/user-1/sub-9/result.pdf";

  it("accepts its own unexpired signature", () => {
    const exp = Date.now() + 60_000;
    expect(verifyLocalSignature(path, exp, signLocalPath(path, exp))).toBe(true);
  });

  it("rejects an expired link", () => {
    const exp = Date.now() - 1;
    expect(verifyLocalSignature(path, exp, signLocalPath(path, exp))).toBe(false);
  });

  it("rejects a signature minted for a different path", () => {
    const exp = Date.now() + 60_000;
    const other = signLocalPath("verification-documents/user-2/sub-9/result.pdf", exp);
    expect(verifyLocalSignature(path, exp, other)).toBe(false);
  });

  it("rejects a tampered expiry", () => {
    const exp = Date.now() + 60_000;
    const sig = signLocalPath(path, exp);
    expect(verifyLocalSignature(path, exp + 60_000, sig)).toBe(false);
  });
});
