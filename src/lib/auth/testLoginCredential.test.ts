import { describe, expect, it } from "vitest";
import {
  createTestLoginCredential,
  parseTestLoginCredential,
  verifyTestLoginPassword,
} from "./testLoginCredential";

describe("lower-environment operator credential", () => {
  it("uses a salted, memory-hard scrypt encoding and verifies only the right password", async () => {
    const encoded = await createTestLoginCredential("lower-env-only secret");
    const parsed = parseTestLoginCredential(encoded);

    expect(encoded).toMatch(/^scrypt\$/);
    expect(parsed).not.toBeNull();
    expect(parsed?.salt.length).toBeGreaterThanOrEqual(16);
    expect(await verifyTestLoginPassword("lower-env-only secret", encoded)).toBe(true);
    expect(await verifyTestLoginPassword("Golda 123", encoded)).toBe(false);
  });

  it("refuses malformed or deliberately weak encodings without throwing", async () => {
    for (const encoded of [
      "",
      "sha256$anything",
      "scrypt$1024$8$1$c2FsdA$YWJj",
      "scrypt$32768$0$1$c2FsdHNhbHRzYWx0c2FsdA$YWJj",
      "scrypt$32768$8$1$bad$bad",
    ]) {
      expect(parseTestLoginCredential(encoded), encoded).toBeNull();
      expect(await verifyTestLoginPassword("anything", encoded), encoded).toBe(false);
    }
  });

  it("uses a fresh salt for the same password", async () => {
    const first = await createTestLoginCredential("same password");
    const second = await createTestLoginCredential("same password");
    expect(first).not.toBe(second);
    expect(await verifyTestLoginPassword("same password", first)).toBe(true);
    expect(await verifyTestLoginPassword("same password", second)).toBe(true);
  });
});
