import { describe, expect, it } from "vitest";
import { createDemoAccessToken, verifyDemoAccessToken } from "./access";

const SECRET = "v14-demo-test-secret-that-is-long-enough-123456";

describe("stakeholder demo access token", () => {
  it("accepts a freshly minted token with the same secret", async () => {
    const token = await createDemoAccessToken(SECRET, 60);
    await expect(verifyDemoAccessToken(token, SECRET)).resolves.toBe(true);
  });

  it("rejects a token verified with another secret", async () => {
    const token = await createDemoAccessToken(SECRET, 60);
    await expect(verifyDemoAccessToken(token, "another-demo-secret-that-is-long-enough-654321")).resolves.toBe(false);
  });

  it("rejects payload tampering", async () => {
    const token = await createDemoAccessToken(SECRET, 60);
    const [payload, signature] = token.split(".");
    const altered = `${payload?.slice(0, -1)}A.${signature}`;
    await expect(verifyDemoAccessToken(altered, SECRET)).resolves.toBe(false);
  });

  it("refuses an undersized signing secret", async () => {
    await expect(createDemoAccessToken("short")).rejects.toThrow(/at least 32 characters/);
  });

  it("rejects malformed input", async () => {
    await expect(verifyDemoAccessToken("not-a-token", SECRET)).resolves.toBe(false);
    await expect(verifyDemoAccessToken(null, SECRET)).resolves.toBe(false);
  });
});
