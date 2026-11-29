/**
 * No policy compares a column with itself.
 *
 * Inside a policy's subquery an UNQUALIFIED column binds to the innermost
 * table that has it, not to the row the policy is guarding. So
 * `exists (select 1 from session_participants p where p.session_id = session_id …)`
 * is `p.session_id = p.session_id`, always true: 078 and 130 shipped that
 * way, and anybody holding a seat in ANY class could read every class's
 * published assessments and replacement rows (found while writing 278, fixed
 * in 280). The migration applies cleanly and every positive test passes,
 * because the tautology only ever grants MORE.
 *
 * Postgres deparses a stored policy with every reference qualified, which
 * makes the mistake visible as `x.col = x.col`. This sweeps every policy on
 * the full chain, so the next one fails here instead of in production.
 */
import { describe, expect, it } from "vitest";
import { withSession } from "./instance";

const BOOT_MS = 600_000;

describe("policies on the full migration chain", () => {
  it("never compare a column with itself", async () => {
    const rows = await withSession({ role: "service_role", userId: null }, async (sql) => {
      await sql.exec("reset role");
      return (await sql.query<{ tablename: string; policyname: string; qual: string | null; with_check: string | null }>(
        "select tablename, policyname, qual, with_check from pg_policies where schemaname = 'public'",
      )).rows;
    });
    expect(rows.length).toBeGreaterThan(300);
    const SELF = /\b([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\s*=\s*\1\.\2\b/i;
    const offenders = rows.flatMap((r) =>
      [r.qual, r.with_check].filter((e): e is string => !!e && SELF.test(e)).map((e) => `${r.tablename}.${r.policyname}: ${e.match(SELF)![0]}`),
    );
    expect(offenders).toEqual([]);
  }, BOOT_MS);
});
