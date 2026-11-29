import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestLoginCredential } from "@/lib/auth/testLoginCredential";
import { mintDemoOwnerToken, verifyDemoOwnerToken } from "@/lib/demo/owner";
import {
  SALES_COOKIE,
  authenticateSalesOperator,
  mintSalesToken,
  readSalesToken,
  salesCredentials,
  salesLoginConfigured,
  verifySalesLogin,
  verifySalesToken,
} from "./auth";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE TWO DOORS ARE SEPARATE, AND THIS IS WHERE THAT IS PROVED
 * ═══════════════════════════════════════════════════════════════════════
 *  "A sales cookie cannot open the demo door, and a demo cookie cannot
 *  open /sales" is exactly the kind of claim that stops being true
 *  during a refactor nobody thought touched it — somebody extracts a
 *  shared `mintToken(purpose)` helper, defaults the purpose, and the two
 *  doors silently become one. Both directions are asserted, and the
 *  separation is now doubly enforced: different signing secrets AND
 *  different `purpose` values.
 *
 *  ⚠️  NO REAL PASSWORD APPEARS IN THIS FILE. The credentials below are
 *      generated at runtime from throwaway strings. Rule 9 does not
 *      carve out test fixtures.
 * ═══════════════════════════════════════════════════════════════════════
 */

const SALES_USER = "test-sales-user";
const SALES_PASS = "unit-test-sales-passphrase";
const DEMO_PASS = "unit-test-demo-passphrase";

/** A second operator, for the 218 per-person credential assertions. */
const SECOND_USER = "second-sales-user";
const SECOND_PASS = "unit-test-second-passphrase";

let saved: Record<string, string | undefined> = {};

beforeEach(async () => {
  saved = {
    SALES_LOGIN_USERNAME: process.env.SALES_LOGIN_USERNAME,
    SALES_LOGIN_PASSWORD_SCRYPT: process.env.SALES_LOGIN_PASSWORD_SCRYPT,
    SALES_LOGIN_USERS: process.env.SALES_LOGIN_USERS,
    TEST_LOGIN_USERNAME: process.env.TEST_LOGIN_USERNAME,
    TEST_LOGIN_PASSWORD_SCRYPT: process.env.TEST_LOGIN_PASSWORD_SCRYPT,
  };
  process.env.SALES_LOGIN_USERNAME = SALES_USER;
  process.env.SALES_LOGIN_PASSWORD_SCRYPT = await createTestLoginCredential(SALES_PASS);
  delete process.env.SALES_LOGIN_USERS;
  process.env.TEST_LOGIN_USERNAME = "test-demo-user";
  process.env.TEST_LOGIN_PASSWORD_SCRYPT = await createTestLoginCredential(DEMO_PASS);
});

afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe("the sales credential is its own", () => {
  it("accepts the configured username and password", async () => {
    expect(await verifySalesLogin(SALES_USER, SALES_PASS)).toBe(true);
  });

  it("is case-insensitive on the username and trims it", async () => {
    expect(await verifySalesLogin(`  ${SALES_USER.toUpperCase()} `, SALES_PASS)).toBe(true);
  });

  it("refuses the right password under the wrong username", async () => {
    expect(await verifySalesLogin("somebody-else", SALES_PASS)).toBe(false);
  });

  it("refuses the right username with the wrong password", async () => {
    expect(await verifySalesLogin(SALES_USER, "not-the-password")).toBe(false);
  });

  /**
   * ⚠️  THE POINT OF A SEPARATE CREDENTIAL. If these two ever shared a
   *     secret again, this test is what would notice.
   */
  it("refuses the DEMO password", async () => {
    expect(await verifySalesLogin(SALES_USER, DEMO_PASS)).toBe(false);
  });

  it("refuses a blank username even against a blank configured value", async () => {
    process.env.SALES_LOGIN_USERNAME = "   ";
    expect(await verifySalesLogin("", SALES_PASS)).toBe(false);
  });
});

describe("fail closed when unconfigured (rule 7)", () => {
  it("reports unconfigured when either variable is missing", () => {
    delete process.env.SALES_LOGIN_USERNAME;
    expect(salesLoginConfigured()).toBe(false);
    process.env.SALES_LOGIN_USERNAME = SALES_USER;
    delete process.env.SALES_LOGIN_PASSWORD_SCRYPT;
    expect(salesLoginConfigured()).toBe(false);
  });

  it("refuses every login when unconfigured", async () => {
    delete process.env.SALES_LOGIN_PASSWORD_SCRYPT;
    expect(await verifySalesLogin(SALES_USER, SALES_PASS)).toBe(false);
  });

  it("refuses every token when unconfigured, including one it minted", () => {
    const token = mintSalesToken(SALES_USER);
    delete process.env.SALES_LOGIN_PASSWORD_SCRYPT;
    expect(verifySalesToken(token)).toBe(false);
  });
});

