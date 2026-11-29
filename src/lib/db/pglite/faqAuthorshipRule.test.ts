import { describe, expect, it, beforeAll } from "vitest";
import { withSession, type SessionContext } from "./instance";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  MIGRATION 221 ACTUALLY RUNS — NOT MERELY APPLIES
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  WHY THIS FILE EXISTS. `create function` validates plpgsql
 *      SYNTACTICALLY and never resolves identifiers, so a function applies
 *      cleanly and can be incapable of running. This repo has shipped that
 *      defect SEVEN times (164, 065, 117, 060, 125, 207, 211).
 *
 *      A TRIGGER function is the worst case in that family. Nothing calls
 *      it by name, so `npm run test:bridge`'s sweep over every function
 *      cannot reach it AT ALL — not even to get a business refusal. The
 *      only thing that resolves this body is an UPDATE that fires it.
 *
 *      221 ships its own `do $$ … $$` probe, and that probe raises a NOTICE
 *      saying it ran. **The notice never reaches stdout** through the
 *      cucumber runner, so the migration carries its evidence into a void.
 *      This file is where the result becomes readable.
 *
 *  ⚠️  EVERY CASE RUNS AS `service_role` WITH A `userId`, AND THAT IS THE
 *      ONLY ARRANGEMENT THAT REACHES THE TRIGGER AS A REAL CALLER DOES.
 *
 *      `faq_entries` has exactly one policy and it is `for select`. So an
 *      UPDATE as `authenticated` matches ZERO ROWS and reports success —
 *      the 182 `gateway_order_id` failure mode — and the trigger never
 *      fires. A test written that way would pass with 221 reverted.
 *
 *      In production the trigger is reached two ways: through
 *      `update_faq_entry`, which is `security definer` and therefore runs
 *      as the function owner with RLS out of the way while `auth.uid()`
 *      still reads the CALLER; and by a service-role write. `service_role`
 *      plus a JWT `sub` reproduces exactly that pair — RLS bypassed,
 *      `auth.uid()` populated — which is why it is used throughout rather
 *      than for convenience.
 *
 *  ⚠️  THE FLAG IS NEVER TOUCHED. `enablePoolFaq` ships `rollout='none'`,
 *      and turning it on here would COMMIT — `withSession` is one real
 *      transaction per call, not a savepoint that unwinds — leaving the
 *      flag live for every test that ran afterwards. The trigger is on the
 *      TABLE and knows nothing about the flag, so the rule is provable
 *      without opening that door. The RPC path above it is what 221's own
 *      migration probe exercises, inside a rollback.
 */

const ORGANISER = "00000000-0000-4000-8000-000000022101";
const PARTNER = "00000000-0000-4000-8000-000000022102";
const CAMPAIGN = "22222222-2222-4222-8222-000000022101";
const OWN_ENTRY = "33333333-3333-4333-8333-000000022101";
const THEIR_ENTRY = "33333333-3333-4333-8333-000000022102";

const asService: SessionContext = { role: "service_role", userId: null };
const asOrganiser: SessionContext = { role: "service_role", userId: ORGANISER };
const asPartner: SessionContext = { role: "service_role", userId: PARTNER };

/** 221 migrations against a WASM Postgres is not a millisecond operation. */
const BOOT_MS = 240_000;

const ORGANISER_ANSWER =
  "No. We start from the absolute basics and build up over the first two sessions.";
const PARTNER_ANSWER =
  "A little every session from week two, and I will share the starter files in advance.";

/** The current words of an entry, straight from the table. */
async function answerOf(id: string): Promise<string> {
  return withSession(asService, async (sql) => {
    const { rows } = await sql.query<{ answer: string }>(
      "select answer from public.faq_entries where id = $1",
      [id],
    );
    return rows[0]?.answer ?? "";
  });
}

