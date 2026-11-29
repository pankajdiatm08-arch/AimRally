import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import { CODE_STATUS, KNOWN_CODES, codeFromMessage } from "./codes";

/**
 * These guard a bug that actually shipped: response.ts and
 * db/repositories/support.ts each kept their own list of error codes, and
 * they drifted. Every code added to one and not the other became a silent
 * 500 — a specific, actionable rejection presented to the user as a server
 * fault. The lists are now one table; these tests keep it honest.
 */
describe("the shared code table", () => {
  it("gives every code a sane HTTP status", () => {
    for (const [code, status] of Object.entries(CODE_STATUS)) {
      expect(status, code).toBeGreaterThanOrEqual(400);
      expect(status, code).toBeLessThan(600);
    }
  });

  it("uses SCREAMING_SNAKE_CASE throughout, since matching is by substring", () => {
    for (const code of KNOWN_CODES) {
      expect(code, code).toMatch(/^[A-Z][A-Z0-9_]*$/);
    }
  });
});

describe("codeFromMessage", () => {
  it("extracts a code Postgres wrapped in a longer message", () => {
    expect(codeFromMessage('ERROR: OTP_RATE_LIMITED')).toBe("OTP_RATE_LIMITED");
    expect(
      codeFromMessage("FORBIDDEN: a mentor cannot approve their own profile link")
    ).toBe("FORBIDDEN");
  });

  it("prefers the MOST SPECIFIC code when one contains another", () => {
    // "OTP_NOT_FOUND" contains "NOT_FOUND"; the specific one must win, or
    // an expired-OTP error reads as a generic 404.
    expect(codeFromMessage("OTP_NOT_FOUND")).toBe("OTP_NOT_FOUND");
    expect(codeFromMessage("NOT_FOUND: no such session")).toBe("NOT_FOUND");

    // "VERIFICATION_REQUIRED" vs "VERIFICATION_PENDING" — distinct codes,
    // distinct meanings, and both must resolve to themselves.
    expect(codeFromMessage("VERIFICATION_REQUIRED")).toBe("VERIFICATION_REQUIRED");
    expect(codeFromMessage("VERIFICATION_PENDING")).toBe("VERIFICATION_PENDING");

    // "SESSION_NOT_COMPLETED" must not be read as "SESSION_NOT_STARTED"
    // nor collapse to a shorter match.
    expect(codeFromMessage("SESSION_NOT_COMPLETED")).toBe("SESSION_NOT_COMPLETED");
    expect(codeFromMessage("SESSION_NOT_STARTED")).toBe("SESSION_NOT_STARTED");
  });

  it("returns null for a message carrying no known code", () => {
    expect(codeFromMessage("duplicate key value violates unique constraint")).toBeNull();
    expect(codeFromMessage("")).toBeNull();
  });
});

/**
 * The durable guard: SCAN the sources rather than keep a list.
 *
 * A hand-maintained list has to be updated by the same person who forgot to
 * update the table — which is why it failed. Sprint 4 added ten codes to
 * migrations and services, the list was not touched, and every one of them
 * returned a silent 500 in the first live smoke test.
 *
 * This walks the migrations and the service layer, extracts every code
 * actually raised or thrown, and asserts the table knows it. Adding a code
 * anywhere now fails this test until it is mapped.
 */
/**
 * Drop whole-line SQL comments before scanning.
 *
 * ⚠️  A DOCUMENTED RULE MUST NOT TRIP THE RULE IT DOCUMENTS. Migration 216
 *     carries the comment "`codes.test.ts` treats `raise exception
 *     'SCREAMING_SNAKE…'` as an API error code that needs an HTTP mapping"
 *     — explaining, correctly, why its own probe raises in lower case. The
 *     scanner read that sentence as a raise and demanded an HTTP status for
 *     a code named `SCREAMING_SNAKE`.
 *
 *     The dangerous repair is the obvious one: add `SCREAMING_SNAKE` to
 *     `CODE_STATUS` and move on, putting a word that is not a code into the
 *     table this test exists to keep honest. The second most dangerous is
 *     rewording 216, which fixes one file and leaves the next person who
 *     writes the same explanation to rediscover it.
 *
 *     Only whole lines whose first non-whitespace is `--`, so a `--` inside
 *     a string literal is untouched. A real `raise exception 'CODE'` needs
 *     the opening quote on the same line, and a line that is entirely a
 *     comment cannot contain one.
 */
