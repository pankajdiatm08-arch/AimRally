import { readFileSync, readdirSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import { CODE_STATUS } from "@/lib/api/codes";
import { learnerProfileLinkKindSchema } from "@/lib/api/validation";
import { LINK_PLATFORMS, type LinkPlatform } from "@/lib/mentors/links";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  CROSS-DRIVER CONTRACT TESTS
 * ═══════════════════════════════════════════════════════════════════════
 *  Every status document since Sprint 5 has called this the
 *  highest-value testing gap, and the reasoning is right:
 *
 *    **The mock and the SQL were written by the same hand on the same
 *    day, so their agreement is not evidence.**
 *
 *  What follows cannot fix that entirely — proving the two behave
 *  identically needs a real Postgres to run the SQL against. What it CAN
 *  do, today, offline, is prove they agree on their *contract*: the same
 *  RPC names, the same parameter names, and the same error codes.
 *
 *  That is the part that actually breaks. Three real bugs in this
 *  codebase were exactly this shape:
 *
 *    · a code raised in SQL and unmapped in TypeScript → silent 500
 *    · a flag inserted by a migration and missing from the mock seed →
 *      404 in dev for something that exists in prod
 *    · `.lte()` called by a repository and absent from the mock builder →
 *      "not a function" at runtime
 *
 *  Each was found by a person, late. Each is now found by a scan.
 *
 *  ⚠️  WHAT THIS DOES NOT PROVE: that the SQL bodies and the mock bodies
 *      compute the same ANSWER. Only real Postgres proves that. The
 *      cucumber suite is where that lives, and it is still blocked on QA
 *      credentials. Do not read a green run here as "the drivers agree".
 * ═══════════════════════════════════════════════════════════════════════
 */

const MIGRATIONS = join(process.cwd(), "supabase", "migrations");
const MOCK_RPC = join(process.cwd(), "src", "lib", "db", "mock", "rpc.ts");

function sqlText(): string {
  return readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => readFileSync(join(MIGRATIONS, f), "utf8"))
    .join("\n");
}

/**
 * Every function a migration defines. `create or replace` means a name
 * can appear several times; the last definition wins, which is exactly
 * how Postgres treats it.
 */
function sqlFunctions(): Map<string, string> {
  const out = new Map<string, string>();
  const text = sqlText();

  // Body runs from `as $tag$` to the SAME closing tag. It used to accept only
  // `$$`, so a body quoted `$fn$` (239's r3) made the lazy match run on to
  // the next `as $$` — 65 KB later, in 241 — swallowing `ai_cache_get` and
  // reporting a function that exists as missing.
  const re = /create\s+(?:or\s+replace\s+)?function\s+public\.(\w+)\s*\(([\s\S]*?)\)\s*returns[\s\S]*?as\s+\$(\w*)\$([\s\S]*?)\$\3\$\s*;/gi;
  for (const m of text.matchAll(re)) {
    out.set(m[1]!, `${m[2]}\n${m[4]}`);
  }
  return out;
}

/** RPC names the mock's dispatcher handles, from its `case "x":` labels. */
function mockCases(): Set<string> {
  const text = readFileSync(MOCK_RPC, "utf8");
  const dispatcher = text.slice(text.indexOf("export async function callRpc"));
  const end = dispatcher.indexOf("\n    default:");
  const body = end === -1 ? dispatcher : dispatcher.slice(0, end);

  return new Set([...body.matchAll(/case\s+"([a-z0-9_]+)"\s*:/g)].map((m) => m[1]!));
}

/**
 * RPCs that deliberately exist on ONE driver, and must not be reported as a
 * contract breach by either direction of the scan.
 *
 * ⚠️  THE `pglite_` PREFIX IS LOAD-BEARING, NOT DECORATIVE.
 *
 *     `pglite_create_phone_account` is defined in the PGlite shim
 *     (`src/lib/db/pglite/instance.ts`), NOT in a migration and NOT in
 *     `mock/rpc.ts`. That is deliberate: it inserts into `auth.users` to
 *     stand in for GoTrue's `admin.createUser`, which has no offline
 *     equivalent — and a security-definer function that mints accounts has no
 *     business existing in a production schema, where it would be one grant
 *     mistake away from being an account factory.
 *
 *     So this exemption is narrow ON PURPOSE. It matches a prefix rather than
 *     a list of names, and the rule that keeps it honest is that the caller
 *     must be guarded by `PGLITE_DB` — see `phoneSignUp.ts`. Anything else
 *     shim-only must adopt the same prefix, which makes the exemption
 *     visible at every call site rather than buried in a test.
 */