beforeAll(async () => {
  await withSession(asService, async (sql) => {
    const { rows } = await sql.query<{ key: string }>(
      "select key from public.verticals where enabled order by key limit 1",
    );
    const vertical = rows[0]?.key;
    if (!vertical) throw new Error("221 test: no enabled vertical to hang a pool from");

    for (const [id, name] of [
      [ORGANISER, "FAQ 221 organiser"],
      [PARTNER, "FAQ 221 partner"],
    ] as const) {
      await sql.query("insert into auth.users (id) values ($1) on conflict (id) do nothing", [id]);
      await sql.query(
        "insert into public.profiles (id, full_name) values ($1, $2) on conflict (id) do nothing",
        [id, name],
      );
    }
    await sql.query(
      `insert into public.role_memberships (user_id, role, status)
       values ($1, 'learner', 'active') on conflict (user_id, role) do nothing`,
      [ORGANISER],
    );
    await sql.query(
      `insert into public.role_memberships (user_id, role, status)
       values ($1, 'mentor', 'active') on conflict (user_id, role) do nothing`,
      [PARTNER],
    );

    /*
     * `mentor_accepted` with `mentor_id` set, because `faq_author_role`
     * only counts a partner once the pool has actually matched. A pool
     * still gathering would make the partner a stranger, and then every
     * refusal below would pass for the wrong reason entirely.
     */
    await sql.query(
      `insert into public.campaigns
         (id, originator_id, title, vertical_key, per_learner_paise, viability_paise,
          expires_at, status, mentor_id)
       values ($1, $2, 'FAQ 221 authorship pool', $3, 0, 0,
               now() + interval '30 days', 'mentor_accepted', $4)
       on conflict (id) do nothing`,
      [CAMPAIGN, ORGANISER, vertical, PARTNER],
    );

    // One entry each, so both directions of the rule have a subject.
    await sql.query(
      `insert into public.faq_entries
         (id, campaign_id, question, answer, sort_order, author_id, author_role)
       values ($1, $2, 'Is prior Python experience required?', $3, 10, $4, 'originator')
       on conflict (id) do nothing`,
      [OWN_ENTRY, CAMPAIGN, ORGANISER_ANSWER, ORGANISER],
    );
    await sql.query(
      `insert into public.faq_entries
         (id, campaign_id, question, answer, sort_order, author_id, author_role)
       values ($1, $2, 'How much Python will we actually write?', $3, 20, $4, 'partner')
       on conflict (id) do nothing`,
      [THEIR_ENTRY, CAMPAIGN, PARTNER_ANSWER, PARTNER],
    );
  });
}, BOOT_MS);