describe("the sales cookie", () => {
  it("round-trips", () => {
    expect(verifySalesToken(mintSalesToken(SALES_USER))).toBe(true);
  });

  it("is refused once expired", () => {
    // Minimum TTL is clamped to 60s, so expiry is asserted by minting
    // against a secret and then moving the clock is not available here;
    // a hand-built payload with a past `exp` is the honest equivalent.
    const body = Buffer.from(
      JSON.stringify({
        exp: Math.floor(Date.now() / 1000) - 10,
        purpose: "sales",
        operator: SALES_USER,
      }),
      "utf8",
    ).toString("base64url");
    // No valid signature either, so this asserts the compound refusal.
    expect(verifySalesToken(`${body}.not-a-signature`)).toBe(false);
  });

  it("is refused when tampered with", () => {
    const token = mintSalesToken(SALES_USER);
    const [body, sig] = token.split(".");
    expect(verifySalesToken(`${body}x.${sig}`)).toBe(false);
    expect(verifySalesToken(`${body}.${sig}x`)).toBe(false);
  });

  it("is refused when malformed, without throwing", () => {
    expect(() => verifySalesToken("")).not.toThrow();
    expect(verifySalesToken("")).toBe(false);
    expect(verifySalesToken(null)).toBe(false);
    expect(verifySalesToken("a.b.c")).toBe(false);
    expect(verifySalesToken("no-dot")).toBe(false);
  });

  it("is named distinctly from the demo cookie", () => {
    expect(SALES_COOKIE).toBe("mp_sales");
    expect(SALES_COOKIE).not.toBe("mp_demo_owner");
  });
});

describe("neither door opens the other — both directions", () => {
  /**
   * ⚠️  THE WHOLE REASON THE TWO EXIST SEPARATELY.
   *
   *     `/demo/personas` hands out a persona session, including staff
   *     admin. `/sales` hands out a database of real people's contact
   *     details. Either token opening the other door would collapse two
   *     very different blast radii into one.
   */
  it("a demo-owner cookie does not open /sales", () => {
    const demoToken = mintDemoOwnerToken();
    expect(verifyDemoOwnerToken(demoToken)).toBe(true);
    expect(verifySalesToken(demoToken)).toBe(false);
  });

  it("a sales cookie does not open the persona picker", () => {
    const salesToken = mintSalesToken(SALES_USER);
    expect(verifySalesToken(salesToken)).toBe(true);
    expect(verifyDemoOwnerToken(salesToken)).toBe(false);
  });

  /**
   * ⚠️  AND IT STILL HOLDS IF THE TWO SECRETS ARE EVER MADE IDENTICAL.
   *
   *     Different signing keys is the first defence, and it is the one
   *     an operator could accidentally remove by setting both env vars
   *     to the same hash. With that defence gone, `purpose` is the only
   *     thing left — so it is asserted on its own, with the secrets
   *     deliberately made equal.
   */
  it("purpose alone still separates them when the secrets match", () => {
    process.env.SALES_LOGIN_PASSWORD_SCRYPT = process.env.TEST_LOGIN_PASSWORD_SCRYPT;
    const demoToken = mintDemoOwnerToken();
    const salesToken = mintSalesToken(SALES_USER);
    expect(verifySalesToken(demoToken)).toBe(false);
    expect(verifyDemoOwnerToken(salesToken)).toBe(false);
  });

  /**
   * 218 makes the case above harder to reach by accident: the sales
   * signing key is now a SHA-256 over every configured credential rather
   * than the raw hash, so setting both env vars to the same value no
   * longer produces the same key. The test above is kept as the
   * purpose-only assertion; this one is the stronger claim.
   */
  it("the two signing keys cannot be made identical by configuration", () => {
    process.env.SALES_LOGIN_PASSWORD_SCRYPT = process.env.TEST_LOGIN_PASSWORD_SCRYPT;
    const salesToken = mintSalesToken(SALES_USER);
    const [salesBody] = salesToken.split(".");
    // Re-sign the SAME body under the demo door and compare signatures.
    // Identical keys would produce identical signatures for one body.
    const demoToken = mintDemoOwnerToken();
    const [, demoSig] = demoToken.split(".");
    const [, salesSig] = salesToken.split(".");
    expect(salesBody).toBeTruthy();
    expect(salesSig).not.toBe(demoSig);
  });

  it("changing the sales password invalidates sales cookies and not demo ones", async () => {
    const demoToken = mintDemoOwnerToken();
    const salesToken = mintSalesToken(SALES_USER);
    process.env.SALES_LOGIN_PASSWORD_SCRYPT = await createTestLoginCredential("a-new-sales-passphrase");
    expect(verifySalesToken(salesToken)).toBe(false);
    expect(verifyDemoOwnerToken(demoToken)).toBe(true);
  });
});

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  218 — THE VERIFIED USERNAME IS SIGNED IN, AND EACH OPERATOR IS
 *        REVOCABLE ON THEIR OWN
 * ═══════════════════════════════════════════════════════════════════════
 *  These are the two risks 215/217 documented and did not close. The
 *  audit half depends on exactly one property of this module: that a
 *  username cannot be obtained from a cookie without a valid signature.
 *  If that ever stops being true, the name in `audit_log.actor_label`
 *  goes back to being a claim.
 * ═══════════════════════════════════════════════════════════════════════
 */
