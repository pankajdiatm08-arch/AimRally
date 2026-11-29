import { describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  MIGRATION 216 ACTUALLY RUNS — NOT MERELY APPLIES
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  WHY THIS FILE EXISTS, AND WHY `npm run test:db` WAS NOT ENOUGH.
 *
 *      `create function` validates plpgsql syntactically and never resolves
 *      identifiers, so a function applies cleanly and can be incapable of
 *      running. This repo has shipped that defect SEVEN times (164, 065,
 *      117, 060, 125, 207, 211). `test:db` reports "217 migration(s)
 *      applied" and 12 green scenarios — which is precisely the evidence
 *      that proved nothing all seven times.
 *
 *      216 ships its own `do $$ … $$` probe ending in a deliberate
 *      rollback, and that probe raises a NOTICE saying it ran. **The notice
 *      never reaches stdout** through the cucumber runner, so the migration
 *      carried its evidence into a void. A probe whose result nobody can
 *      read is the same shape of defect as a check that cannot fail.
 *
 *  ⚠️  THE SPECIFIC RISK BEING RETIRED HERE IS THE REGEX DIALECT. 216's
 *      predicate uses seven `~*` patterns containing POSIX bracket
 *      expressions (`[^[:alnum:]._@/]`). Postgres compiles an ARE at
 *      RUNTIME, not at CREATE — so a pattern it rejects produces a function
 *      that exists, is grantable, appears in `pg_proc`, and throws the
 *      moment anybody calls it. The author of 216 could not run a shell and
 *      said plainly this was the highest-risk unknown in the migration.
 *
 *      Calling it is the only thing that settles it.
 *
 *  ⚠️  AND THE TRIGGER IS TESTED THROUGH A DIRECT TABLE INSERT, which is the
 *      whole reason 216 exists. The TypeScript scanner already refuses this
 *      text at the API boundary; the question 216 answers is what happens
 *      when somebody skips the boundary and POSTs at PostgREST. A test that
 *      went through the service layer would pass with 216 reverted.
 */

const service: SessionContext = { role: "service_role", userId: null };

/** 217 migrations against a WASM Postgres is not a millisecond operation. */
const BOOT_MS = 180_000;

/** Must be refused. Each names the shape it stands for. */
const DIRTY: [label: string, text: string][] = [
  ["a whole 10-digit mobile", "Call me on 9876543210 for the schedule"],
  ["a mobile split 5 and 5", "Reach me: 98765 43210"],
  ["an email address", "email me at ravi.upsc@gmail.com for notes"],
  ["a UPI VPA", "Pay me directly at ravi@okaxis"],
  ["an instagram handle", "Follow @ravi_upsc2024 for daily tips"],
  ["a wa.me link", "Join the group at https://wa.me/919876543210/"],
];

/**
 * Must NOT be refused. This is the half that matters more: the TypeScript
 * layer is what people normally hit, so a Postgres refusal on legitimate
 * text arrives with no explanation and no way for the author to comply.
 * False negatives here are acceptable by design; false positives are not.
 */
const CLEAN: [label: string, text: string][] = [
  ["a cutoff with decimals", "The cutoff was 85.5 marks last year"],
  ["a run of marks", "Recent cutoffs were 95 92 88 85 80 across five years"],
  ["clock times", "Sessions run 7 to 9 pm on weekends"],
  ["a year and an exam name", "BPSC 2024 results are expected in March"],
  ["a plain website mention", "We cover the syllabus listed on the official notification"],
  ["an ordinary sentence with 'at'", "I teach at Delhi University in the mornings"],
  ["a count of hours", "There are 120 hours of recorded material"],
];

describe("216 — the FAQ contact-detail backstop, against real Postgres", () => {
  it(
    "the predicate is CALLABLE — its seven regexes compile in Postgres, not just in JavaScript",
    async () => {
      const value = await withSession(service, async (sql) => {
        const { rows } = await sql.query<{ v: boolean }>(
          "select public.faq_text_has_contact_details($1) as v",
          ["Call me on 9876543210"],
        );
        return rows[0]?.v;
      });
      // A dialect rejection throws above rather than returning false, so
      // reaching this line at all is most of the point.
      expect(value).toBe(true);
    },
    BOOT_MS,
  );

  it.each(DIRTY)("refuses %s", async (_label, text) => {
    const v = await withSession(service, async (sql) => {
      const { rows } = await sql.query<{ v: boolean }>(
        "select public.faq_text_has_contact_details($1) as v",
        [text],
      );
      return rows[0]?.v;
    });
    expect(v).toBe(true);
  });

  it.each(CLEAN)("allows %s", async (_label, text) => {
    const v = await withSession(service, async (sql) => {
      const { rows } = await sql.query<{ v: boolean }>(
        "select public.faq_text_has_contact_details($1) as v",
        [text],
      );
      return rows[0]?.v;
    });
    expect(v).toBe(false);
  });

  /**
   * The direct-INSERT case. `service_role` bypasses RLS, so this reaches the
   * BEFORE trigger with nothing else in the way — which is the arrangement a
   * PostgREST caller holding a session would produce against a table whose
   * only policy is `for select`.
   */
  it(
    "the trigger refuses a direct table INSERT, which is the path the RPC guard cannot see",
    async () => {
      const attempt = withSession(service, async (sql) => {
        await sql.query(
          `insert into public.faq_entries
             (session_id, question, answer, sort_order, author_id, author_role)
           values (gen_random_uuid(), 'How do I reach you?', 'Whatsapp me on 9876543210',
                   1, gen_random_uuid(), 'partner')`,
        );
      });
      await expect(attempt).rejects.toThrow(/CONTACT_DETAILS_NOT_ALLOWED/);
    },
    BOOT_MS,
  );

  /**
   * The inverse assertion, and not a formality: a trigger that raised
   * unconditionally would satisfy every test above this one.
   *
   * ⚠️  IT PROVES THE POINT THROUGH THE *FOREIGN KEY*, WHICH IS DELIBERATE.
   *     Both parent columns are FK-constrained, so a clean insert with
   *     invented ids cannot succeed — and it does not need to. A BEFORE ROW
   *     trigger runs ahead of constraint checking, so the error that comes
   *     back tells us which one fired:
   *
   *       CONTACT_DETAILS_NOT_ALLOWED -> the trigger refused clean text. Bug.
   *       foreign key violation       -> the trigger passed it through. Correct.
   *
   *     That reads backwards at a glance, which is why it is spelled out:
   *     here the FK violation IS the passing result. Building a real session,
   *     profile and campaign to get a "successful" insert would test the
   *     fixture, not the trigger.
   */
  it("lets clean text through — the trigger discriminates rather than denying everything", async () => {
    const attempt = withSession(service, async (sql) => {
      await sql.query(
        `insert into public.faq_entries
           (session_id, question, answer, sort_order, author_id, author_role)
         values (gen_random_uuid(), 'What is covered?', 'Prelims GS paper one, in full.',
                 1, gen_random_uuid(), 'partner')`,
      );
    });
    await expect(attempt).rejects.toThrow(/foreign key|violates foreign key constraint/i);
    await expect(attempt).rejects.not.toThrow(/CONTACT_DETAILS_NOT_ALLOWED/);
  });
});
