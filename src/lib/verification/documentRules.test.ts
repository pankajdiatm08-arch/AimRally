import { describe, expect, it } from "vitest";
import { verificationDocumentsRefusal } from "./documentRules";

describe("306 — documents a verification submission needs", () => {
  it("'documents' mode: a result AND an identity proof (government ID or admit card)", () => {
    expect(verificationDocumentsRefusal("documents", ["result", "government_id"])).toBeNull();
    expect(verificationDocumentsRefusal("documents", ["result", "admit_card"])).toBeNull();
    expect(verificationDocumentsRefusal("documents", ["result"])).toMatch(/identity proof/);
    expect(verificationDocumentsRefusal("documents", ["admit_card"])).toMatch(/result/);
    expect(verificationDocumentsRefusal("documents", ["work_proof", "certificate"])).not.toBeNull();
  });

  it("'approval' and 'instant': any one document earns its badge", () => {
    for (const mode of ["approval", "instant"] as const) {
      expect(verificationDocumentsRefusal(mode, ["work_proof"])).toBeNull();
      expect(verificationDocumentsRefusal(mode, ["certificate"])).toBeNull();
      expect(verificationDocumentsRefusal(mode, ["admit_card"])).toBeNull();
    }
  });

  it("a sanction letter alone is never enough, in any mode", () => {
    for (const mode of ["documents", "approval", "instant"] as const) {
      expect(verificationDocumentsRefusal(mode, ["sanction_letter"])).toBe("Add at least one document to check.");
      expect(verificationDocumentsRefusal(mode, [])).toBe("Add at least one document to check.");
    }
  });
});