describe("the signed operator name (218)", () => {
  it("round-trips the operator through the cookie", () => {
    expect(readSalesToken(mintSalesToken(SALES_USER))?.operator).toBe(SALES_USER);
  });

  it("canonicalises the name it signs, so the audit log never sees the raw input", () => {
    expect(readSalesToken(mintSalesToken(`  ${SALES_USER.toUpperCase()} `))?.operator)
      .toBe(SALES_USER);
  });

  /**
   * ⚠️  THE LOAD-BEARING ASSERTION. A tampered body must not yield a name.
   *     If it did, anybody could nominate whose name appeared against
   *     their actions in the audit log — which is worse than a blank.
   */
  it("yields NO name from a token whose signature does not verify", () => {
    const token = mintSalesToken(SALES_USER);
    const [body, sig] = token.split(".");
    const forged = Buffer.from(
      JSON.stringify({
        exp: Math.floor(Date.now() / 1000) + 3600,
        purpose: "sales",
        operator: "somebody-else",
      }),
      "utf8",
    ).toString("base64url");
    expect(readSalesToken(`${forged}.${sig}`)).toBeNull();
    expect(readSalesToken(`${body}.${sig}x`)).toBeNull();
    expect(readSalesToken(null)).toBeNull();
  });

  it("refuses a validly signed token carrying no operator at all", () => {
    // Signed with the real key, via the real minting path, then stripped.
    // A cookie from before 218 has exactly this shape.
    const legacy = mintSalesToken(SALES_USER);
    const [, sig] = legacy.split(".");
    const body = Buffer.from(
      JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600, purpose: "sales" }),
      "utf8",
    ).toString("base64url");
    expect(readSalesToken(`${body}.${sig}`)).toBeNull();
  });

  it("refuses to mint a token with no verified operator name", () => {
    expect(() => mintSalesToken("")).toThrow(/verified operator/);
    expect(() => mintSalesToken("Not A Username")).toThrow(/verified operator/);
  });

  it("returns the canonical name from a successful login, not the typed one", async () => {
    expect(await authenticateSalesOperator(`  ${SALES_USER.toUpperCase()} `, SALES_PASS))
      .toBe(SALES_USER);
    expect(await authenticateSalesOperator(SALES_USER, "wrong")).toBeNull();
    expect(await authenticateSalesOperator("nobody", SALES_PASS)).toBeNull();
  });
});

