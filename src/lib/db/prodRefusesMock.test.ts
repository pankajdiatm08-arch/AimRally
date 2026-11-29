/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE TWO GATES THAT KEEP THE SEEDED-PERSONA SIGN-IN OUT OF PRODUCTION
 * ═══════════════════════════════════════════════════════════════════════
 *  The login page offers a row of one-click seeded identities — Ravi,
 *  Anita, "Staff admin". Anyone who reached that panel against real data
 *  would be able to sign in as an administrator by clicking a button.
 *
 *  Two things stop it, and neither was pinned by a test:
 *
 *    1. `DB_DRIVER=mock` + production THROWS AT IMPORT. The panel and the
 *       route it posts to are both gated on `MOCK_DB`, so if the mock
 *       driver cannot exist in production, neither can they.
 *    2. `IS_PRODUCTION` is derived from the alias table, not a string
 *       compare — so `prod`, `live` and `production` all count. Comparing
 *       to the literal "production" is the historical bug that let a
 *       production deploy boot on the mock.
 *
 *  Both are one line of code, in a file nobody reads twice, protecting the
 *  most privileged escalation path in the product. That is exactly the
 *  shape of thing a future refactor deletes by accident.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * ⚠️  EACH CASE RE-IMPORTS THE WHOLE DB MODULE GRAPH COLD.
 *
 *     `vi.resetModules()` plus a dynamic import is the only way to observe
 *     a module-load-time `throw`, and client.ts pulls in the mock store —
 *     180 table schemas and their seed rows. Alone that is ~0.5s a case;
 *     inside the full suite, competing for CPU, it blew past the 5s default
 *     and reported as four failures that were really one stopwatch.
 *
 *     Raised rather than worked around: the cost is real and the coverage
 *     is worth it. Do not "fix" this by importing once and reusing — the
 *     throw happens exactly once per module instance.
 *
 *  ⚠️  RAISED AGAIN, 60s → 120s, FOR THE SAME REASON ONE SCHEMA LATER.
 *
 *      The 60s ceiling was set when the store had ~180 tables. At 198 it
 *      MEASURED 52.6s in a full-suite run — 88% of the budget — and the
 *      next run tipped over, failing eight unrelated files with
 *      `[vitest-worker]: Timeout calling "fetch"` and taking the whole
 *      release gate red. Nothing was wrong with the code.
 *
 *      A timeout sized to the current measurement is not a timeout, it is a
 *      tripwire that fires when the machine is busy. The number below is
 *      deliberately more than double what this file needs so that growing
 *      the schema again does not produce a phantom failure somewhere else
 *      in the suite. If it ever genuinely takes 120s, that is a real
 *      regression worth stopping for.
 */
vi.setConfig({ testTimeout: 120_000 });

const ORIGINAL = { ...process.env };

beforeEach(() => {
  vi.resetModules();
});
afterEach(() => {
  process.env = { ...ORIGINAL };
  vi.resetModules();
});

/** Import client.ts fresh under a given environment. */
async function bootWith(env: Record<string, string | undefined>) {
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return import("./client");
}

describe("production refuses to boot on the CSV mock", () => {
  for (const spelling of ["production", "prod", "live"]) {
    it(`throws for NEXT_PUBLIC_APP_ENV=${spelling}, not just the literal "production"`, async () => {
      await expect(
        bootWith({
          NEXT_PUBLIC_APP_ENV: spelling,
          DB_DRIVER: "mock",
          NEXT_PUBLIC_SUPABASE_URL: undefined,
          NEXT_PUBLIC_SUPABASE_ANON_KEY: undefined,
        })
      ).rejects.toThrow(/Refusing to start/);
    });
  }

  it("also throws on the older NEXT_PUBLIC_MOCK_DB=1 spelling", async () => {
    await expect(
      bootWith({
        NEXT_PUBLIC_APP_ENV: "prod",
        DB_DRIVER: undefined,
        NEXT_PUBLIC_DB_DRIVER: undefined,
        NEXT_PUBLIC_MOCK_DB: "1",
        NEXT_PUBLIC_SUPABASE_URL: undefined,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: undefined,
      })
    ).rejects.toThrow(/Refusing to start/);
  });

  it("with no Supabase project configured, production STILL refuses rather than inferring mock", async () => {
    // The inference chain ends in "mock". A production deploy that simply
    // forgot its Supabase keys must fail loudly, not serve real users from
    // CSVs that reset on restart.
    await expect(
      bootWith({
        NEXT_PUBLIC_APP_ENV: "production",
        DB_DRIVER: undefined,
        NEXT_PUBLIC_DB_DRIVER: undefined,
        NEXT_PUBLIC_MOCK_DB: undefined,
        NEXT_PUBLIC_SUPABASE_URL: undefined,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: undefined,
      })
    ).rejects.toThrow(/Refusing to start/);
  });

  it("a placeholder Supabase URL does not count as configured", async () => {
    await expect(
      bootWith({
        NEXT_PUBLIC_APP_ENV: "production",
        DB_DRIVER: undefined,
        NEXT_PUBLIC_DB_DRIVER: undefined,
        NEXT_PUBLIC_MOCK_DB: undefined,
        NEXT_PUBLIC_SUPABASE_URL: "https://YOUR-PROJECT.supabase.co",
        NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
      })
    ).rejects.toThrow(/Refusing to start/);
  });

  it("MOCK_DB is false in production, which is what hides the persona panel", async () => {
    const mod = await bootWith({
      NEXT_PUBLIC_APP_ENV: "production",
      DB_DRIVER: "supabase",
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
    });
    expect(mod.MOCK_DB).toBe(false);
    expect(mod.DB_DRIVER).toBe("supabase");
  });

  it("QA may run on the mock — the refusal is production-only", async () => {
    const mod = await bootWith({
      NEXT_PUBLIC_APP_ENV: "qa",
      DB_DRIVER: "mock",
      NEXT_PUBLIC_SUPABASE_URL: undefined,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: undefined,
    });
    expect(mod.MOCK_DB).toBe(true);
  });

  it("an unrecognised environment spelling stops the deploy instead of defaulting to development", async () => {
    await expect(
      bootWith({ NEXT_PUBLIC_APP_ENV: "prodction", DB_DRIVER: "mock" })
    ).rejects.toThrow(/not recognised/);
  });
});
