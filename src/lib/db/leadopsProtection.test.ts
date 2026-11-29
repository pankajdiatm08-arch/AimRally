/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE GUARD — AND IT IS BUILT TO BE ABLE TO FAIL
 * ═══════════════════════════════════════════════════════════════════════
 *  This repo's recurring defect is a check that CANNOT fail being reported
 *  as evidence: a `VALIDATE CONSTRAINT` no-op, a missing SQLSTATE in the
 *  function sweep, a screenshot pass printing "no horizontal overflow"
 *  over zero shots, `--only <typo>` exiting 0 with "no failures".
 *
 *  So every scan here has a POSITIVE CONTROL: the same function, pointed
 *  at input it must flag. A typo'd regex then fails the control instead of
 *  quietly passing the real check over nothing.
 *
 *  Mutation-tested on 30 Sep 2026 by (a) copying `crm_leads.csv` back into
 *  `mock-data/` and (b) adding `rmSync(join(ROOT, "leadops-data"))` to a
 *  script. Both made this file red; both were reverted.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  LEADOPS_DIRNAME,
  LEADOPS_TABLES,
  LEADOPS_TEST_DIRNAME,
  isInside,
  resolveLeadopsDataDir,
  resolveMockDataDir,
} from "./dataDirs";

const ROOT = process.cwd();
const MOCK_DATA = join(ROOT, "mock-data");
const SCRIPTS = join(ROOT, "scripts");

/**
 * `readdirSync`/`existsSync` under an explicit literal, never through
 * `mockDataDir()` — vitest sets `MOCK_DATA_DIR=.vitest-mock-data`, so a
 * check routed through the resolver would be looking at a scratch
 * directory and would pass no matter what sat in the real one.
 */
function mockDataFilesNamed(basename: string): boolean {
  return existsSync(join(MOCK_DATA, basename));
}

/** Walk from `(` to its matching `)`, so an argument list is read whole. */
function balancedArgs(source: string, openParen: number): string {
  let depth = 0;
  for (let i = openParen; i < source.length && i < openParen + 4000; i++) {
    const ch = source[i]!;
    if (ch === "(") depth++;
    else if (ch === ")") {
      depth--;
      if (depth === 0) return source.slice(openParen + 1, i);
    }
  }
  return source.slice(openParen + 1, openParen + 400);
}

const DESTRUCTIVE_CALLS = [
  "rmSync", "unlinkSync", "writeFileSync", "cpSync", "copyFileSync",
  "renameSync", "rmdirSync", "truncateSync", "appendFileSync",
  "writeFile", "unlink", "rmdir", "rename", "rm", "cp",
] as const;

export interface DestructiveHit {
  call: string;
  args: string;
}

/**
 * Find destructive filesystem calls whose ARGUMENTS reference the
 * protected store. Deliberately argument-scoped: the three destructive
 * scripts each print a notice naming `leadops-data/`, and a whole-file
 * "mentions leadops" rule would flag those notices and then be relaxed
 * into uselessness.
 */
export function destructiveCallsAgainstProtectedStore(source: string): DestructiveHit[] {
  const re = new RegExp(`\\b(${DESTRUCTIVE_CALLS.join("|")})\\s*\\(`, "g");
  const hits: DestructiveHit[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) !== null) {
    const open = m.index + m[0].length - 1;
    const args = balancedArgs(source, open);
    if (/leadops/i.test(args)) hits.push({ call: m[1]!, args: args.slice(0, 160) });
  }
  return hits;
}

function scriptFiles(): string[] {
  return readdirSync(SCRIPTS)
    .filter((f) => /\.(mjs|cjs|js|ts)$/.test(f))
    .filter((f) => statSync(join(SCRIPTS, f)).isFile());
}

describe("the scanners can fail — positive controls", () => {
  it("flags a destructive call aimed at the protected directory", () => {
    const hits = destructiveCallsAgainstProtectedStore(
      'rmSync(join(ROOT, "leadops-data"), { recursive: true, force: true });',
    );
    expect(hits).toHaveLength(1);
    expect(hits[0]!.call).toBe("rmSync");
  });

  it("flags every call name it claims to look for", () => {
    for (const call of DESTRUCTIVE_CALLS) {
      const hits = destructiveCallsAgainstProtectedStore(`${call}(LEADOPS_DIR)`);
      expect(hits.map((h) => h.call), `${call} was not detected`).toContain(call);
    }
  });

  it("flags a call reached through a multi-line argument list", () => {
    const hits = destructiveCallsAgainstProtectedStore(
      ["cpSync(", "  SNAP,", '  join(ROOT, "leadops-data", "crm_leads.csv"),', "  { recursive: true },", ");"].join("\n"),
    );
    expect(hits).toHaveLength(1);
  });

  it("does NOT flag a notice that merely names the directory", () => {
    expect(
      destructiveCallsAgainstProtectedStore('console.log("not touched: leadops-data");'),
    ).toHaveLength(0);
  });

  it("does NOT flag a destructive call aimed at mock-data", () => {
    expect(
      destructiveCallsAgainstProtectedStore('rmSync(join(ROOT, "mock-data"), { recursive: true });'),
    ).toHaveLength(0);
  });

  it("the mock-data probe reads the real directory, not a vitest scratch one", () => {
    // A file that IS in mock-data. If this goes false the probe below is
    // pointed somewhere empty and proves nothing.
    expect(mockDataFilesNamed("sessions.csv")).toBe(true);
    expect(mockDataFilesNamed("definitely-not-a-real-fixture.csv")).toBe(false);
    // And prove vitest really does redirect, so the note above is not folklore.
    expect(resolveMockDataDir(process.env, ROOT)).not.toBe(MOCK_DATA);
  });
});