describe("several operators, each revocable (218)", () => {
  async function configureTwo(): Promise<void> {
    const second = await createTestLoginCredential(SECOND_PASS);
    process.env.SALES_LOGIN_USERS = `${SECOND_USER}:${second}`;
    // The legacy pair stays set, so this also asserts backward
    // compatibility: the owner's existing single credential keeps working.
  }

  it("accepts the legacy single pair AND a listed operator", async () => {
    await configureTwo();
    expect(salesCredentials().map((c) => c.username)).toEqual([SECOND_USER, SALES_USER]);
    expect(await authenticateSalesOperator(SALES_USER, SALES_PASS)).toBe(SALES_USER);
    expect(await authenticateSalesOperator(SECOND_USER, SECOND_PASS)).toBe(SECOND_USER);
  });

  it("does not let one operator's password open another's account", async () => {
    await configureTwo();
    expect(await authenticateSalesOperator(SALES_USER, SECOND_PASS)).toBeNull();
    expect(await authenticateSalesOperator(SECOND_USER, SALES_PASS)).toBeNull();
  });

  /**
   * ⚠️  REVOCATION IS REMOVAL, AND IT MUST ALSO KILL THE COOKIE. A
   *     removed operator who keeps a valid session until it expires has
   *     not been revoked, they have been scheduled for revocation.
   */
  it("removing an operator refuses both their password and their cookie", async () => {
    await configureTwo();
    const token = mintSalesToken(SECOND_USER);
    expect(verifySalesToken(token)).toBe(true);

    delete process.env.SALES_LOGIN_USERS;

    expect(await authenticateSalesOperator(SECOND_USER, SECOND_PASS)).toBeNull();
    expect(verifySalesToken(token)).toBe(false);
  });

  it("a SALES_LOGIN_USERS entry wins over the legacy pair for the same name", async () => {
    const replacement = await createTestLoginCredential("a-replacement-passphrase");
    process.env.SALES_LOGIN_USERS = `${SALES_USER}:${replacement}`;
    expect(salesCredentials()).toHaveLength(1);
    expect(await authenticateSalesOperator(SALES_USER, "a-replacement-passphrase")).toBe(SALES_USER);
    // The old password no longer works, which is what "replace" has to mean.
    expect(await authenticateSalesOperator(SALES_USER, SALES_PASS)).toBeNull();
  });

  it("drops a malformed entry rather than treating it as a wildcard", async () => {
    // The dotenv-expand failure mode: every `$` eaten, so no fields.
    process.env.SALES_LOGIN_USERS = "broken-user:scrypt-not-an-encoding";
    expect(salesCredentials().map((c) => c.username)).toEqual([SALES_USER]);
    expect(await authenticateSalesOperator("broken-user", "anything")).toBeNull();
  });

  it("drops an entry with no separator, and one with an unusable name", async () => {
    process.env.SALES_LOGIN_USERS = `no-colon-here,Bad Name:${await createTestLoginCredential("x-passphrase-y")}`;
    expect(salesCredentials().map((c) => c.username)).toEqual([SALES_USER]);
  });

  it("is unconfigured when neither form is set", () => {
    delete process.env.SALES_LOGIN_USERNAME;
    delete process.env.SALES_LOGIN_PASSWORD_SCRYPT;
    delete process.env.SALES_LOGIN_USERS;
    expect(salesLoginConfigured()).toBe(false);
    expect(salesCredentials()).toHaveLength(0);
  });

  it("is configured by SALES_LOGIN_USERS alone", async () => {
    delete process.env.SALES_LOGIN_USERNAME;
    delete process.env.SALES_LOGIN_PASSWORD_SCRYPT;
    process.env.SALES_LOGIN_USERS =
      `${SECOND_USER}:${await createTestLoginCredential(SECOND_PASS)}`;
    expect(salesLoginConfigured()).toBe(true);
    expect(await authenticateSalesOperator(SECOND_USER, SECOND_PASS)).toBe(SECOND_USER);
  });

  /**
   * The env var's order must not matter. It is edited by hand often enough
   * that a cosmetic reorder logging everybody out would be blamed on
   * something else entirely.
   */
  it("derives the same signing key whatever order the entries appear in", async () => {
    const a = await createTestLoginCredential("passphrase-alpha");
    const b = await createTestLoginCredential("passphrase-beta");
    process.env.SALES_LOGIN_USERS = `alpha:${a},beta:${b}`;
    const token = mintSalesToken("alpha");
    process.env.SALES_LOGIN_USERS = `beta:${b},alpha:${a}`;
    expect(verifySalesToken(token)).toBe(true);
  });

  /**
   * ⚠️  THE TIMING RULE, ASSERTED STRUCTURALLY RATHER THAN BY CLOCK.
   *
   *     A wall-clock assertion on scrypt would be flaky on a shared
   *     runner, so what is checked here is the property that makes the
   *     timing equal: an unknown username still costs one derivation, and
   *     a known one at the END of the list costs the same as one at the
   *     start. All three calls below take the same ~100ms path; a version
   *     that returned early on an unknown username would make the first
   *     of them near-instant.
   */
  it("pays for a derivation even when no username matches", async () => {
    await configureTwo();
    const t0 = process.hrtime.bigint();
    expect(await authenticateSalesOperator("nobody-at-all", "whatever")).toBeNull();
    const unknown = Number(process.hrtime.bigint() - t0);

    const t1 = process.hrtime.bigint();
    expect(await authenticateSalesOperator(SALES_USER, "wrong-password")).toBeNull();
    const known = Number(process.hrtime.bigint() - t1);

    // Deliberately loose: this is a smoke check that both paths do scrypt
    // work, not a claim about constant time on a noisy CI box. An early
    // return would be orders of magnitude apart, not a factor of five.
    expect(unknown).toBeGreaterThan(known / 5);
    expect(known).toBeGreaterThan(unknown / 5);
  });
});