function stripSqlLineComments(text: string, fileName: string): string {
  /*
   * ⚠️  TYPESCRIPT TOO, AND IT WAS A LATENT TRAP RATHER THAN A LIVE ONE.
   *
   *     The first version of this helper returned non-`.sql` files
   *     untouched, so a TypeScript comment reading
   *     `// throw new DataError("SOME_CODE")` would have been scanned as a
   *     real throw. Measured at the time: 0 of 116 `new DataError(...)`
   *     matches sat in a comment — so nothing was broken, and the next
   *     person to write that comment would have been.
   *
   *     Closing it because this exact shape has now appeared FOUR times in
   *     one day: this scanner reading a SQL comment, `verify-v10` reading
   *     the comment that explained its own rule, and twice in my own
   *     greps, which reported `position: static` and `addStyleTag` as
   *     present when every occurrence was prose describing their removal.
   *     A documented rule must not be able to break the rule it documents.
   *
   * ⚠️  WHOLE-LINE COMMENTS ONLY, which is what makes this safe in both
   *     languages. A `//` mid-line is usually a URL (`https://…`) and a
   *     `--` mid-line can sit inside a string literal; stripping either
   *     would corrupt real code. Both patterns this file looks for need
   *     their opening quote on the same line, and a line that is entirely
   *     a comment cannot contain one.
   */
  const isSql = fileName.endsWith(".sql");
  return text
    .split("\n")
    .map((line) => {
      const trimmed = line.trimStart();
      if (isSql) return trimmed.startsWith("--") ? "" : line;
      // `*` covers the continuation lines of a block comment, which is how
      // every long explanation in this codebase is written.
      return trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")
        ? ""
        : line;
    })
    .join("\n");
}

function scanForRaisedCodes(): Map<string, string[]> {
  const roots = [
    join(process.cwd(), "supabase", "migrations"),
    join(process.cwd(), "src", "lib"),
  ];
  const found = new Map<string, string[]>();

  const record = (code: string, where: string) => {
    if (!found.has(code)) found.set(code, []);
    found.get(code)!.push(where);
  };

  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!/\.(sql|ts)$/.test(entry.name) || entry.name.endsWith(".test.ts")) continue;

      const text = stripSqlLineComments(readFileSync(full, "utf8"), entry.name);

      // Postgres:  raise exception 'CODE: detail'   /  raise exception 'CODE'
      for (const m of text.matchAll(/raise\s+exception\s+'([A-Z][A-Z0-9_]{2,})/g)) {
        record(m[1]!, entry.name);
      }
      // TypeScript: new DataError("CODE", ...)  /  throw new DataError('CODE')
      for (const m of text.matchAll(/new DataError\(\s*["']([A-Z][A-Z0-9_]{2,})["']/g)) {
        record(m[1]!, entry.name);
      }
    }
  };

  for (const root of roots) walk(root);
  return found;
}

describe("every code raised anywhere in the codebase is mapped", () => {
  const raised = scanForRaisedCodes();

  it("finds a meaningful number of codes, so the scan itself is working", () => {
    // Guards against a regex change silently making this test vacuous.
    expect(raised.size).toBeGreaterThan(25);
  });

  it("has an HTTP status for each one", () => {
    const missing = [...raised.entries()]
      .filter(([code]) => !(code in CODE_STATUS))
      .map(([code, where]) => `${code} (raised in ${[...new Set(where)].join(", ")})`);

    expect(
      missing,
      `These would return a silent 500 instead of their real meaning:\n  ${missing.join("\n  ")}`
    ).toEqual([]);
  });

  it("resolves each one out of a Postgres-wrapped message", () => {
    for (const code of raised.keys()) {
      if (!(code in CODE_STATUS)) continue;
      expect(codeFromMessage(`ERROR:  ${code}  detail`), code).toBe(code);
    }
  });
});