const SHIM_ONLY = /^pglite_/;

/** RPC names any repository actually calls. */
function calledByRepositories(): Map<string, string[]> {
  const dir = join(process.cwd(), "src", "lib", "db", "repositories");
  const out = new Map<string, string[]>();

  for (const file of readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.includes(".test."))) {
    const text = readFileSync(join(dir, file), "utf8");
    for (const m of text.matchAll(/\.rpc\(\s*["']([a-z0-9_]+)["']/g)) {
      const name = m[1]!;
      if (SHIM_ONLY.test(name)) continue;
      if (!out.has(name)) out.set(name, []);
      if (!out.get(name)!.includes(file)) out.get(name)!.push(file);
    }
  }
  return out;
}

describe("the two drivers expose the same RPCs", () => {
  const fns = sqlFunctions();
  const cases = mockCases();
  const called = calledByRepositories();

  it("finds enough on both sides for the scan to mean anything", () => {
    expect(fns.size, "no SQL functions parsed").toBeGreaterThan(60);
    expect(cases.size, "no mock cases parsed").toBeGreaterThan(40);
    expect(called.size, "no repository .rpc() calls parsed").toBeGreaterThan(30);
  });

  it("every RPC a repository calls exists in the SQL", () => {
    const missing = [...called.entries()]
      .filter(([name]) => !fns.has(name))
      .map(([name, files]) => `${name}() — called in ${files.join(", ")}`);

    expect(
      missing,
      "These would work on the mock and fail against Postgres:\n  " + missing.join("\n  ")
    ).toEqual([]);
  });

  it("every RPC a repository calls is handled by the mock", () => {
    const missing = [...called.entries()]
      .filter(([name]) => !cases.has(name))
      .map(([name, files]) => `${name}() — called in ${files.join(", ")}`);

    expect(
      missing,
      "These would work against Postgres and fail on the mock:\n  " + missing.join("\n  ")
    ).toEqual([]);
  });

  /**
   * ── The two rules that keep `SHIM_ONLY` from being a loophole ───────────
   *
   * Exempting a name from the contract scan removes the safety net that says
   * "this RPC exists on both sides". These put a different net under it: the
   * function must really be in the shim, and must NEVER be in a migration.
   */
  it("a shim-only RPC really is defined in the PGlite shim", () => {
    const shim = readFileSync(
      join(process.cwd(), "src", "lib", "db", "pglite", "instance.ts"), "utf8"
    );
    const dir = join(process.cwd(), "src", "lib", "db", "repositories");
    const missing: string[] = [];

    for (const file of readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.includes(".test."))) {
      const text = readFileSync(join(dir, file), "utf8");
      for (const m of text.matchAll(/\.rpc\(\s*["'](pglite_[a-z0-9_]+)["']/g)) {
        const name = m[1]!;
        // `create function public.<name>` — the shim writes plain SQL.
        if (!new RegExp(`function\\s+public\\.${name}\\s*\\(`).test(shim)) {
          missing.push(`${name}() — called in ${file}, defined nowhere in the shim`);
        }
      }
    }

    expect(
      missing,
      "Exempted from the driver-parity scan, and then not present on the driver it was exempted FOR:\n  " +
        missing.join("\n  ")
    ).toEqual([]);
  });

  it("a shim-only RPC never reaches a migration", () => {
    /**
     * The point of the shim is that these functions exist ONLY on a
     * throwaway local database. `pglite_create_phone_account` inserts
     * straight into `auth.users`; in a production schema that is an account
     * factory waiting for a grant mistake. Copying it into a migration is
     * the single mistake that would undo the whole arrangement, so it is
     * spelled out here rather than left to memory.
     */
    const leaked = [...sqlText().matchAll(/function\s+public\.(pglite_\w+)\s*\(/gi)]
      .map((m) => m[1]!);

    expect(
      leaked,
      "Shim-only functions found in supabase/migrations — these would ship to production:\n  " +
        leaked.join("\n  ")
    ).toEqual([]);
  });

  it("every mock case corresponds to a real SQL function", () => {
    // A mock case with no SQL function is a behaviour that exists only
    // offline — the most dangerous kind of drift, because it works
    // perfectly in development.
    const orphans = [...cases].filter((name) => !fns.has(name));

    expect(
      orphans,
      "The mock implements these and Postgres does not:\n  " + orphans.join("\n  ")
    ).toEqual([]);
  });
});

describe("the two drivers raise the same error codes", () => {
  const fns = sqlFunctions();
  const mockText = readFileSync(MOCK_RPC, "utf8");

  /** Codes a body raises, from either dialect's throw syntax. */
  const codesIn = (text: string): Set<string> => {
    const out = new Set<string>();
    for (const m of text.matchAll(/raise\s+exception\s+'([A-Z][A-Z0-9_]{2,})/g)) out.add(m[1]!);
    for (const m of text.matchAll(/fail\(\s*[`"']([A-Z][A-Z0-9_]{2,})/g)) out.add(m[1]!);
    // Template literals: fail(`SCOPE_REQUIRED: needs the ${x} scope`)
    for (const m of text.matchAll(/fail\(\s*`([A-Z][A-Z0-9_]{2,})/g)) out.add(m[1]!);
    return out;
  };

  it("every code either driver raises is mapped to an HTTP status", () => {
    const all = new Set<string>();
    for (const body of fns.values()) for (const c of codesIn(body)) all.add(c);
    for (const c of codesIn(mockText)) all.add(c);

    const unmapped = [...all].filter((c) => !(c in CODE_STATUS));

    expect(
      unmapped,
      "These become a silent 500 instead of their real meaning:\n  " + unmapped.join("\n  ")
    ).toEqual([]);
  });

  /**
   * The sharp one. For each RPC the mock implements, the codes it raises
   * should be a SUBSET of what the SQL raises — a mock that refuses for a
   * reason Postgres does not is a rule that vanishes in production.
   *
   * Reported rather than asserted per-function, because the mock
   * legitimately raises a few codes the SQL expresses as a constraint
   * (the database says `23505`, the mock says `ALREADY_JOINED`). The
   * assertion is on the *count* of unexplained extras, so a new one is
   * visible without the test being unmaintainable.
   */
  it("the mock does not invent refusals the SQL has no equivalent for", () => {
    const sqlAll = new Set<string>();
    for (const body of fns.values()) for (const c of codesIn(body)) sqlAll.add(c);

    const mockAll = codesIn(mockText);

    // Codes the mock raises that appear nowhere in any migration.
    const inventedByMock = [...mockAll].filter((c) => !sqlAll.has(c));

    expect(
      inventedByMock,
      "The mock refuses for reasons Postgres does not — these rules would " +
      "vanish in production:\n  " + inventedByMock.join("\n  ")
    ).toEqual([]);
  });
});

/**
 * A THIRD DRIFT AXIS, ADDED AFTER IT BIT: the Zod boundary versus the SQL
 * check constraint.
 *
 * Migration 115 widened `learner_profile_links_kind_check` with
 * kaggle/youtube/researchgate, the mock's own kind set was widened to match,
 * the UI offered all three in its picker, and the unit tests passed —
 * because they call the RPC directly. Every real request goes through
 * `learnerProfileLinkKindSchema` first (rule 8), which still listed seven.
 * So the three new kinds were 422 at the boundary and unreachable through
 * the API: a feature that existed in the database, in the mock and in the
 * UI, and could not be used. Found by driving the live route, not by any
 * test — hence this one.
 *
 * The direction matters. A value the SQL allows and Zod refuses is a dead
 * feature; a value Zod allows and the SQL refuses is a 500. Both are drift,
 * so this asserts set equality.
 */
describe("the Zod boundary allows exactly what the check constraint does", () => {
  /** Kinds in the LAST definition of a check constraint — later migrations win. */
  const constraintValues = (constraint: string): string[] => {
    const defs = [...sqlText().matchAll(
      new RegExp(`add\\s+constraint\\s+${constraint}\\s+check\\s*\\(([\\s\\S]*?)\\)\\s*;`, "gi")
    )];
    expect(defs.length, `no definition of ${constraint} found in any migration`).toBeGreaterThan(0);
    const last = defs[defs.length - 1]![1]!;
    return [...last.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!).sort();
  };

  it("learner profile link kinds match `learner_profile_links_kind_check`", () => {
    expect([...learnerProfileLinkKindSchema.options].sort())
      .toEqual(constraintValues("learner_profile_links_kind_check"));
  });

  it("mentor profile link platforms match `mentor_profile_links_platform_check`", () => {
    // `website` is the generic second tier, not a brand, so the platform
    // union — not LINK_PLATFORMS — is what the constraint mirrors.
    const platforms: LinkPlatform[] = [...LINK_PLATFORMS, "website"];
    expect(platforms.sort()).toEqual(constraintValues("mentor_profile_links_platform_check"));
  });
});
