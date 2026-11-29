/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  A TABLE THE APP UPSERTS MUST HAVE AN INSERT POLICY
 * ═══════════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  THE DEFECT THIS LOCKS. `mentor_profiles` carried an UPDATE policy and
 *      no INSERT policy, and `upsertMentorProfile` writes with
 *      `.upsert(set, { onConflict: "user_id" })`.
 *
 *      A PostgREST upsert is `INSERT … ON CONFLICT DO UPDATE`, so Postgres
 *      checks the INSERT policy **even when the row already exists**. With
 *      no INSERT policy the default deny applies and EVERY upsert is
 *      refused — including for a partner whose row has existed since the day
 *      they were verified.
 *
 *      The visible symptom was that `PUT /api/mentor/profile` answered 500
 *      for every valid bio. Not an edge case: an ordinary sentence failed.
 *      The bio is the paragraph the public profile leads with, and it had
 *      never been writable on real Postgres. Fixed in migration 210.
 *
 *  ⚠️  WHY A STATIC TEST AND NOT A DATABASE ONE. The bug is only reachable
 *      where policies are real, and the mock has none — so 1,761 unit tests
 *      agreed the feature worked. A PGlite test would catch it, but only for
 *      a path some test actually exercises, and no test had ever saved a
 *      bio; 65 browser journeys had not either. It was found by the random
 *      monkey walk.
 *
 *      This reads the source and the migrations instead, so it holds for
 *      every upsert whether or not anything exercises it. That is the
 *      property that was missing: coverage is a function of what you assert,
 *      and nobody had asserted this.
 *
 *  ⚠️  IT CHECKS THE FOUR TABLES THE APP UPSERTS, NOT ALL NINE WITH THE
 *      SHAPE. Nine RLS-enabled tables have UPDATE-without-INSERT, but the
 *      other five are written only through security-definer RPCs as the
 *      service role, which bypasses RLS. They are latent, not broken, and
 *      failing the build for them would be crying wolf. What matters is the
 *      intersection — and this test recomputes that intersection from the
 *      source every run, so a new `.upsert()` on one of them fails here
 *      instead of answering 500 in production.
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const SRC = join(process.cwd(), "src");
const MIGRATIONS = join(process.cwd(), "supabase", "migrations");

/** Every `.ts` under src/, read once. */
function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(p, out);
    else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts")) out.push(p);
  }
  return out;
}

/** Tables the application upserts directly through the SDK. */
function upsertedTables(): Map<string, string> {
  const found = new Map<string, string>();
  for (const file of sourceFiles(SRC)) {
    const text = readFileSync(file, "utf8");
    // `.from("x").upsert(` — the only shape the repositories use.
    const re = /\.from\(\s*["'`](\w+)["'`]\s*\)\s*\.upsert\s*\(/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      found.set(m[1]!, file.replace(process.cwd() + "\\", "").replace(/\\/g, "/"));
    }
  }
  return found;
}

const allMigrations = readdirSync(MIGRATIONS)
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((f) => readFileSync(join(MIGRATIONS, f), "utf8"))
  .join("\n");

/**
 * Does any migration create a policy on this table that permits INSERT?
 *
 * `create policy … for insert` obviously does. So does `for all`, and so
 * does a policy with no `for` clause at all — Postgres defaults to ALL.
 * Missing any of those three would make this test fail on correct schemas,
 * which is how a guard gets deleted.
 */
function hasInsertPolicy(table: string): boolean {
  const re = new RegExp(
    String.raw`create\s+policy\s+[\w"]+\s+on\s+(?:public\.)?${table}\b([\s\S]{0,400}?);`,
    "gi"
  );
  let m: RegExpExecArray | null;
  while ((m = re.exec(allMigrations))) {
    const body = m[1]!;
    const forClause = /\bfor\s+(select|insert|update|delete|all)\b/i.exec(body);
    if (!forClause) return true;                     // no FOR clause => ALL
    const cmd = forClause[1]!.toLowerCase();
    if (cmd === "insert" || cmd === "all") return true;
  }
  return false;
}

/** Is RLS even enabled on it? A table without RLS needs no policy. */
function rlsEnabled(table: string): boolean {
  return new RegExp(
    String.raw`alter\s+table\s+(?:public\.)?${table}\s+enable\s+row\s+level\s+security`,
    "i"
  ).test(allMigrations);
}

describe("every table the app upserts can actually be inserted into", () => {
  const upserted = upsertedTables();

  it("finds the upserts in the source", () => {
    // If this drops to zero the regex has rotted and the test below is
    // vacuous — the failure mode this repository keeps finding.
    expect(upserted.size).toBeGreaterThan(0);
  });

  it.each([...upserted.entries()])(
    "%s has an INSERT (or ALL) policy",
    (table, where) => {
      if (!rlsEnabled(table)) return;   // no RLS, no policy needed
      expect(
        hasInsertPolicy(table),
        `${table} is upserted in ${where} and has RLS enabled, but no migration ` +
        `creates a policy permitting INSERT.\n\n` +
        `A PostgREST upsert is INSERT ... ON CONFLICT DO UPDATE, so the INSERT ` +
        `policy is checked even when the row already exists. Without one, every ` +
        `upsert is refused by RLS and the caller sees a 500. That is exactly what ` +
        `happened to mentor_profiles (migration 210).`
      ).toBe(true);
    }
  );
});