describe("the nine protected tables are not in mock-data/", () => {
  it.each(LEADOPS_TABLES)("%s.csv is absent from mock-data/", (table) => {
    expect(
      mockDataFilesNamed(`${table}.csv`),
      `${table}.csv is back in mock-data/, where mock:reset --force deletes it ` +
      "and mock-snapshot restore overwrites it. Move it to leadops-data/.",
    ).toBe(false);
  });

  it.each(LEADOPS_TABLES)("%s.journal.jsonl is absent from mock-data/", (table) => {
    expect(mockDataFilesNamed(`${table}.journal.jsonl`)).toBe(false);
  });

  it("names every table that actually exists in the protected store", () => {
    // Guards the inverse mistake: a leadops CSV sitting in leadops-data/
    // that is NOT in LEADOPS_TABLES would be routed to mock-data/ by the
    // driver and orphaned here.
    const dir = join(ROOT, LEADOPS_DIRNAME);
    if (!existsSync(dir)) return;
    const orphans = readdirSync(dir)
      .filter((f) => f.endsWith(".csv"))
      .map((f) => f.replace(/\.csv$/, ""))
      .filter((t) => !(LEADOPS_TABLES as readonly string[]).includes(t));
    expect(orphans, "a CSV in leadops-data/ that no rule protects").toEqual([]);
  });
});

describe("no script can reach the protected store", () => {
  it("finds no destructive call against it anywhere in scripts/", () => {
    const offenders: string[] = [];
    for (const file of scriptFiles()) {
      const hits = destructiveCallsAgainstProtectedStore(
        readFileSync(join(SCRIPTS, file), "utf8"),
      );
      for (const hit of hits) offenders.push(`${file}: ${hit.call}(${hit.args})`);
    }
    expect(offenders).toEqual([]);
  });

  it("scanned a non-trivial number of scripts", () => {
    // Without this the loop above passes over an empty list if the glob,
    // the extension filter or the path ever breaks.
    expect(scriptFiles().length).toBeGreaterThan(50);
  });
});

describe("the three destructive scripts declare the boundary", () => {
  it.each(["mock-reset.mjs", "mock-snapshot.mjs", "refresh-seed-clock.mjs"])(
    "%s names leadops-data as out of scope",
    (file) => {
      const source = readFileSync(join(SCRIPTS, file), "utf8");
      expect(source).toContain(LEADOPS_DIRNAME);
    },
  );

  it("the directory name those scripts hard-code matches the constant", () => {
    // The scripts are .mjs and cannot import the TypeScript constant, so
    // the literal is asserted instead of duplicated on trust.
    expect(LEADOPS_DIRNAME).toBe("leadops-data");
  });
});

describe("the protected directory resolves outside mock-data/", () => {
  const prod = { NODE_ENV: "production" as const };

  it("by default", () => {
    const dir = resolveLeadopsDataDir(prod, ROOT);
    expect(dir).toBe(join(ROOT, LEADOPS_DIRNAME));
    expect(isInside(MOCK_DATA, dir)).toBe(false);
  });

  it("under the current test environment too", () => {
    const dir = resolveLeadopsDataDir(process.env, ROOT);
    expect(isInside(MOCK_DATA, dir)).toBe(false);
    expect(isInside(resolveMockDataDir(process.env, ROOT), dir)).toBe(false);
  });

  it("diverts to a throwaway directory when NODE_ENV is test", () => {
    expect(resolveLeadopsDataDir({ NODE_ENV: "test" }, ROOT)).toBe(
      join(ROOT, LEADOPS_TEST_DIRNAME),
    );
  });

  it("honours an explicit override", () => {
    expect(resolveLeadopsDataDir({ ...prod, LEADOPS_DATA_DIR: ".tmp-leads" }, ROOT)).toBe(
      join(ROOT, ".tmp-leads"),
    );
  });

  it("REFUSES an override pointed back inside mock-data/", () => {
    expect(() =>
      resolveLeadopsDataDir({ ...prod, LEADOPS_DATA_DIR: "mock-data/leads" }, ROOT),
    ).toThrow(/inside/i);
    expect(() => resolveLeadopsDataDir({ ...prod, LEADOPS_DATA_DIR: "mock-data" }, ROOT)).toThrow();
  });

  it("REFUSES an override inside a redirected MOCK_DATA_DIR", () => {
    // mock-reset.mjs honours MOCK_DATA_DIR, so this is reachable too.
    expect(() =>
      resolveLeadopsDataDir(
        { ...prod, MOCK_DATA_DIR: ".alt-mock", LEADOPS_DATA_DIR: ".alt-mock/leads" },
        ROOT,
      ),
    ).toThrow(/inside/i);
  });

  it("isInside can fail — positive control", () => {
    expect(isInside(MOCK_DATA, join(MOCK_DATA, "leads"))).toBe(true);
    expect(isInside(MOCK_DATA, MOCK_DATA)).toBe(true);
    expect(isInside(MOCK_DATA, join(ROOT, LEADOPS_DIRNAME))).toBe(false);
  });
});