describe("221 — a FAQ answer is edited only by whoever wrote it, against real Postgres", () => {
  /**
   * ⚠️  ASSERTED FIRST, AND NOT A FORMALITY. A trigger that raised
   *     unconditionally would satisfy every refusal below it and read as a
   *     clean pass. This is the case that says the trigger DISCRIMINATES
   *     rather than denying everything — and it is also the one that proves
   *     the body compiles at all, since a plpgsql body is resolved only
   *     when a statement in it executes.
   */
  it(
    "lets an author edit their own words — the trigger discriminates rather than denying everything",
    async () => {
      const next = "No. We start from the absolute basics and build up over the first three sessions.";
      await withSession(asOrganiser, async (sql) => {
        await sql.query("update public.faq_entries set answer = $2 where id = $1", [OWN_ENTRY, next]);
      });
      expect(await answerOf(OWN_ENTRY)).toBe(next);
    },
    BOOT_MS,
  );

  /**
   * ⚠️  THE DEFECT ITSELF. Before 221 this UPDATE succeeded and the row
   *     kept rendering as "Added by the pool organiser" — a claim the
   *     organiser never made, on the screen a stranger decides to pay
   *     from. The partner is a legitimate writer on this pool
   *     (`faq_author_role` answers 'partner'), which is exactly why the
   *     originator-OR-partner test in `update_faq_entry` let it through.
   */
  it("refuses the accepted partner rewriting the organiser's answer", async () => {
    const before = await answerOf(OWN_ENTRY);
    const attempt = withSession(asPartner, async (sql) => {
      await sql.query("update public.faq_entries set answer = $2 where id = $1", [
        OWN_ENTRY,
        "Yes - six months of Python is required before you join this pool.",
      ]);
    });
    await expect(attempt).rejects.toThrow(/FORBIDDEN/);
    // A refusal that nonetheless wrote would be worse than the bug.
    expect(await answerOf(OWN_ENTRY)).toBe(before);
  });

  it("refuses the other party rewriting the QUESTION, not only the answer", async () => {
    const attempt = withSession(asPartner, async (sql) => {
      await sql.query("update public.faq_entries set question = $2 where id = $1", [
        OWN_ENTRY,
        "Is six months of Python required?",
      ]);
    });
    await expect(attempt).rejects.toThrow(/FORBIDDEN/);
  });

  /** The symmetric direction. The organiser is no more privileged here. */
  it("refuses the organiser rewriting the partner's answer", async () => {
    const before = await answerOf(THEIR_ENTRY);
    const attempt = withSession(asOrganiser, async (sql) => {
      await sql.query("update public.faq_entries set answer = $2 where id = $1", [
        THEIR_ENTRY,
        "Actually we write no code at all, it is a discussion group.",
      ]);
    });
    await expect(attempt).rejects.toThrow(/FORBIDDEN/);
    expect(await answerOf(THEIR_ENTRY)).toBe(before);
  });

  it("lets the partner edit the entry they wrote themselves", async () => {
    const next =
      "A little every session from week two, and I will share the starter files a week ahead.";
    await withSession(asPartner, async (sql) => {
      await sql.query("update public.faq_entries set answer = $2 where id = $1", [THEIR_ENTRY, next]);
    });
    expect(await answerOf(THEIR_ENTRY)).toBe(next);
  });

  /**
   * ⚠️  THE BRANCH THAT KEEPS THE SAFETY QUEUE ALIVE. `moderate_faq_entry`
   *     updates `review_status` alone and a reorder updates `sort_order`
   *     alone. A trigger keyed on "any update" rather than "the words
   *     changed" would mean an entry could never be HIDDEN by safety
   *     staff — the one action most likely to be needed for a bad answer.
   */
  it("allows a pure reorder of somebody else's entry, because it changes no attribution", async () => {
    await withSession(asPartner, async (sql) => {
      await sql.query("update public.faq_entries set sort_order = 7 where id = $1", [OWN_ENTRY]);
    });
    const order = await withSession(asService, async (sql) => {
      const { rows } = await sql.query<{ sort_order: number }>(
        "select sort_order from public.faq_entries where id = $1",
        [OWN_ENTRY],
      );
      return rows[0]?.sort_order;
    });
    expect(Number(order)).toBe(7);
  });

  it("allows a review_status change by a third party, which is what moderation is", async () => {
    await withSession(asPartner, async (sql) => {
      await sql.query(
        "update public.faq_entries set review_status = 'hidden', review_reason = 'probe' where id = $1",
        [OWN_ENTRY],
      );
      // Put it back, in the same transaction, so later readers are unaffected.
      await sql.query(
        "update public.faq_entries set review_status = 'published', review_reason = null where id = $1",
        [OWN_ENTRY],
      );
    });
    const status = await withSession(asService, async (sql) => {
      const { rows } = await sql.query<{ review_status: string }>(
        "select review_status from public.faq_entries where id = $1",
        [OWN_ENTRY],
      );
      return rows[0]?.review_status;
    });
    expect(status).toBe("published");
  });

  /**
   * Reassignment is the same lie by another route: point the row at
   * somebody else and the reader-facing label follows it. Unconditional in
   * 221 — not gated on a session — so these two cases are the ones that
   * must fail even for a caller with no `auth.uid()` at all.
   */
  it("refuses reassigning author_id, even with no session", async () => {
    const attempt = withSession(asService, async (sql) => {
      await sql.query("update public.faq_entries set author_id = $2 where id = $1", [
        THEIR_ENTRY,
        ORGANISER,
      ]);
    });
    await expect(attempt).rejects.toThrow(/FORBIDDEN/);
  });

  it("refuses reassigning author_role, even with no session", async () => {
    const attempt = withSession(asService, async (sql) => {
      await sql.query("update public.faq_entries set author_role = 'originator' where id = $1", [
        THEIR_ENTRY,
      ]);
    });
    await expect(attempt).rejects.toThrow(/FORBIDDEN/);
  });

  /**
   * ⚠️  THE MAINTENANCE ESCAPE, ASSERTED SO IT IS A DECISION RATHER THAN AN
   *     ACCIDENT. With no `auth.uid()` there is no actor to compare an
   *     author against, so 221 returns early and lets the write through —
   *     a migration, a repair script or a backfill has to stay possible.
   *     The path reachable from the internet is `authenticated`, which
   *     always carries a uid, and attribution immutability above binds
   *     here regardless.
   */
  it("lets a session-less caller edit words, because a repair script has no author to be", async () => {
    const next = "Rewritten by a maintenance path with no session, which 221 deliberately permits.";
    await withSession(asService, async (sql) => {
      await sql.query("update public.faq_entries set answer = $2 where id = $1", [THEIR_ENTRY, next]);
    });
    expect(await answerOf(THEIR_ENTRY)).toBe(next);
  });

  /** Both authors are still the people who wrote the rows. */
  it("leaves every author exactly where it was", async () => {
    const rows = await withSession(asService, async (sql) => {
      const { rows } = await sql.query<{ id: string; author_id: string; author_role: string }>(
        "select id, author_id, author_role from public.faq_entries where campaign_id = $1 order by id",
        [CAMPAIGN],
      );
      return rows;
    });
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.id === OWN_ENTRY)?.author_id).toBe(ORGANISER);
    expect(rows.find((r) => r.id === OWN_ENTRY)?.author_role).toBe("originator");
    expect(rows.find((r) => r.id === THEIR_ENTRY)?.author_id).toBe(PARTNER);
    expect(rows.find((r) => r.id === THEIR_ENTRY)?.author_role).toBe("partner");
  });
});
